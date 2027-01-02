"""The real runner with random taps, a slow disk, a slow AI and restarts.

The test decides when a save and a request end, and if they end well. It keeps simple
books of what was tapped, sent, answered and saved.
"""

from __future__ import annotations

import asyncio
import contextlib
from collections.abc import Awaitable
from typing import Any

from hypothesis import settings
from hypothesis import strategies as st
from hypothesis.stateful import (
    RuleBasedStateMachine,
    initialize,
    invariant,
    precondition,
    rule,
)

from scanner_kit import queue as q
from scanner_kit.extract import ScanError
from scanner_kit.readers import Reader
from scanner_kit.runner import Runner

AI = Reader("ai_task.big", "Big model", True)
picks = st.integers(0, 99)


class Work(RuleBasedStateMachine):
    """A runner next to simple books."""

    def __init__(self) -> None:
        super().__init__()
        self.loop = asyncio.new_event_loop()
        self.count = 0
        self.clock = 0.0
        self.disk = q.Queue()
        self.saves: list[asyncio.Future[None]] = []
        """The save that runs now. There is never a second one."""
        self.wrong: list[str] = []
        """The broken rules. The runner catches each error, so an assert is lost."""
        self.failed = False
        """The last save did not work."""
        self.asked: dict[str, tuple[str, asyncio.Future[Any]]] = {}
        """Each request that the AI works on, with its row."""
        self.taps: dict[str, int] = {}
        self.sends: dict[str, int] = {}
        self.answers: dict[str, str] = {}
        """Each title that the AI gave, with its row."""
        self.phone = False
        self.changing: list[asyncio.Future[None]] = []
        """The changes to On this phone that are not saved yet."""
        self.callers: list[asyncio.Future[Any]] = []

    @initialize(limit=st.sampled_from([1, 2]))
    def begin(self, limit: int) -> None:
        self.limit = limit
        self.open()

    def open(self) -> None:
        self.closed = False
        self.runner = Runner(
            self.disk,
            read=self.read,
            save=self.save,
            may_send=lambda row: not self.phone,
            changed=lambda queue: None,
            now=lambda: self.clock,
            new_id=lambda: self.new("r"),
            limit=self.limit,
        )
        self.call(self.runner.start())

    def new(self, prefix: str) -> str:
        self.count += 1
        return f"{prefix}{self.count}"

    def check(self, holds: bool, rule: str) -> None:
        if not holds:
            self.wrong.append(rule)

    # ── What the companion gives to the runner ──

    async def save(self, queue: q.Queue) -> None:
        self.check(not self.saves, "2 saves at a time")
        wait = self.loop.create_future()
        self.saves.append(wait)
        try:
            await wait
        except asyncio.CancelledError:
            self.wrong.append("a save was cut")
            raise
        except OSError:
            self.failed = True
            raise
        finally:
            self.saves.remove(wait)
        self.failed = False
        self.disk = queue

    async def read(self, row: q.Row) -> Any:
        assert row.request is not None
        known = [r.request.id for r in self.disk.rows if r.request]
        here = [r.id for r in self.runner.queue.rows]
        self.check(row.request.id in known, "the store does not know the request")
        self.check(row.id in here, "the row is gone")
        self.check(not self.phone, "the user chose the phone")
        self.check(not self.changing, "the user chose the phone just now")
        self.sends[row.id] = self.sends.get(row.id, 0) + 1
        self.check(self.sends[row.id] <= self.taps[row.id], "a row is sent 2 times")
        answer = self.loop.create_future()
        self.asked[row.request.id] = (row.id, answer)
        try:
            return await answer
        finally:
            del self.asked[row.request.id]

    # ── The clock ──

    def settle(self) -> None:
        async def turns() -> None:
            # Each call that waits for its save needs some turns.
            for _ in range(25 + 10 * len(asyncio.all_tasks())):
                await asyncio.sleep(0)

        self.loop.run_until_complete(turns())
        assert self.wrong == []
        for caller in [c for c in self.callers if c.done()]:
            self.callers.remove(caller)
            if not caller.cancelled():
                assert isinstance(caller.exception(), (OSError, type(None)))

    def call(self, work: Awaitable[Any]) -> asyncio.Future[Any]:
        """A user calls the runner. Nobody waits for the end here."""

        async def body() -> Any:
            return await work

        caller = self.loop.create_task(body())
        self.callers.append(caller)
        self.settle()
        return caller

    def put(self, queue: q.Queue) -> None:
        self.clock += 1
        self.call(self.runner.put(queue))

    def pick(self, number: int, *states: str) -> q.Row | None:
        rows = [r for r in self.runner.queue.rows if r.state in states]
        return rows[number % len(rows)] if rows else None

    # ── The user ──

    @precondition(lambda self: not self.phone)
    @rule()
    def scan(self) -> None:
        row_id = self.new("s")
        photo = q.Photo(file=f"{row_id}.jpg", side="cover")
        row = q.Row(
            id=row_id, user_id="u", created=0, changed=0, photos=(photo,), reader=AI
        )
        self.taps[row_id] = 1
        self.put(q.add(self.runner.queue, row))

    @precondition(lambda self: not self.phone)
    @rule(number=picks)
    def try_again(self, number: int) -> None:
        if row := self.pick(number, q.READY, q.FAILED):
            self.taps[row.id] = self.sends.get(row.id, 0) + 1
            queue = q.send_again(self.runner.queue, row.id, AI, self.clock, "u")
            self.put(queue)

    @rule(number=picks)
    def delete(self, number: int) -> None:
        if row := self.pick(number, *q.STATES):
            self.put(q.remove(self.runner.queue, row.id)[0])

    @rule(number=picks)
    def confirm(self, number: int) -> None:
        if row := self.pick(number, q.WAITING, q.READING, q.READY):
            item = row.item_id or self.new("i")
            self.put(q.confirm(self.runner.queue, row.id, item, self.clock))

    @rule(number=picks)
    def stop(self, number: int) -> None:
        if row := self.pick(number, q.READING):
            assert row.request is not None
            self.call(self.runner.stop(row.request.id))
            assert row.request.id not in self.asked

    @precondition(lambda self: self.callers)
    @rule(number=picks)
    def leave(self, number: int) -> None:
        """The caller is cancelled, for example because the browser went away."""
        self.callers[number % len(self.callers)].cancel()
        self.settle()

    @precondition(lambda self: not self.phone)
    @rule()
    def choose_the_phone(self) -> None:
        saved = self.loop.create_future()
        self.changing.append(saved)

        async def change() -> None:
            try:
                await saved
                self.phone = True
            finally:
                self.changing.remove(saved)

        self.call(self.runner.phone_only(change))

    @precondition(lambda self: self.changing)
    @rule()
    def the_setting_is_saved(self) -> None:
        self.changing[0].set_result(None)
        self.settle()

    @precondition(lambda self: self.phone and not self.callers)
    @rule()
    def choose_the_ai(self) -> None:
        self.phone = False

    # ── The disk and the AI ──

    @precondition(lambda self: self.saves)
    @rule(good=st.sampled_from([True, True, True, False]))
    def save_ends(self, good: bool) -> None:
        if good:
            self.saves[0].set_result(None)
        else:
            self.saves[0].set_exception(OSError("no space"))
        self.settle()

    @precondition(lambda self: self.asked)
    @rule(number=picks, good=st.booleans(), then_close=st.booleans())
    def the_ai_ends(self, number: int, good: bool, then_close: bool) -> None:
        row_id, answer = list(self.asked.values())[number % len(self.asked)]
        self.clock += 1
        if good:
            title = self.new("t")
            self.answers[title] = row_id
            answer.set_result({"title": title})
        else:
            answer.set_exception(ScanError("scan_ai_failed"))
        if then_close:
            # The answer is there, but nobody had a turn to take it.
            self.restart()
        else:
            self.settle()

    @rule()
    def restart(self) -> None:
        """Home Assistant stops in an orderly way, and starts again."""
        closing = self.call(self.runner.close())
        for _ in range(50):
            if closing.done():
                break
            assert self.saves, "close waits for nothing"
            self.saves[0].set_result(None)
            self.settle()
        assert closing.done()
        assert self.disk == self.runner.queue
        assert not self.asked
        self.check_answers(self.disk)
        for change in list(self.changing):
            change.cancel()
        self.settle()
        self.open()

    # ── What must hold ──

    def check_answers(self, queue: q.Queue) -> None:
        for title, row_id in list(self.answers.items()):
            row = next((r for r in queue.rows if r.id == row_id), None)
            if row is None:
                # The user deleted the row, or added it with no open request.
                del self.answers[title]
            else:
                assert title in [r.fields["title"] for r in row.readings], "lost"

    @invariant()
    def the_rules_hold(self) -> None:
        assert q.problems(self.runner.queue, self.limit) == []
        self.check_answers(self.runner.queue)

    @invariant()
    def the_line_goes_on(self) -> None:
        if self.saves or self.failed or self.changing:
            return
        waiting = [r for r in self.runner.queue.rows if r.state == q.WAITING]
        assert not waiting or len(self.asked) == self.limit
        open_now = [r.request.id for r in self.runner.queue.rows if r.request]
        open_now += [r.id for r in self.runner.queue.open]
        assert sorted(open_now) == sorted(self.asked)
        assert self.disk == self.runner.queue

    @invariant()
    def nothing_waits_for_the_ai_with_the_phone(self) -> None:
        if self.phone and not self.changing:
            assert self.pick(0, q.WAITING) is None

    def teardown(self) -> None:
        while tasks := asyncio.all_tasks(self.loop):
            for task in tasks:
                task.cancel()
            with contextlib.suppress(AssertionError):
                self.settle()
        self.loop.close()


Work.TestCase.settings = settings(
    max_examples=500, stateful_step_count=50, deadline=None
)
test_the_runner_in_each_order = Work.TestCase

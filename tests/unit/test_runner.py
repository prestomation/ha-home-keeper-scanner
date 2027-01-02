"""The runner with a fake AI: what is saved, what is sent and what is stopped."""

from __future__ import annotations

import asyncio
import gc
from collections.abc import Awaitable, Callable
from dataclasses import replace
from typing import Any

import pytest

from scanner_kit import queue as q
from scanner_kit.extract import ScanError
from scanner_kit.readers import Reader
from scanner_kit.runner import Runner

AI = Reader("ai_task.big", "Big model", True)


def row(row_id: str) -> q.Row:
    photos = (q.Photo(file=f"{row_id}.jpg", side="cover"),)
    return q.Row(id=row_id, user_id="u", created=0, changed=0, photos=photos, reader=AI)


class Home:
    """A store and an AI. Each request waits until the test gives its answer."""

    def __init__(self, stored: q.Queue | None = None, limit: int = 1) -> None:
        self.saved: list[q.Queue] = []
        self.seen: list[q.Queue] = []
        self.asked: list[str] = []
        self.open: dict[str, asyncio.Future[Any]] = {}
        self.clock = 0.0
        self.ids = 0
        self.phone = False
        self.runner = Runner(
            stored or q.Queue(),
            read=self.read,
            save=self.save,
            may_send=lambda row: not self.phone,
            changed=self.seen.append,
            now=lambda: self.clock,
            new_id=self.new_id,
            limit=limit,
        )

    def new_id(self) -> str:
        self.ids += 1
        return f"r{self.ids}"

    async def save(self, queue: q.Queue) -> None:
        await asyncio.sleep(0)
        self.saved.append(queue)

    async def read(self, row: q.Row) -> Any:
        # The store must know the request before the AI gets it.
        assert q.find(self.saved[-1], row.id).request == row.request
        self.asked.append(row.id)
        self.open[row.id] = asyncio.get_running_loop().create_future()
        return await self.open[row.id]

    async def add(self, *ids: str) -> None:
        for row_id in ids:
            await self.runner.put(q.add(self.runner.queue, row(row_id)))
        await settle()

    async def end(self, row_id: str, result: Any) -> None:
        if isinstance(result, BaseException):
            self.open[row_id].set_exception(result)
        else:
            self.open[row_id].set_result(result)
        await settle()

    def state(self, row_id: str) -> tuple[str, str]:
        found = q.find(self.runner.queue, row_id)
        return found.state, found.note


async def settle() -> None:
    for _ in range(20):
        await asyncio.sleep(0)


def run(test: Callable[[], Awaitable[None]]) -> None:
    async def body() -> None:
        await test()

    asyncio.run(body())


def test_1_at_a_time_in_order_and_saved() -> None:
    async def body() -> None:
        home = Home()
        await home.add("a", "b")
        assert home.asked == ["a"]
        home.clock = 9000.0
        await home.end("a", {"title": "Heat"})
        assert home.asked == ["a", "b"]
        found = q.find(home.runner.queue, "a")
        assert found.reading is not None
        assert (found.reading.fields, found.reading.at) == ({"title": "Heat"}, 9000)
        await home.end("b", {"title": "Alien"})
        assert home.saved[-1] == home.seen[-1] == home.runner.queue

    run(body)


def test_2_at_a_time() -> None:
    async def body() -> None:
        home = Home(limit=2)
        await home.add("a", "b", "c")
        assert home.asked == ["a", "b"]
        await home.end("b", {"title": "B"})
        assert home.asked == ["a", "b", "c"]

    run(body)


def test_an_error_stops_1_row_only() -> None:
    async def body() -> None:
        home = Home()
        await home.add("a", "b", "c")
        await home.end("a", ScanError("ai_gone"))
        await home.end("b", RuntimeError("bug of a provider"))
        assert home.state("a") == (q.FAILED, "ai_gone")
        assert home.state("b") == (q.FAILED, "scan_ai_failed")
        assert home.asked == ["a", "b", "c"]

    run(body)


def test_stop_cancels_the_call_and_sends_the_next_row() -> None:
    async def body() -> None:
        home = Home()
        await home.add("a", "b")
        await home.runner.stop("r1")
        await settle()
        assert home.open["a"].cancelled()
        assert home.state("a") == (q.FAILED, "scan_stopped")
        assert home.asked == ["a", "b"]
        # An unknown request changes nothing.
        before = home.runner.queue
        await home.runner.stop("r99")
        assert home.runner.queue == before

    run(body)


def test_stop_a_request_of_a_deleted_row() -> None:
    async def body() -> None:
        home = Home()
        await home.add("a", "b")
        queue, _ = q.remove(home.runner.queue, "a")
        await home.runner.put(queue)
        await settle()
        assert home.asked == ["a"]
        await home.runner.stop(home.runner.queue.open[0].id)
        await settle()
        assert home.asked == ["a", "b"]

    run(body)


def test_close_keeps_the_request_in_the_store_and_a_restart_does_not_send_it() -> None:
    async def body() -> None:
        home = Home()
        await home.add("a", "b")
        await home.runner.close()
        await settle()
        assert home.open["a"].cancelled()
        assert home.asked == ["a"]
        stored = home.saved[-1]
        assert q.find(stored, "a").request is not None
        again = Home(stored)
        assert again.state("a") == (q.FAILED, "scan_stopped")
        await again.runner.start()
        await settle()
        assert again.asked == ["b"]
        await home.add("c")
        assert home.asked == ["a"]

    run(body)


def test_a_store_that_does_not_save_sends_nothing() -> None:
    async def body() -> None:
        home = Home()
        save, home.runner._save = home.runner._save, full
        with pytest.raises(OSError, match="no space"):
            await home.runner.put(q.add(home.runner.queue, row("a")))
        await settle()
        assert home.asked == []
        assert home.state("a") == (q.FAILED, "scan_not_saved")
        # The next change saves all again, and the line goes on.
        home.runner._save = save
        await home.add("b")
        assert home.asked == ["b"]
        assert home.saved[-1] == home.runner.queue

    run(body)


async def full(queue: q.Queue) -> None:
    raise OSError("no space")


def test_an_answer_that_is_not_saved_stays_and_the_line_waits() -> None:
    async def body() -> None:
        home = Home()
        await home.add("a", "b", "c")
        save, home.runner._save = home.runner._save, full
        await home.end("a", {"title": "Heat"})
        assert [r.state for r in home.runner.queue.rows] == [
            q.READY,
            q.WAITING,
            q.WAITING,
        ]
        home.runner._save = save
        await home.runner.start()
        await settle()
        assert home.asked == ["a", "b"]
        assert q.find(home.saved[-1], "a").state == q.READY

    run(body)


def test_close_waits_for_the_save_of_an_answer() -> None:
    async def body() -> None:
        home = Home()
        await home.add("a", "b")
        save, go = home.runner._save, asyncio.Event()

        async def slow(queue: q.Queue) -> None:
            await go.wait()
            await save(queue)

        home.runner._save = slow
        await home.end("a", {"title": "Heat"})
        closing = asyncio.ensure_future(home.runner.close())
        await settle()
        assert not closing.done()
        go.set()
        await closing
        assert q.find(home.saved[-1], "a").state == q.READY
        assert home.asked == ["a"]

    run(body)


def test_a_stop_during_a_slow_save_keeps_the_order() -> None:
    async def body() -> None:
        home = Home()
        save, go = home.runner._save, asyncio.Event()
        running = most = 0

        async def slow(queue: q.Queue) -> None:
            nonlocal running, most
            running += 1
            most = max(most, running)
            try:
                await go.wait()
                await save(queue)
            finally:
                running -= 1

        home.runner._save = slow
        adding = asyncio.ensure_future(home.add("a"))
        await settle()
        stopping = asyncio.ensure_future(home.runner.stop("r1"))
        await settle()
        go.set()
        await asyncio.gather(adding, stopping)
        assert most == 1
        assert home.asked == []
        assert home.saved[-1] == home.runner.queue
        assert q.find(home.saved[-1], "a").note == "scan_stopped"

    run(body)


def test_an_ai_that_cancels_its_own_work_does_not_block_the_line() -> None:
    async def body() -> None:
        home = Home()
        await home.add("a", "b")
        home.open["a"].cancel()
        await settle()
        assert home.state("a") == (q.FAILED, "scan_ai_failed")
        assert home.asked == ["a", "b"]

    run(body)


def test_an_ai_that_cancels_the_task_does_not_block_the_line() -> None:
    async def body() -> None:
        home = Home()
        read = home.runner._read

        async def odd(item: q.Row) -> Any:
            if item.id == "a":
                task = asyncio.current_task()
                assert task is not None
                task.cancel()
            return await read(item)

        home.runner._read = odd
        await home.add("a", "b")
        assert home.state("a") == (q.FAILED, "scan_ai_failed")
        assert home.asked[-1] == "b"

    run(body)


def test_close_saves_an_answer_again_after_an_error() -> None:
    async def body() -> None:
        home = Home()
        await home.add("a")
        save, home.runner._save = home.runner._save, full
        await home.end("a", {"title": "Heat"})
        home.runner._save = save
        await home.runner.close()
        assert q.find(home.saved[-1], "a").state == q.READY

    run(body)


def test_close_keeps_an_answer_that_came_just_now() -> None:
    async def body() -> None:
        home = Home()
        await home.add("a")
        home.open["a"].set_result({"title": "Heat"})
        await home.runner.close()
        assert q.find(home.saved[-1], "a").state == q.READY

    run(body)


def test_a_time_limit_of_close_does_not_cut_a_save() -> None:
    async def body() -> None:
        home = Home()
        await home.add("a")
        save, go = home.runner._save, asyncio.Event()

        async def slow(queue: q.Queue) -> None:
            await go.wait()
            await save(queue)

        home.runner._save = slow
        await home.end("a", {"title": "Heat"})
        with pytest.raises(TimeoutError):
            await asyncio.wait_for(home.runner.close(), 0.01)
        go.set()
        await settle()
        assert q.find(home.saved[-1], "a").state == q.READY

    run(body)


def test_after_1_failed_row_the_line_goes_on_if_the_store_works() -> None:
    async def body() -> None:
        home = Home()
        save, left = home.runner._save, 2

        async def twice(queue: q.Queue) -> None:
            nonlocal left
            if left:
                left -= 1
                await full(queue)
            await save(queue)

        home.runner._save = twice
        queue = q.add(q.add(home.runner.queue, row("a")), row("b"))
        with pytest.raises(OSError, match="no space"):
            await home.runner.put(queue)
        await settle()
        assert home.state("a") == (q.FAILED, "scan_not_saved")
        assert home.asked == ["b"]

    run(body)


def test_a_row_that_is_deleted_during_the_save_is_not_sent() -> None:
    async def body() -> None:
        home = Home()
        save, go = home.runner._save, asyncio.Event()

        async def slow(queue: q.Queue) -> None:
            await go.wait()
            await save(queue)

        home.runner._save = slow
        adding = asyncio.ensure_future(home.add("a", "b"))
        await settle()
        queue, _ = q.remove(home.runner.queue, "a")
        deleting = asyncio.ensure_future(home.runner.put(queue))
        await settle()
        go.set()
        await asyncio.gather(adding, deleting)
        await settle()
        assert home.asked == ["b"]
        assert home.runner.queue.open == ()

    run(body)


def test_a_failed_save_after_a_stop_makes_no_noise() -> None:
    async def body() -> None:
        noise: list[Any] = []
        loop = asyncio.get_running_loop()
        loop.set_exception_handler(lambda _, context: noise.append(context))
        home = Home()
        go = asyncio.Event()

        async def slow(queue: q.Queue) -> None:
            await go.wait()
            await full(queue)

        home.runner._save = slow
        adding = asyncio.ensure_future(home.add("a"))
        await settle()
        stopping = asyncio.ensure_future(home.runner.stop("r1"))
        await settle()
        go.set()
        await asyncio.gather(adding, stopping, return_exceptions=True)
        await settle()
        gc.collect()
        assert noise == []

    run(body)


def test_an_error_of_a_listener_loses_nothing() -> None:
    async def body() -> None:
        home = Home()

        def broken(queue: q.Queue) -> None:
            raise RuntimeError("render")

        home.runner._changed = broken
        await home.add("a")
        await home.end("a", {"title": "Heat"})
        assert q.find(home.saved[-1], "a").state == q.READY

    run(body)


def test_a_held_row_goes_when_its_time_is_over() -> None:
    async def body() -> None:
        home = Home()
        home.clock = 100.0
        held = replace(row("a"), hold=100.02)
        await home.runner.put(q.add(home.runner.queue, held))
        await settle()
        assert home.asked == []
        home.clock = 100.02
        await asyncio.sleep(0.04)
        assert home.asked == ["a"]

    run(body)


def test_a_held_row_that_is_removed_or_closed_is_not_sent() -> None:
    async def body() -> None:
        for end in ("remove", "close"):
            home = Home()
            held = replace(row("a"), hold=0.02)
            await home.runner.put(q.add(home.runner.queue, held))
            if end == "remove":
                queue, _ = q.remove(home.runner.queue, "a")
                await home.runner.put(queue)
            else:
                await home.runner.close()
            home.clock = 1.0
            await asyncio.sleep(0.04)
            assert home.asked == []
            assert home.runner._timer is None

    run(body)


def test_a_row_does_not_go_out_after_the_user_chose_the_phone() -> None:
    """The row waits for its first save when the user taps On this phone."""

    async def body() -> None:
        home = Home()
        save, go, saved = home.runner._save, asyncio.Event(), asyncio.Event()

        async def slow(queue: q.Queue) -> None:
            await go.wait()
            await save(queue)

        async def change() -> None:
            await saved.wait()
            home.phone = True

        home.runner._save = slow
        adding = asyncio.ensure_future(home.add("a", "b"))
        await settle()
        changing = asyncio.ensure_future(home.runner.phone_only(change))
        await settle()
        go.set()
        await adding
        # The setting is not saved yet, but the user already tapped.
        assert home.state("a") == (q.FAILED, "scan_phone_only")
        saved.set()
        await changing
        await settle()
        assert home.asked == []
        assert home.state("b") == (q.FAILED, "scan_phone_only")
        home.phone = False
        await home.add("c")
        assert home.asked == ["c"]

    run(body)


def test_a_setting_that_is_not_saved_changes_nothing() -> None:
    async def body() -> None:
        home = Home()
        await home.add("a", "b")

        async def change() -> None:
            raise OSError("no space")

        with pytest.raises(OSError, match="no space"):
            await home.runner.phone_only(change)
        assert home.state("b") == (q.WAITING, "")
        await home.end("a", {"title": "Heat"})
        assert home.asked == ["a", "b"]

    run(body)


def test_2_taps_on_the_phone_and_1_of_them_fails() -> None:
    """The first tap ends while the second one still saves."""

    async def body() -> None:
        home = Home()
        go = asyncio.Event()

        async def bad() -> None:
            raise OSError("no space")

        second = asyncio.ensure_future(home.runner.phone_only(go.wait))  # type: ignore[arg-type]
        await settle()
        with pytest.raises(OSError, match="no space"):
            await home.runner.phone_only(bad)
        await home.add("a")
        await settle()
        assert home.asked == []
        go.set()
        await second
        # Now no tap is open, so the setting decides.
        await home.add("b")
        await settle()
        assert home.asked == ["b"]

    run(body)


def test_a_stored_row_does_not_go_out_if_the_setting_is_the_phone() -> None:
    async def body() -> None:
        home = Home(q.add(q.Queue(), row("a")))
        home.phone = True
        await home.runner.start()
        await settle()
        assert home.asked == []
        assert home.state("a") == (q.FAILED, "scan_phone_only")

    run(body)


@pytest.mark.parametrize("closing", [False, True])
def test_only_a_failed_save_before_the_stop_is_an_error(
    closing: bool, caplog: pytest.LogCaptureFixture
) -> None:
    async def body() -> None:
        home = Home()
        await home.add("a")
        home.runner._save = full
        if closing:
            home.open["a"].set_result({"title": "Heat"})
            await home.runner.close()
        else:
            await home.end("a", {"title": "Heat"})

    with caplog.at_level("DEBUG"):
        run(body)
    found = {r.levelname for r in caplog.records if "is not saved" in r.message}
    assert found == ({"DEBUG"} if closing else {"ERROR"})

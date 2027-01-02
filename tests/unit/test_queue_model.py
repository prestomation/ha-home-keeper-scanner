"""Random sequences of what a user, an AI and a restart can do to the queue.

The model keeps its own simple books: what was sent, what was tapped, what the AI
answered and what was added. After each step it compares the queue with these books.
"""

from __future__ import annotations

import json

import pytest
from hypothesis import settings
from hypothesis import strategies as st
from hypothesis.stateful import (
    Bundle,
    RuleBasedStateMachine,
    initialize,
    invariant,
    precondition,
    rule,
)

from scanner_kit import queue as q
from scanner_kit.readers import ON_PHONE, Reader
from scanner_kit.store import dump, load

PICTURES = Reader("ai_task.big", "Big model", True)
TEXT = Reader("ai_task.small", "Small model", False)
HOUR = 3600.0
readers = st.sampled_from([PICTURES, TEXT, ON_PHONE])
waits = st.sampled_from([1.0, 60.0, 5 * HOUR, 20 * 24 * HOUR])


class Scans(RuleBasedStateMachine):
    """The queue next to simple books."""

    rows = Bundle("rows")

    @initialize(limit=st.sampled_from([1, 2]))
    def begin(self, limit: int) -> None:
        self.limit = limit
        self.queue = q.Queue()
        self.now = 1_000_000.0
        self.count = 0
        self.permits: dict[str, int] = {}
        self.sent: dict[str, int] = {}
        self.asked: dict[str, str] = {}
        """Each request that the AI works on, with its row."""
        self.stopped: set[str] = set()
        self.answers: dict[str, list[str]] = {}
        self.items: dict[str, str] = {}
        self.added: list[str] = []
        self.private = False
        self.typed: set[str] = set()
        """The rows that must show the title that the user typed."""

    def new(self, prefix: str) -> str:
        self.count += 1
        return f"{prefix}{self.count}"

    def row(self, row_id: str) -> q.Row | None:
        return next((r for r in self.queue.rows if r.id == row_id), None)

    def permit(self, row_id: str) -> None:
        """A tap of the user lets the queue send this row 1 time."""
        row = self.row(row_id)
        if row is not None and row.state == q.WAITING:
            self.permits[row_id] = self.sent.get(row_id, 0) + 1

    def working(self) -> list[str]:
        """The requests that the AI really works on."""
        return sorted(set(self.asked) - self.stopped)

    def waiting(self) -> bool:
        return any(r.state == q.WAITING for r in self.queue.rows)

    def forget(self, row_id: str) -> None:
        self.answers.pop(row_id, None)

    # ── The user ──

    @rule(target=rows, reader=readers, wait=waits, automatic=st.booleans())
    def scan(self, reader: Reader, wait: float, automatic: bool) -> str:
        self.now += wait
        row_id = self.new("r")
        row = q.Row(
            id=row_id,
            user_id="u",
            created=self.now,
            changed=self.now,
            photos=(q.Photo(file=f"{row_id}.jpg", side="cover"),),
            texts={"cover": "HEAT"},
            reader=reader,
            hold=self.now + q.HOLD_SECONDS if automatic else 0,
        )
        self.queue = q.add(self.queue, row)
        self.private = False
        self.permit(row_id)
        return row_id

    @rule(row_id=rows, title=st.sampled_from(["Heat", None]))
    def phone(self, row_id: str, title: str | None) -> None:
        fields = {"title": title, "certainty": 0.5} if title else None
        try:
            self.queue = q.read_on_phone(
                self.queue, row_id, {"cover": "x"}, fields, self.now
            )
        except q.QueueError:
            row = self.row(row_id)
            assert row is None or row.state == q.DONE

    @rule(row_id=rows)
    def type_title(self, row_id: str) -> None:
        try:
            self.queue = q.type_title(self.queue, row_id, "Typed", self.now)
        except q.QueueError:
            row = self.row(row_id)
            assert row is None or row.state == q.DONE
            return
        row = self.row(row_id)
        assert row is not None
        assert row.reading is not None
        assert (row.state, row.reading.fields["title"]) == (q.READY, "Typed")
        self.typed.add(row_id)

    @rule(row_id=rows, pick=st.integers(0, 3))
    def look(self, row_id: str, pick: int) -> None:
        row = self.row(row_id)
        if row is None or row.state != q.READY:
            return
        index = pick % len(row.readings)
        self.queue = q.show(self.queue, row_id, index, self.now)
        # The user chose another reading.
        self.typed.discard(row_id)
        after = self.row(row_id)
        assert after is not None
        assert after.reading == row.readings[index]

    @rule(row_id=rows, reader=readers)
    def try_again(self, row_id: str, reader: Reader) -> None:
        try:
            self.queue = q.send_again(self.queue, row_id, reader, self.now, "u")
        except q.QueueError:
            return
        self.private = False
        self.permit(row_id)

    @rule(row_id=rows, reader=readers)
    def add_the_back(self, row_id: str, reader: Reader) -> None:
        row = self.row(row_id)
        if row is None:
            return
        photo = q.Photo(file="b.jpg", side="back")
        try:
            self.queue = q.add_photo(
                self.queue, row_id, photo, "", reader, self.now, "u"
            )
        except q.QueueError:
            assert row.state == q.DONE
            return
        new = photo not in row.photos
        if new and row.request is None and row.state != q.WAITING and reader.is_ai:
            self.private = False
            self.permit(row_id)

    @rule(row_id=rows, on=st.booleans())
    def take_the_back(self, row_id: str, on: bool) -> None:
        if self.row(row_id) is not None:
            self.queue = q.wait_for_back(self.queue, row_id, on, self.now)

    @rule(row_id=rows)
    def confirm(self, row_id: str) -> None:
        """Also after the user typed the title, so in each state."""
        row = self.row(row_id)
        item = (row and row.item_id) or self.new("i")
        try:
            self.queue = q.confirm(self.queue, row_id, item, self.now)
        except q.QueueError as err:
            assert (row is None) == (err.key == "scan_gone")
            assert row is None or row.state == q.DONE
            return
        assert row is not None
        assert row.state != q.DONE
        if row.item_id is None:
            self.added.append(row_id)
            self.items[item] = row_id
        self.forget(row_id)

    @precondition(lambda self: any(r.item_id for r in self.queue.rows))
    @rule()
    def confirm_as_another_item(self) -> None:
        """A proposal for 1 item never goes to another, and an item has 1 row."""
        item = next(r.item_id for r in self.queue.rows if r.item_id)
        for row in self.queue.rows:
            other = "i0" if row.item_id == item else item
            try:
                q.confirm(self.queue, row.id, other, self.now)
            except q.QueueError as err:
                assert err.key == "scan_already_added"
            else:
                raise AssertionError("2 items for 1 row, or 2 rows for 1 item")

    @rule(row_id=rows)
    def delete(self, row_id: str) -> None:
        row = self.row(row_id)
        if row is None:
            return
        self.queue, files = q.remove(self.queue, row_id)
        assert files == (() if row.item_id else tuple(p.file for p in row.photos))
        self.forget(row_id)

    @precondition(lambda self: self.items)
    @rule(target=rows, reader=readers, pick=st.integers(0, 99), photos=st.booleans())
    def read_again(self, reader: Reader, pick: int, photos: bool) -> str:
        items = sorted(self.items)
        item = items[pick % len(items)]
        file = self.new("photo")
        row = q.Row(
            id=self.new("r"),
            user_id="u",
            created=self.now,
            changed=self.now,
            photos=(q.Photo(file=file, side="cover"),) if photos else (),
            texts={"cover": "HEAT"},
            reader=reader,
            item_id=item,
        )
        try:
            self.queue, row_id = q.read_again(self.queue, row)
        except q.QueueError as err:
            assert err.key == "scan_nothing_to_send"
            return row.id
        self.private = False
        self.permit(row_id)
        after = self.row(row_id)
        assert after is not None
        assert after.state == q.READING or after.photos == row.photos
        assert reader.is_ai or after.state != q.WAITING
        return row_id

    @precondition(lambda self: self.items)
    @rule(pick=st.integers(0, 99))
    def delete_item(self, pick: int) -> None:
        item = sorted(self.items)[pick % len(self.items)]
        for row in self.queue.rows:
            if row.item_id == item:
                self.forget(row.id)
        self.queue = q.item_deleted(self.queue, item)
        del self.items[item]

    @precondition(lambda self: self.items)
    @rule(pick=st.integers(0, 99))
    def delete_photos(self, pick: int) -> None:
        item = sorted(self.items)[pick % len(self.items)]
        self.queue = q.photos_deleted(self.queue, item)

    @rule()
    def only_phone(self) -> None:
        self.queue = q.phone_only(self.queue, self.now)
        self.private = True

    # ── The server and the AI ──

    @precondition(lambda self: self.waiting())
    @rule()
    def send(self) -> None:
        request = self.new("q")
        left = q.next_start(self.queue, self.now, self.limit)
        free = len(self.working()) < self.limit and left == 0
        self.queue, row = q.start(self.queue, request, self.now, self.limit)
        assert (row is not None) == free, "the next row goes when the AI is free"
        if row is None:
            return
        assert not self.private, "sent after the setting On this phone"
        assert row.reader.is_ai
        assert row.hold <= self.now, "sent before the user could remove it"
        assert row.photos if row.reader.pictures else any(row.texts.values())
        self.sent[row.id] = self.sent.get(row.id, 0) + 1
        assert self.sent[row.id] <= self.permits.get(row.id, 0), "sent with no tap"
        self.asked[request] = row.id

    @precondition(lambda self: self.asked)
    @rule(pick=st.integers(0, 99), wait=waits, good=st.booleans())
    def ai(self, pick: int, wait: float, good: bool) -> None:
        """Any open request can end, in any order, also one from before a restart."""
        self.now += wait
        request = sorted(self.asked)[pick % len(self.asked)]
        row_id = self.asked.pop(request)
        before = self.row(row_id)
        if not good:
            self.queue = q.fail(self.queue, request, "ai_failed", self.now)
            after = self.row(row_id)
            if before is not None and before.shown >= 0 and after is not None:
                assert after.reading == before.reading, "the screen changed by itself"
            return
        title = f"answer {request}"
        fields = {"title": title, "creator": title}
        self.queue = q.answer(self.queue, request, fields, self.now)
        if before is not None and request not in self.stopped:
            self.answers.setdefault(row_id, []).append(title)
            row = self.row(row_id)
            assert row is not None
            assert row.state == q.READY
            if before.state == q.READY:
                assert row.reading == before.reading, "the screen changed by itself"

    @rule()
    def restart(self) -> None:
        self.queue = q.restart(load(json.loads(json.dumps(dump(self.queue)))), self.now)
        self.stopped |= set(self.asked)
        assert all(r.request is None for r in self.queue.rows)

    @rule(wait=waits)
    def clean_up(self, wait: float) -> None:
        self.now += wait
        before = self.queue
        self.queue, files = q.expire(self.queue, self.now)
        kept = {r.id for r in self.queue.rows}
        for row in before.rows:
            if row.id in kept:
                continue
            assert row.state in (q.READY, q.FAILED)
            assert row.request is None
            assert self.now - row.changed > q.KEEP_DAYS * 24 * HOUR
            assert row.item_id is not None or row.photos[0].file in files
            self.forget(row.id)

    # ── The rules ──

    @invariant()
    def rules_hold(self) -> None:
        if hasattr(self, "queue"):
            assert q.problems(self.queue, self.limit) == []
            assert load(json.loads(json.dumps(dump(self.queue)))) == self.queue

    @invariant()
    def no_answer_is_lost(self) -> None:
        # A typed title replaces the title of an answer, but not its other fields. The
        # typed reading is a copy, so an answer can be there more than 1 time.
        for row_id, answers in getattr(self, "answers", {}).items():
            row = self.row(row_id)
            assert row is not None
            found = dict.fromkeys(
                r.fields.get("creator") for r in row.readings if r.by == q.BY_AI
            )
            assert [a for a in found if a in answers] == answers

    @invariant()
    def a_row_with_no_result_says_why(self) -> None:
        for row in getattr(self, "queue", q.Queue()).rows:
            assert row.state != q.FAILED or row.note

    @invariant()
    def a_typed_title_stays(self) -> None:
        for row in getattr(self, "queue", q.Queue()).rows:
            if row.id in self.typed and row.reading is not None:
                assert row.reading.fields["title"] == "Typed"

    @invariant()
    def the_ai_has_no_more_than_the_limit(self) -> None:
        if hasattr(self, "queue"):
            assert len(self.working()) <= self.limit

    def teardown(self) -> None:
        """The AI answers each request, so at the end no row waits."""
        while hasattr(self, "queue") and (self.working() or self.waiting()):
            if self.working():
                request = self.working()[0]
                del self.asked[request]
                self.queue = q.answer(self.queue, request, {"title": "x"}, self.now)
            else:
                request = self.new("q")
                self.now += q.next_start(self.queue, self.now, self.limit) or 0
                self.queue, row = q.start(self.queue, request, self.now, self.limit)
                assert row is not None
                self.asked[request] = row.id

    @invariant()
    def no_item_is_added_2_times(self) -> None:
        added = getattr(self, "added", [])
        assert len(added) == len(set(added))

    @invariant()
    def estimates_make_sense(self) -> None:
        for row in getattr(self, "queue", q.Queue()).rows:
            guess = q.estimate(self.queue, row.id, self.now)
            assert q.estimates(self.queue, self.now)[row.id] == pytest.approx(guess)
            assert guess is None or guess >= 0


Scans.TestCase.settings = settings(
    max_examples=400, stateful_step_count=40, deadline=None
)
TestScans = Scans.TestCase

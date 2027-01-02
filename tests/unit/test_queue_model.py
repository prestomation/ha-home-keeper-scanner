"""Random sequences of what a user, an AI and a restart can do to the queue.

The model keeps its own simple books: what was sent, what was tapped, what the AI
answered and what was added. After each step it compares the queue with these books.
"""

from __future__ import annotations

import json
from typing import Any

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
from scanner_kit import view
from scanner_kit.extract import Form
from scanner_kit.readers import ON_PHONE, Reader
from scanner_kit.store import dump, load

PICTURES = Reader("ai_task.big", "Big model", True)
TEXT = Reader("ai_task.small", "Small model", False)
HOUR = 3600.0
FORM = Form(kinds=(), formats=())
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
        self.scans: dict[str, tuple[q.Row, dict[str, Any]]] = {}
        """What the browser sent for each scan, to send it again."""
        self.free_at: dict[str, float] = {}
        """The time before which a row must not go out."""
        self.seen: dict[tuple[str, str], str] = {}
        """The title of each choice that was on a screen, by row and id."""
        self.disk: set[str] = set()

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

    def delete_files(self, before: q.Queue, files: tuple[str, ...]) -> None:
        """The companion deletes these files, which must be all that nobody needs."""
        gone = q.used_files(before) - q.used_files(self.queue)
        assert set(files) == gone
        assert len(files) == len(set(files))
        self.disk -= gone

    @rule(
        target=rows,
        reader=readers,
        wait=waits,
        automatic=st.booleans(),
        text=st.sampled_from(["", "HEAT"]),
        found=st.sampled_from([None, ("Heat",), ("Heat", "Haet")]),
        typed=st.sampled_from(["", "", "Typed"]),
        photo=st.booleans(),
    )
    def scan(
        self,
        reader: Reader,
        wait: float,
        automatic: bool,
        text: str,
        found: tuple[str, ...] | None,
        typed: str,
        photo: bool,
    ) -> str:
        """A photo, or only a title that the user typed."""
        self.now += wait
        row_id = self.new("r")
        photos = (q.Photo(file=f"{row_id}.jpg", side="cover"),)
        if typed and not photo:
            photos = ()
        row = q.Row(
            id=row_id,
            user_id="u",
            created=self.now,
            changed=self.now,
            photos=photos,
            reader=reader,
        )
        fields = found and {
            "title": found[0],
            "titles": [*found[1:]],
            "certainty": 0.5,
        }
        sent = {"text": text, "fields": fields, "title": typed, "auto": automatic}
        self.scans[row_id] = (row, sent)
        self.disk |= {p.file for p in photos}
        self.queue = q.scan(self.queue, row, now=self.now, **sent)
        made = self.row(row_id)
        assert made is not None
        can = photos and (reader.pictures or (reader.is_ai and text))
        if typed:
            assert made.reading is not None
            assert (made.state, made.reading.fields["title"]) == (q.READY, typed)
            self.typed.add(row_id)
        elif can:
            assert made.state == q.WAITING
            self.private = False
            if automatic:
                self.free_at[row_id] = self.now + 5
            assert made.hold == self.free_at.get(row_id, 0)
        else:
            assert made.state == (q.READY if found else q.FAILED)
        self.permit(row_id)
        return row_id

    @rule(row_id=rows, automatic=st.booleans())
    def scan_again(self, row_id: str, automatic: bool) -> None:
        """A late copy changes nothing, also after the row is gone."""
        if row_id in self.scans:
            row, sent = self.scans[row_id]
            late = q.scan(self.queue, row, now=self.now, **(sent | {"auto": automatic}))
            assert late == self.queue

    @rule(row_id=rows, title=st.sampled_from(["Heat", None]))
    def phone(self, row_id: str, title: str | None) -> None:
        fields = title and {"title": title, "titles": ["Haet"], "certainty": 0.5}
        try:
            self.queue = q.read_on_phone(
                self.queue, row_id, {"cover": "x"}, fields or None, self.now
            )
        except q.QueueError:
            row = self.row(row_id)
            assert row is None or row.state == q.DONE

    @rule(row_id=rows)
    def type_title(self, row_id: str) -> None:
        before = self.row(row_id)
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
        assert before is not None
        # The typed reading is just after the one that the user saw.
        assert row.shown == before.shown + 1 or before.reading is None
        others = (*row.readings[: row.shown], *row.readings[row.shown + 1 :])
        assert others == before.readings
        if before.reading is not None:
            later = len(row.readings) - row.shown
            assert later == len(before.readings) - before.shown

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

    @rule(row_id=rows, pick=st.integers(0, 3))
    def look_and_type(self, row_id: str, pick: int) -> None:
        """The user goes back to an older reading and types its title."""
        self.look(row_id, pick)
        self.type_title(row_id)

    @rule(row_id=rows, reader=readers)
    def try_again(self, row_id: str, reader: Reader) -> None:
        try:
            self.queue = q.send_again(self.queue, row_id, reader, self.now, "u")
        except q.QueueError:
            return
        self.private = False
        self.permit(row_id)

    @rule(row_id=rows, reader=readers, file=st.sampled_from(["b.jpg", "c.jpg"]))
    def add_the_back(self, row_id: str, reader: Reader, file: str) -> None:
        row = self.row(row_id)
        if row is None:
            return
        # 2 rows can have the same file, so it goes away only with the last one.
        photo, before = q.Photo(file=file, side="back"), self.queue
        try:
            self.queue, files = q.add_photo(
                self.queue, row_id, photo, "", reader, self.now, "u"
            )
        except q.QueueError:
            assert row.state == q.DONE
            return
        new = photo not in row.photos
        self.disk.add(file)
        if row.item_id is None:
            self.delete_files(before, files)
        else:
            assert files == ()
        if new:
            self.free_at.pop(row_id, None)
            after = self.row(row_id)
            assert after is not None
            assert after.hold == 0, "the row waits for a back that is there"
        if new and row.request is None and row.state != q.WAITING and reader.is_ai:
            self.private = False
            self.permit(row_id)

    @rule(row_id=rows, on=st.booleans())
    def take_the_back(self, row_id: str, on: bool) -> None:
        if (row := self.row(row_id)) is not None:
            self.queue = q.wait_for_back(self.queue, row_id, on, self.now)
            if row.state == q.WAITING:
                self.free_at[row_id] = self.now + (60 if on else 5)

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

    @rule(row_id=rows, word=st.sampled_from(["", "answer", "error"]))
    def confirm_during_an_answer(self, row_id: str, word: str) -> None:
        """The AI can end its request while the companion saves the item."""
        row = self.row(row_id)
        if row is None or row.state == q.DONE:
            return
        item, readings = row.item_id or self.new("i"), len(row.readings)
        request = row.request.id if row.request else None
        if word and request in self.asked:
            self.end_request(request, good=word == "answer")
        came = bool(word == "answer" and request)
        self.queue = q.confirmed(self.queue, row_id, item, self.now, readings)
        if row.item_id is None:
            self.added.append(row_id)
            self.items[item] = row_id
        after = self.row(row_id)
        if came:
            assert after is not None
            assert (after.state, after.item_id) == (q.READY, item)
            assert after.shown == len(after.readings) - 1 == readings
            self.typed.discard(row_id)
            return
        assert (after is not None) == (request is not None and not word)
        assert after is None or after.state == q.DONE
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
        before = self.queue
        self.queue, files = q.remove(self.queue, row_id)
        if row.item_id is None:
            self.delete_files(before, files)
        else:
            assert files == ()
        self.forget(row_id)

    @precondition(lambda self: self.items)
    @rule(target=rows, reader=readers, pick=st.integers(0, 99), photos=st.booleans())
    def read_again(self, reader: Reader, pick: int, photos: bool) -> str:
        items = sorted(self.items)
        item = items[pick % len(items)]
        file = self.new("photo")
        self.disk.add(file)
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
        assert self.free_at.get(row.id, 0) <= self.now, "the user could not remove it"
        assert row.photos if row.reader.pictures else any(row.texts.values())
        self.sent[row.id] = self.sent.get(row.id, 0) + 1
        assert self.sent[row.id] <= self.permits.get(row.id, 0), "sent with no tap"
        self.asked[request] = row.id

    @precondition(lambda self: self.asked)
    @rule(pick=st.integers(0, 99), wait=waits, good=st.booleans())
    def ai(self, pick: int, wait: float, good: bool) -> None:
        """Any open request can end, in any order, also one from before a restart."""
        self.now += wait
        self.end_request(sorted(self.asked)[pick % len(self.asked)], good)

    def end_request(self, request: str, good: bool) -> None:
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
            self.forget(row.id)
        gone = [r for r in before.rows if r.id not in kept and r.item_id is None]
        lost = {p.file for r in gone for p in r.photos} - q.used_files(self.queue)
        assert set(files) == lost
        assert len(files) == len(lost)
        self.disk -= lost

    @rule(seconds=st.sampled_from([0.5, 4.0, 5.0, 61.0]))
    def time_goes_on(self, seconds: float) -> None:
        self.now += seconds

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
                fields = row.reading.fields
                assert (fields["title"], fields["certainty"]) == ("Typed", 1)
                assert fields["typed"] == ["title"]
                assert "titles" not in fields

    @invariant()
    def an_old_choice_is_never_another_title(self) -> None:
        """The user can tap on a screen that is some changes behind."""
        seen = getattr(self, "seen", {})
        rows = {r.id: r for r in getattr(self, "queue", q.Queue()).rows}
        for row in rows.values():
            for c in view.row(FORM, row, self.now, None)["choices"]:
                assert seen.setdefault((row.id, c["id"]), c["title"]) == c["title"]
        for (row_id, choice), title in seen.items():
            if row_id in rows:
                try:
                    assert view.chosen(rows[row_id], choice) == title
                except q.QueueError as err:
                    assert err.key == "scan_changed"

    @invariant()
    def each_photo_is_there(self) -> None:
        if hasattr(self, "disk"):
            assert q.used_files(self.queue) <= self.disk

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
    max_examples=600, stateful_step_count=40, deadline=None
)
TestScans = Scans.TestCase

"""The queue, 1 case at a time. The random sequences are in test_queue_model.py."""

from __future__ import annotations

from dataclasses import replace
from types import MappingProxyType
from typing import Any

import pytest

from scanner_kit import queue as q
from scanner_kit.readers import ON_PHONE, Reader
from scanner_kit.store import FORMAT, NewerFormat, dump, load

PICTURES = Reader("ai_task.big", "Big model", True)
TEXT = Reader("ai_task.small", "Small model", False)
DAY = 24 * 60 * 60


def row(row_id: str = "a", **more: Any) -> q.Row:
    base: dict[str, Any] = {
        "id": row_id,
        "user_id": "u",
        "created": 0.0,
        "changed": 0.0,
        "photos": (q.Photo(file=f"{row_id}.jpg", side="cover"),),
        "texts": {"cover": "HEAT"},
        "reader": PICTURES,
    }
    return q.Row(**(base | more))


def phone(title: str = "Phone") -> q.Reading:
    return q.Reading(by=q.BY_PHONE, at=1, fields={"title": title})


def filled(*rows: q.Row) -> q.Queue:
    return filled_on(q.Queue(), *rows)


def filled_on(queue: q.Queue, *rows: q.Row) -> q.Queue:
    for item in rows:
        queue = q.add(queue, item)
    return queue


def sent(*rows: q.Row, now: float = 10) -> q.Queue:
    """The queue after the first row went to the AI as request r1."""
    queue, started = q.start(filled(*rows), "r1", now)
    assert started is not None
    return queue


def add_photo(*args: Any) -> q.Queue:
    return q.add_photo(*args)[0]


def refused(key: str) -> Any:
    return pytest.raises(q.QueueError, match=f"^{key}$")


def test_add() -> None:
    assert q.find(filled(row(note="x")), "a") == row(state=q.WAITING)
    with refused("scan_exists"):
        filled(row(), row())
    with refused("scan_exists"):
        filled(row("a", item_id="i"), row("b", item_id="i"))
    with refused("scan_nothing_to_send"):
        filled(row(photos=()))
    with refused("scan_nothing_to_send"):
        filled(row(reader=TEXT, texts={"cover": ""}))
    assert q.find(filled(row(reader=TEXT, photos=())), "a").state == q.WAITING


def test_add_a_row_that_the_phone_read() -> None:
    got = q.find(filled(row(reader=ON_PHONE, readings=(phone(),))), "a")
    assert (got.state, got.shown, got.note) == (q.READY, 0, "")
    empty = q.find(filled(row(reader=ON_PHONE)), "a")
    assert (empty.state, empty.reading) == (q.FAILED, None)


def test_start_sends_1_at_a_time_in_order() -> None:
    queue = sent(row("a"), row("b"), row("c"))
    assert q.find(queue, "a").request == q.Request(id="r1", started=10, reader=PICTURES)
    assert q.find(queue, "a").changed == 10
    assert q.start(queue, "r2", 11) == (queue, None)
    two, second = q.start(queue, "r2", 11, limit=2)
    assert second is not None
    assert second.id == "b"
    assert q.start(two, "r3", 12, limit=2)[1] is None
    assert q.start(q.Queue(), "r1", 0) == (q.Queue(), None)


def test_an_answer_after_hours() -> None:
    queue = q.answer(sent(row()), "r1", {"title": "Heat"}, 50_000)
    got = q.find(queue, "a")
    assert got.reading == q.Reading(
        by=q.BY_AI,
        at=50_000,
        fields={"title": "Heat"},
        entity_id="ai_task.big",
        name="Big model",
    )
    assert (got.state, got.request, got.changed) == (q.READY, None, 50_000)
    assert queue.times == {"ai_task.big|pictures": (49_990,)}


def test_an_answer_that_nobody_asked_for_has_no_effect() -> None:
    queue = sent(row())
    assert q.answer(queue, "r9", {"title": "x"}, 20) == queue
    assert q.fail(queue, "r9", "ai_failed", 20) == queue
    gone, _ = q.remove(queue, "a")
    assert q.answer(gone, "r1", {"title": "x"}, 20) == q.Queue(ended=("a",))


def test_the_user_reads_on_the_phone_while_the_ai_works() -> None:
    queue = q.read_on_phone(sent(row()), "a", {"cover": "new"}, {"title": "Phone"}, 20)
    got = q.find(queue, "a")
    assert (got.state, got.texts, got.changed) == (q.READY, {"cover": "new"}, 20)
    assert got.request is not None
    queue = q.answer(queue, "r1", {"title": "AI"}, 30)
    got = q.find(queue, "a")
    assert [r.fields["title"] for r in got.readings] == ["Phone", "AI"]
    assert got.reading is not None
    assert got.reading.by == q.BY_PHONE
    assert q.find(q.show(q.show(queue, "a", 1, 31), "a", 0, 32), "a").shown == 0
    shown = q.find(q.show(queue, "a", 1, 31), "a")
    assert (shown.shown, shown.changed) == (1, 31)
    for index in (-1, 2):
        with refused("scan_gone"):
            q.show(queue, "a", index, 31)
    with refused("scan_gone"):
        q.show(sent(row()), "a", 0, 31)


def test_the_phone_finds_no_title() -> None:
    queue = q.read_on_phone(filled(row()), "a", {}, None, 5)
    got = q.find(queue, "a")
    # The AI can still find it.
    assert (got.state, got.note, got.changed) == (q.WAITING, "", 5)
    alone = filled(row(reader=ON_PHONE))
    got = q.find(q.read_on_phone(alone, "a", {}, None, 5), "a")
    assert (got.state, got.note) == (q.FAILED, "scan_no_title")
    assert got.texts == {"cover": "HEAT"}
    # A second try finds one, so nothing says that there is no title.
    again = q.read_on_phone(alone, "a", {}, None, 5)
    got = q.find(q.read_on_phone(again, "a", {}, {"title": "P"}, 6), "a")
    assert (got.state, got.note) == (q.READY, "")
    stopped = q.restart(sent(row()), 20)
    got = q.find(q.read_on_phone(stopped, "a", {}, None, 21), "a")
    assert got.note == "scan_stopped"
    ready = q.answer(sent(row()), "r1", {"title": "AI"}, 20)
    same = q.find(q.read_on_phone(ready, "a", {}, None, 21), "a")
    assert (same.state, same.shown) == (q.READY, 0)


def test_an_error_uses_the_last_text_of_the_phone() -> None:
    readings = (phone("one"), phone("two"))
    got = q.find(q.fail(sent(row(readings=readings)), "r1", "ai_failed", 20), "a")
    assert (got.state, got.shown, got.note, got.request) == (
        q.READY,
        1,
        "ai_failed",
        None,
    )
    none = q.fail(sent(row()), "r1", "ai_failed", 20)
    got = q.find(none, "a")
    assert (got.state, got.shown, got.note, got.changed) == (
        q.FAILED,
        -1,
        "ai_failed",
        20,
    )
    # The phone reads later. The reason stays on the screen.
    later = q.find(q.read_on_phone(none, "a", {"cover": "x"}, {"title": "P"}, 21), "a")
    assert (later.state, later.note) == (q.READY, "ai_failed")


def test_an_error_does_not_change_what_the_user_looks_at() -> None:
    queue = q.read_on_phone(sent(row()), "a", {}, {"title": "Phone"}, 20)
    got = q.find(q.fail(queue, "r1", "ai_failed", 30), "a")
    assert (got.state, got.note, got.shown, got.request) == (q.READY, "", 0, None)


def test_try_again_is_1_new_request() -> None:
    failed = q.fail(sent(row()), "r1", "ai_failed", 20)
    queue = q.send_again(failed, "a", TEXT, 21, "tapped")
    got = q.find(queue, "a")
    assert (got.state, got.reader, got.note, got.changed) == (q.WAITING, TEXT, "", 21)
    # The user who tapped must be allowed to use the AI.
    assert got.user_id == "tapped"
    with refused("scan_busy"):
        q.send_again(queue, "a", TEXT, 22, "u")
    with refused("scan_nothing_to_send"):
        q.send_again(failed, "a", ON_PHONE, 22, "u")
    with refused("scan_gone"):
        q.send_again(failed, "b", TEXT, 22, "u")


def test_try_again_while_the_request_is_open_sends_nothing() -> None:
    queue = q.read_on_phone(sent(row()), "a", {}, {"title": "Phone"}, 20)
    got = q.find(q.send_again(queue, "a", TEXT, 21, "u"), "a")
    assert (got.state, got.changed, got.note) == (q.READING, 21, "")
    assert got.request is not None
    assert got.request.id == "r1"


def test_confirm() -> None:
    assert q.confirm(filled(row()), "a", "i1", 5).rows == ()
    queue = q.confirm(sent(row()), "a", "i1", 20)
    got = q.find(queue, "a")
    assert (got.state, got.item_id, got.changed) == (q.DONE, "i1", 20)
    with refused("scan_already_added"):
        q.confirm(queue, "a", "i1", 21)
    with refused("scan_gone"):
        q.read_on_phone(queue, "a", {}, {"title": "x"}, 21)
    assert q.fail(queue, "r1", "ai_failed", 30).rows == ()
    # The answer comes after the item is there: a proposal for the same item only.
    late = q.answer(queue, "r1", {"title": "AI"}, 30)
    got = q.find(late, "a")
    assert (got.state, got.item_id, got.shown) == (q.READY, "i1", 0)
    with refused("scan_already_added"):
        q.confirm(late, "a", "i2", 31)
    assert q.confirm(late, "a", "i1", 31).rows == ()


def test_remove_gives_the_photos_of_a_row_with_no_item() -> None:
    queue = filled(row("a"), row("b", item_id="i1"))
    left, files = q.remove(queue, "a")
    assert (left.rows, left.ended, files) == (queue.rows[1:], ("a",), ("a.jpg",))
    left, files = q.remove(queue, "b")
    assert (left.rows, left.ended, files) == (queue.rows[:1], ("b",), ())
    with refused("scan_gone"):
        q.remove(queue, "c")


def test_a_photo_that_another_row_names_stays() -> None:
    same = (q.Photo(file="x.jpg", side="cover"),)
    old = -q.KEEP_DAYS * DAY - 1
    ready = {"photos": same, "readings": (phone(),), "reader": ON_PHONE}
    queue = filled(row("a", **ready), row("b", **ready), row("c", item_id="i", **ready))
    assert q.used_files(queue) == {"x.jpg"}
    assert q.remove(queue, "a")[1] == ()
    alone = filled(row("a", changed=old, **ready), row("b", changed=old, **ready))
    assert q.expire(alone, 0)[1] == ("x.jpg",)
    both = filled(row("a", changed=old, **ready), row("b", **ready))
    assert q.expire(both, 0)[1] == ()


def test_an_old_row_gives_back_each_photo() -> None:
    photos = tuple(q.Photo(file=f"{side}.jpg", side=side) for side in ("cover", "back"))
    old = -q.KEEP_DAYS * DAY - 1
    queue = filled(
        row("a", photos=photos, changed=old, readings=(phone(),), reader=ON_PHONE)
    )
    assert q.expire(queue, 0)[1] == ("cover.jpg", "back.jpg")


def test_a_new_photo_of_a_side_replaces_the_old_one() -> None:
    new = q.Photo(file="new.jpg", side="cover")
    for more, files in (({}, ("a.jpg",)), ({"item_id": "i"}, ())):
        for queue in (filled(row(**more)), sent(row(**more))):
            got = q.add_photo(queue, "a", new, "", PICTURES, 20, "u")
            assert (q.used_files(got[0]), got[1]) == ({"new.jpg"}, files)
    queue = filled(row(), row("b", photos=(q.Photo(file="a.jpg", side="spine"),)))
    assert q.add_photo(queue, "a", new, "", PICTURES, 20, "u")[1] == ()


def test_a_late_copy_of_a_scan_that_is_gone_makes_no_row() -> None:
    removed = q.remove(filled(row()), "a")[0]
    for gone in (removed, q.confirm(filled(row()), "a", "i", 1)):
        again = {"text": "", "fields": None, "auto": True, "now": 2}
        assert q.scan(gone, row(), title="", **again) == gone
        assert q.scan(load(dump(gone)), row(photos=()), title="Heat", **again) == gone


def test_the_queue_remembers_only_the_newest_rows_that_are_gone() -> None:
    queue = q.Queue(ended=tuple(str(n) for n in range(q.MAX_ENDED)))
    queue = q.remove(filled_on(queue, row("a"), row("b")), "b")[0]
    assert len(queue.ended) == q.MAX_ENDED
    assert (queue.ended[0], queue.ended[-1]) == ("1", "b")
    assert q.problems(replace(queue, ended=("a",))) == ["a row that is gone is there"]


def test_a_photo_for_a_row_that_waits_has_its_own_reader() -> None:
    queue = filled(row(readings=(phone(),)))
    got = q.find(add_photo(queue, "a", BACK, "back", ON_PHONE, 2, "u"), "a")
    assert (got.state, got.note, len(got.photos)) == (q.READY, "", 2)
    other = replace(PICTURES, entity_id="ai_task.other")
    got = q.find(add_photo(queue, "a", BACK, "back", other, 2, "u"), "a")
    assert (got.state, got.reader) == (q.WAITING, other)
    bare = filled(row(texts={}))
    got = q.find(add_photo(bare, "a", BACK, "", TEXT, 2, "u"), "a")
    assert (got.state, got.note) == (q.FAILED, "scan_no_title")


def test_an_answer_during_the_save_of_a_confirm() -> None:
    queue = sent(row(readings=(phone(),)))
    same = q.confirmed(queue, "a", "i1", 12, 1)
    assert same == q.confirm(queue, "a", "i1", 12)
    late = q.answer(queue, "r1", {"title": "Heat"}, 11)
    assert q.find(late, "a").shown == 1
    looked = q.show(late, "a", 0, 11)
    assert q.find(q.confirmed(looked, "a", "i1", 12, 1), "a").shown == 1
    got = q.find(q.confirmed(late, "a", "i1", 12, 1), "a")
    assert (got.state, got.item_id, got.shown, got.changed) == (q.READY, "i1", 1, 12)
    assert q.confirmed(late, "a", "i1", 12, 2).rows == ()
    failed = q.fail(queue, "r1", "scan_ai_failed", 11)
    assert q.confirmed(failed, "a", "i1", 12, 1).rows == ()


def test_read_again() -> None:
    queue, row_id = q.read_again(q.Queue(), row("a", item_id="i1"))
    assert row_id == "a"
    with refused("scan_gone"):
        q.read_again(queue, row("b"))
    # 2 taps, 1 request.
    again = row("b", item_id="i1", photos=row("a").photos)
    assert q.read_again(queue, again) == (queue, "a")
    queue, _ = q.start(queue, "r1", 10)
    assert q.read_again(queue, row("b", item_id="i1")) == (queue, "a")
    queue = q.answer(queue, "r1", {"title": "AI"}, 20)
    fresh = row("b", item_id="i1", changed=30.0, reader=TEXT, texts={"back": "B"})
    fresh = replace(fresh, user_id="tapped")
    queue, row_id = q.read_again(queue, fresh)
    got = q.find(queue, "a")
    assert (row_id, got.state, got.reader, got.changed) == ("a", q.WAITING, TEXT, 30.0)
    assert got.user_id == "tapped"
    assert (got.photos, got.texts, len(got.readings)) == (
        fresh.photos,
        {"back": "B"},
        1,
    )
    other, row_id = q.read_again(queue, row("c", item_id="i2"))
    assert (row_id, len(other.rows)) == ("c", 2)


def test_read_again_on_the_phone_keeps_the_open_proposal() -> None:
    queue = q.answer(sent(row(item_id="i1")), "r1", {"title": "AI"}, 20)
    queue, row_id = q.read_again(
        queue, row("b", item_id="i1", reader=ON_PHONE, texts={})
    )
    got = q.find(queue, row_id)
    assert (got.id, got.state, got.texts) == ("a", q.READY, {"cover": "HEAT"})


def test_read_again_of_a_row_that_waits_takes_the_new_photos_and_reader() -> None:
    queue = filled(row("x"), row("a", item_id="i1"))
    fresh = row("b", item_id="i1", reader=TEXT, changed=9.0)
    got = q.find(q.read_again(queue, fresh)[0], "a")
    assert (got.state, got.photos, got.reader) == (q.WAITING, fresh.photos, TEXT)
    assert got.changed == 9
    phone_row = row("b", item_id="i1", reader=ON_PHONE, changed=9.0)
    got = q.find(q.read_again(queue, phone_row)[0], "a")
    assert (got.state, got.note, got.changed) == (q.FAILED, "scan_no_title", 9)


def test_an_old_row_that_is_read_again_does_not_expire() -> None:
    now = 31.0 * DAY
    queue = filled(row(item_id="i1", reader=ON_PHONE, readings=(phone(),)))
    fresh = row("b", item_id="i1", reader=ON_PHONE, changed=now)
    queue, _ = q.read_again(queue, fresh)
    assert q.expire(queue, now) == (queue, ())


def test_a_second_try_that_fails_keeps_the_first_reading() -> None:
    ready = q.answer(sent(row()), "r1", {"title": "Heat"}, 20)
    again = q.send_again(ready, "a", PICTURES, 21, "u")
    second, _ = q.start(again, "r2", 22)
    for queue in (
        q.fail(second, "r2", "ai_failed", 23),
        q.restart(second, 23),
        q.phone_only(again, 23),
    ):
        got = q.find(queue, "a")
        assert got.reading is not None
        assert (got.state, got.reading.fields["title"]) == (q.READY, "Heat")
        assert got.note


@pytest.mark.parametrize(
    ("by", "shown", "want"),
    [
        ("ppa", -1, 1),
        ("apa", -1, 1),
        ("aa", -1, 1),
        ("pp", 0, 0),
        ("ap", 0, 0),
        ("aap", 1, 1),
    ],
)
def test_the_reading_that_stays_after_an_error(by: str, shown: int, want: int) -> None:
    kinds = {"p": q.BY_PHONE, "a": q.BY_AI}
    readings = tuple(
        q.Reading(by=kinds[b], at=i, fields={"title": str(i)}) for i, b in enumerate(by)
    )
    queue = sent(row(readings=readings, shown=shown))
    got = q.find(q.fail(queue, "r1", "ai_failed", 20), "a")
    assert (got.state, got.shown, got.note) == (q.READY, want, "ai_failed")


def test_photos_deleted_keeps_an_open_proposal() -> None:
    ready = q.answer(sent(row(item_id="i1")), "r1", {"title": "Heat"}, 20)
    queue = q.photos_deleted(q.send_again(ready, "a", PICTURES, 21, "u"), "i1")
    assert q.find(queue, "a").state == q.READY


@pytest.mark.parametrize("how", ["remove", "item_deleted"])
def test_the_ai_still_works_for_a_row_that_is_gone(how: str) -> None:
    queue = sent(row("a"), row("b"))
    if how == "remove":
        queue, _ = q.remove(queue, "a")
    else:
        queue = q.item_deleted(q.confirm(queue, "a", "i1", 11), "i1")
    assert [r.id for r in queue.open] == ["r1"]
    assert q.start(queue, "r2", 12) == (queue, None)
    assert load(dump(queue)) == queue
    times = {"ai_task.big|pictures": (60.0,) * 3}
    timed = q.Queue(rows=queue.rows, open=queue.open, times=times)
    assert q.estimate(timed, "b", 20) == 110
    for done in (
        q.answer(queue, "r1", {"title": "x"}, 20),
        q.fail(queue, "r1", "ai_failed", 20),
        q.restart(queue, 20),
    ):
        assert done.open == ()
        started = q.start(done, "r2", 21)[1]
        assert started is not None
        assert started.id == "b"


def test_an_item_has_1_row() -> None:
    queue = q.add(sent(row("a")), row("b", item_id="i1"))
    with refused("scan_already_added"):
        q.confirm(queue, "a", "i1", 20)


def test_an_estimate_counts_an_open_request_of_a_later_row() -> None:
    queue = filled(row("a", reader=ON_PHONE), row("b"))
    queue, _ = q.start(queue, "r1", 0)
    queue = q.send_again(queue, "a", PICTURES, 1, "u")
    queue = q.Queue(rows=queue.rows, times={"ai_task.big|pictures": (60.0,) * 3})
    assert q.estimate(queue, "a", 1) == 119


def test_read_again_while_the_first_request_is_open() -> None:
    queue = q.confirm(sent(row()), "a", "i1", 20)
    queue, row_id = q.read_again(queue, row("b", item_id="i1"))
    got = q.find(queue, row_id)
    assert (row_id, got.state) == ("a", q.READING)
    assert q.start(queue, "r2", 21)[1] is None


def test_a_deleted_item_takes_its_proposals_with_it() -> None:
    queue = filled(row("a", item_id="i1"), row("b"))
    assert [r.id for r in q.item_deleted(queue, "i1").rows] == ["b"]


def test_deleted_photos() -> None:
    queue = filled(
        row("a", item_id="i1"), row("b", item_id="i2", reader=TEXT), row("c")
    )
    for item in ("i1", "i2"):
        queue = q.photos_deleted(queue, item)
    a, b, c = queue.rows
    assert (a.state, a.note, a.photos) == (q.FAILED, "scan_no_photos", ())
    assert (b.state, b.photos) == (q.WAITING, ())
    assert c == row("c")


def test_the_setting_on_this_phone_sends_nothing_more() -> None:
    queue = q.phone_only(sent(row("a"), row("b"), row("c", readings=(phone(),))), 20)
    a, b, c = queue.rows
    assert (a.state, a.changed) == (q.READING, 10)
    assert (b.state, b.note, b.changed) == (q.FAILED, "scan_phone_only", 20)
    assert (c.state, c.note) == (q.READY, "scan_phone_only")
    assert q.start(q.fail(queue, "r1", "x", 21), "r2", 22)[1] is None


def test_restart_stops_the_open_request_and_keeps_the_others() -> None:
    queue = q.restart(sent(row("a"), row("b")), 20)
    a, b = queue.rows
    assert (a.state, a.note, a.photos, a.changed) == (
        q.FAILED,
        "scan_stopped",
        row().photos,
        20,
    )
    assert b == row("b")


def test_expire() -> None:
    limit = q.KEEP_DAYS * DAY
    queue = filled(
        row("a", reader=ON_PHONE), row("b"), row("c", reader=ON_PHONE, item_id="i")
    )
    assert q.expire(queue, limit) == (queue, ())
    left, files = q.expire(queue, limit + 1)
    assert ([r.id for r in left.rows], files) == (["b"], ("a.jpg",))
    working = q.read_on_phone(sent(row()), "a", {}, {"title": "P"}, 20)
    assert q.expire(working, 9 * limit) == (working, ())


def test_estimate() -> None:
    queue = filled(row("a"), row("b"), row("t", reader=TEXT))
    assert q.estimate(queue, "a", 0) is None
    times = {q.time_key(PICTURES): (5.0, 100.0, 60.0)}
    queue = q.Queue(rows=queue.rows, times=times)
    assert (q.estimate(queue, "a", 0), q.estimate(queue, "b", 0)) == (60, 120)
    assert q.estimate(queue, "t", 0) is None
    queue, _ = q.start(queue, "r1", 100)
    assert (q.estimate(queue, "a", 120), q.estimate(queue, "b", 120)) == (40, 100)
    # The AI takes longer than before: no negative time.
    assert (q.estimate(queue, "a", 900), q.estimate(queue, "b", 900)) == (0, 60)
    ready = q.answer(queue, "r1", {"title": "x"}, 130)
    assert q.estimate(ready, "a", 130) is None


def test_an_estimate_of_a_row_that_is_read_looks_at_its_own_request_only() -> None:
    queue = filled(row("a"), row("b"), row("c"))
    queue, _ = q.start(queue, "r1", 0, limit=2)
    queue, _ = q.start(queue, "r2", 0, limit=2)
    queue = q.Queue(rows=queue.rows, times={"ai_task.big|pictures": (60.0,) * 3})
    assert [q.estimate(queue, i, 20) for i in "abc"] == [40, 40, 140]


def test_an_estimate_skips_the_rows_that_are_ready() -> None:
    queue = filled(row("p", reader=ON_PHONE, readings=(phone(),)), row("a"))
    queue = q.Queue(rows=queue.rows, times={"ai_task.big|pictures": (60.0,) * 3})
    assert q.estimate(queue, "a", 0) == 60


def test_the_error_has_its_key() -> None:
    with pytest.raises(q.QueueError) as err:
        q.find(q.Queue(), "a")
    assert err.value.key == "scan_gone"


def test_an_open_request_is_in_the_store() -> None:
    queue = q.Queue(rows=sent(row()).rows, times={"x": (1.0, 2.0)})
    assert load(dump(queue)) == queue


def test_only_the_last_9_times_count() -> None:
    queue = q.Queue()
    for i in range(12):
        queue = q.add(queue, row(f"r{i}"))
        queue, _ = q.start(queue, f"q{i}", 0)
        queue = q.answer(queue, f"q{i}", {"title": "x"}, i)
    assert queue.times[q.time_key(PICTURES)] == tuple(range(3, 12))


def test_the_least_sure_is_first() -> None:
    def ready(row_id: str, **fields: Any) -> q.Row:
        reading = q.Reading(by=q.BY_PHONE, at=0, fields=fields)
        return row(row_id, reader=ON_PHONE, readings=(reading,))

    rows = filled(
        ready("a", certainty=0.9), ready("b", certainty=0.2), ready("c"), row("w")
    )
    assert [r.id for r in q.to_confirm(rows)] == ["c", "b", "a"]


def test_problems_finds_each_broken_rule() -> None:
    request = q.Request(id="r", started=0, reader=PICTURES)
    bad = [
        (row(),) * 2,
        (
            row("a", state=q.READING, request=request),
            row("b", state=q.READING, request=request),
        ),
        (row("a", item_id="i"), row("b", item_id="i")),
        (row(state="lost"),),
        (row(request=request),),
        (row(reader=ON_PHONE),),
        (row(photos=()),),
        (row(state=q.READING),),
        (row(state=q.READY),),
        (row(state=q.READY, readings=(phone(),), shown=1),),
        (row(state=q.FAILED, readings=(phone(),)),),
        (row(state=q.DONE, item_id="i"),),
        (row(state=q.DONE, request=request),),
    ]
    for rows in bad:
        assert len(q.problems(q.Queue(rows=rows))) == 1, rows


def test_store() -> None:
    assert load(None) == load({}) == q.Queue()
    data = dump(
        q.answer(
            sent(row(target={"shelf_id": "s"}), row("b")), "r1", {"title": "x"}, 20
        )
    )
    assert data["format"] == FORMAT
    assert load(data).rows[0].target == {"shelf_id": "s"}
    with pytest.raises(NewerFormat):
        load(data | {"format": FORMAT + 1})


def test_1_damaged_row_does_not_stop_the_others() -> None:
    queue = filled(row("a"), row("b", readings=(phone(),)), row("c"))
    data = dump(queue)
    a, b, c = data["rows"]
    extra = a | {"new": 1, "reader": a["reader"] | {"new": 1}}
    assert load(data | {"rows": [extra, b, c], "new": 1}) == queue
    assert load({"rows": data["rows"]}) == queue
    lost = {k: v for k, v in c.items() if k != "id"}
    done = c | {"state": "done", "id": "d"}
    wrong = [a | {"state": "zzz"}, b | {"shown": 7, "state": "ready"}, lost, done, 5]
    got = load(data | {"rows": wrong})
    assert [(r.id, r.state, r.note) for r in got.rows] == [
        ("a", q.FAILED, "scan_stopped"),
        ("b", q.READY, "scan_stopped"),
    ]
    assert got.rows[0].photos == queue.rows[0].photos
    assert q.problems(got) == []


def test_damaged_requests_and_times_do_not_stop_the_rows() -> None:
    queue = filled(row("a"))
    good = q.Request(id="r", started=1, reader=PICTURES)
    queue = replace(queue, open=(good,), times={"ai_task.a": (2.0, 3.0)})
    data = dump(queue)
    (stored,) = data["open"]
    wrong: list[Any] = [{"id": "x", "started": 1}, {"reader": {}}, 5, None]
    times = data["times"] | {"b": 5, "c": ["x"], "d": None}
    assert load(data | {"open": [*wrong, stored], "times": times}) == queue
    odd = data["rows"][0] | {"id": "z", "state": "ready", "shown": "x"}
    assert load(data | {"rows": [odd, *data["rows"]]}) == queue


def test_a_mapping_of_another_type_can_be_stored() -> None:
    target = MappingProxyType({"shelf_id": "s"})
    stored = dump(filled(row(target=target)))["rows"][0]
    assert stored["target"] == {"shelf_id": "s"}


def test_an_automatic_picture_waits_before_it_goes_to_the_ai() -> None:
    queue = filled(row("a", hold=5), row("b"))
    assert q.next_start(queue, 0) == 0
    queue, first = q.start(queue, "r1", 0)
    # The row behind it does not wait for it.
    assert first is not None
    assert first.id == "b"
    assert q.next_start(queue, 0) is None
    queue = q.answer(queue, "r1", {"title": "B"}, 1)
    assert q.start(queue, "r2", 1) == (queue, None)
    assert q.next_start(queue, 1) == 4
    _, second = q.start(queue, "r2", 5)
    assert second is not None
    assert second.id == "a"


def test_a_clock_that_jumped_back_does_not_hold_a_row() -> None:
    queue = filled(row(hold=1000))
    assert q.next_start(queue, 1000 - q.BACK_SECONDS) == q.BACK_SECONDS
    assert q.next_start(queue, 0) == 0
    assert q.next_start(q.Queue(), 0) is None


BACK = q.Photo(file="back.jpg", side="back")


def test_the_back_goes_with_a_row_that_waits() -> None:
    queue = add_photo(filled(row(hold=3)), "a", BACK, "text", TEXT, 1, "u")
    got = q.find(queue, "a")
    assert [p.side for p in got.photos] == ["cover", "back"]
    assert got.texts == {"cover": "HEAT", "back": "text"}
    assert (got.state, got.reader, got.changed) == (q.WAITING, TEXT, 1)
    again = q.Photo(file="new.jpg", side="back")
    queue = add_photo(queue, "a", again, "", TEXT, 2, "u")
    assert q.find(queue, "a").photos[1:] == (again,)
    assert q.find(queue, "a").texts["back"] == "text"


def test_the_back_sends_a_row_with_a_result_again() -> None:
    queue = q.answer(sent(row()), "r1", {"title": "Heat"}, 20)
    got = q.find(add_photo(queue, "a", BACK, "", PICTURES, 21, "u"), "a")
    assert (got.state, len(got.photos)) == (q.WAITING, 2)
    alone = q.find(add_photo(queue, "a", BACK, "", ON_PHONE, 21, "u"), "a")
    assert (alone.state, len(alone.photos)) == (q.READY, 2)


def test_the_back_stays_with_an_open_request_and_asks_nothing() -> None:
    queue = add_photo(sent(row()), "a", BACK, "", PICTURES, 21, "u")
    got = q.find(queue, "a")
    assert (got.state, got.photos[-1]) == (q.READING, BACK)
    queue = q.answer(queue, "r1", {"title": "Heat"}, 22)
    assert q.start(queue, "r2", 23)[1] is None
    # The user can ask the AI again, and that answer is for all the photos.
    assert q.find(queue, "a").note == "scan_new_photo"
    queue, _ = q.start(q.send_again(queue, "a", PICTURES, 24, "u"), "r2", 24)
    assert q.find(q.answer(queue, "r2", {"title": "Heat"}, 25), "a").note == ""


def test_an_ai_that_gets_text_misses_no_photo() -> None:
    queue, _ = q.start(filled(row(reader=TEXT)), "r1", 10)
    queue = add_photo(queue, "a", BACK, "", TEXT, 11, "u")
    queue = q.answer(queue, "r1", {"title": "Heat"}, 12)
    assert q.find(queue, "a").note == ""


def test_the_same_photo_counts_1_time() -> None:
    queue = q.answer(sent(row()), "r1", {"title": "Heat"}, 20)
    once = add_photo(queue, "a", BACK, "", PICTURES, 21, "u")
    queue, _ = q.start(once, "r2", 22)
    queue = q.answer(queue, "r2", {"title": "Heat"}, 23)
    assert add_photo(queue, "a", BACK, "", PICTURES, 24, "u") == queue


def test_the_back_of_a_row_that_is_done() -> None:
    queue = q.confirm(sent(row()), "a", "item", 20)
    with refused("scan_gone"):
        add_photo(queue, "a", BACK, "", PICTURES, 21, "u")


def test_a_row_waits_while_the_user_takes_the_back() -> None:
    queue = q.wait_for_back(filled(row(hold=5)), "a", True, 4)
    assert q.next_start(queue, 4) == q.BACK_SECONDS
    assert q.next_start(queue, 4 + q.BACK_SECONDS) == 0
    assert q.next_start(q.wait_for_back(queue, "a", False, 6), 6) == q.HOLD_SECONDS
    assert q.next_start(add_photo(queue, "a", BACK, "", PICTURES, 6, "u"), 6) == 0
    ready = q.answer(sent(row()), "r1", {"title": "Heat"}, 20)
    assert q.wait_for_back(ready, "a", True, 21) == ready


def test_a_typed_title() -> None:
    fields = {"title": "Haet", "titles": ["Pacino"], "year": 1995, "certainty": 0.4}
    queue = filled(row(), row("b"))
    # A row that waits has a result now, so it does not go to the AI.
    queue = q.type_title(queue, "a", "Heat", 5)
    got = q.find(queue, "a")
    assert (got.state, got.shown, got.changed) == (q.READY, 0, 5)
    assert got.reading == q.Reading(
        by="", at=5, fields={"title": "Heat", "certainty": 1, "typed": ["title"]}
    )
    queue, sent_row = q.start(queue, "r1", 6)
    assert sent_row is not None
    assert sent_row.id == "b"
    # An open request stays open, and the other fields of a reading stay.
    queue = q.type_title(queue, "b", "Heat", 7)
    assert q.find(queue, "b").request is not None
    queue = q.answer(queue, "r1", fields, 8)
    queue = q.show(queue, "b", 1, 9)
    queue = q.type_title(queue, "b", "Heat", 10)
    reading = q.find(queue, "b").reading
    assert reading is not None
    assert (reading.by, reading.name) == (q.BY_AI, "Big model")
    assert reading.fields == {
        "title": "Heat",
        "year": 1995,
        "certainty": 1,
        "typed": ["title"],
    }
    assert reading.at == 10
    assert q.find(queue, "b").shown == 2
    assert q.problems(queue) == []
    assert load(dump(queue)) == queue


def test_a_typed_title_stays_when_an_answer_comes() -> None:
    queue = q.type_title(sent(row()), "a", "Heat", 11)
    got = q.find(q.answer(queue, "r1", {"title": "Haet", "year": 1995}, 12), "a")
    assert got.readings[1].fields == {
        "title": "Heat",
        "certainty": 1,
        "typed": ["title"],
        "year": 1995,
    }


def test_a_later_answer_is_not_lost_after_a_typed_title() -> None:
    queue = sent(row(readings=(phone(),)))
    queue = q.show(q.type_title(queue, "a", "Haet", 11), "a", 0, 11)
    queue = q.answer(queue, "r1", {"title": "Heat", "year": 1995}, 12)
    got = q.find(q.type_title(queue, "a", "Heat!", 13), "a")
    assert [r.fields["title"] for r in got.readings] == [
        "Phone",
        "Heat!",
        "Haet",
        "Heat",
    ]
    assert got.shown == 1


def test_a_typed_title_takes_the_note_away() -> None:
    queue = q.fail(sent(row()), "r1", "scan_ai_failed", 11)
    got = q.find(q.type_title(queue, "a", "Heat", 12), "a")
    assert (got.state, got.note) == (q.READY, "")
    busy = q.confirm(sent(row()), "a", "item", 12)
    with refused("scan_gone"):
        q.type_title(busy, "a", "Heat", 13)


def test_a_photo_with_no_text_stays_if_the_ai_takes_only_text() -> None:
    start = row(reader=ON_PHONE, texts={}, readings=(phone(),))
    queue = add_photo(filled(start), "a", BACK, "", TEXT, 1, "u")
    got = q.find(queue, "a")
    assert (got.state, got.photos[-1]) == (q.READY, BACK)


def test_a_photo_uses_the_permission_of_the_user_who_took_it() -> None:
    ready = q.answer(sent(row()), "r1", {"title": "Heat"}, 20)
    for queue in (filled(row()), ready):
        queue = add_photo(queue, "a", BACK, "", PICTURES, 21, "other")
        got = q.find(queue, "a")
        assert (got.state, got.user_id) == (q.WAITING, "other")


def test_a_phone_reading_keeps_the_typed_title() -> None:
    """The user types the title, and then takes the back, which the phone reads."""
    queue = q.type_title(sent(row()), "a", "Typed", 20)
    queue = q.read_on_phone(
        queue, "a", {}, {"title": "Ocr", "titles": ["X"], "year": 1}, 21
    )
    typed = {"title": "Typed", "certainty": 1.0, "typed": ["title"]}
    found = q.find(queue, "a").reading
    assert found is not None
    assert (found.by, found.fields) == (q.BY_PHONE, typed | {"year": 1})
    queue = q.answer(queue, "r1", {"title": "Ai", "year": 2}, 22)
    assert q.find(queue, "a").readings[-1].fields == typed | {"year": 2}


def scanned(
    queue: q.Queue | None = None, text: str = "", title: str = "", **more: Any
) -> q.Row:
    """The row of a new scan, which the phone could not read if ``fields`` is None."""
    fields, auto = more.pop("fields", None), more.pop("auto", False)
    queue = q.scan(
        queue or q.Queue(),
        row(**{"texts": {}, **more}),
        text=text,
        fields=fields,
        title=title,
        auto=auto,
        now=50,
    )
    assert q.problems(queue) == []
    return q.find(queue, "a")


def test_a_new_scan_goes_to_the_reader_that_can_read_it() -> None:
    got = scanned(text="HEAT", fields={"title": "Heat"}, reader=TEXT, auto=True)
    assert (got.state, got.reader, got.texts) == (q.WAITING, TEXT, {"cover": "HEAT"})
    assert (got.hold, got.readings[0].by) == (50 + q.HOLD_SECONDS, q.BY_PHONE)
    assert scanned(reader=PICTURES).state == q.WAITING
    assert scanned(reader=PICTURES).hold == 0
    # There is no text for this AI.
    got = scanned(reader=TEXT, auto=True)
    assert (got.state, got.note, got.hold) == (q.FAILED, "scan_no_title", 0)
    assert got.reader == ON_PHONE
    got = scanned(reader=ON_PHONE, text="HEAT", fields={"title": "Heat"})
    assert (got.state, got.note, got.shown) == (q.READY, "", 0)


def test_a_new_scan_with_a_typed_title() -> None:
    got = scanned(title="Heat", photos=(), reader=ON_PHONE)
    assert got.reading is not None
    assert (got.state, got.reading.fields["title"]) == (q.READY, "Heat")
    assert got.texts == {}


def test_the_same_scan_again_changes_nothing() -> None:
    queue = q.add(q.Queue(), row())
    assert scanned(queue, title="Other") == q.find(queue, "a")

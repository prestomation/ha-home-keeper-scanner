"""What the screen gets."""

from __future__ import annotations

from dataclasses import replace

import pytest

from scanner_kit import queue as q
from scanner_kit import view
from scanner_kit.extract import Form, Kind
from scanner_kit.readers import Choice, Reader

AI = Reader("ai_task.big", "Big model", True)
FORM = Form(
    kinds=(Kind("movie", "a film", "who"), Kind("book", "a book", "who", "library")),
    formats=(),
)


def row(row_id: str, **more: object) -> q.Row:
    base = {
        "id": row_id,
        "user_id": "secret-user",
        "created": 0,
        "changed": 0,
        "photos": (q.Photo(file=f"{row_id}.jpg", side="cover"),),
        "texts": {"cover": "secret text"},
        "reader": AI,
    }
    return q.Row(**(base | more))  # type: ignore[arg-type]


def test_the_rows() -> None:
    queue = q.Queue()
    for item in (row("a"), row("b"), row("c", hold=14), row("d")):
        queue = q.add(queue, item)
    queue, _ = q.start(queue, "r1", 1)
    book = {"title": "Salt", "kind": "book", "certainty": 0.9}
    queue = q.answer(queue, "r1", book, 2)
    queue, _ = q.start(queue, "r2", 3)
    got = view.rows(queue, FORM, 10)
    a, b, c, _d = got
    assert a == {
        "id": "a",
        "state": "ready",
        "note": "",
        "photos": [{"file": "a.jpg", "side": "cover"}],
        "fields": book,
        "certainty": 0.9,
        "by": "ai",
        "reader_name": "Big model",
        "other_home": "library",
        "item_id": None,
        "request_id": None,
        "passed": None,
        "left": None,
        "hold": 0.0,
        "later": 0,
        "choices": [{"id": "0:0", "title": "Salt", "sub": ""}],
    }
    assert (b["state"], b["request_id"], b["passed"]) == ("reading", "r2", 7)
    assert (b["fields"], b["certainty"], b["by"]) == ({}, 0, "")
    assert (c["state"], c["hold"], c["reader_name"]) == ("waiting", 4, "Big model")
    assert "secret" not in str(got)


def test_a_late_result_and_a_row_that_is_done() -> None:
    queue, _ = q.start(q.add(q.Queue(), row("a")), "r1", 1)
    queue = q.read_on_phone(queue, "a", {}, {"title": "Phone"}, 2)
    queue = q.answer(queue, "r1", {"title": "AI"}, 3)
    [got] = view.rows(queue, FORM, 4)
    assert (got["fields"]["title"], got["by"], got["later"]) == ("Phone", "phone", 1)
    queue, _ = q.start(q.add(q.Queue(), row("a")), "r1", 1)
    assert view.rows(q.confirm(queue, "a", "item", 2), FORM, 3) == []


def test_the_reader() -> None:
    assert view.reader(Choice(AI)) == {
        "ai": True,
        "id": "ai_task.big",
        "name": "Big model",
        "pictures": True,
        "problem": "",
        "why": "",
    }
    assert view.reader(Choice(Reader(), "ai_gone", "ai_gone"))["why"] == "ai_gone"


def test_the_choices_of_a_phone_reading() -> None:
    def phone(**fields: object) -> q.Reading:
        return q.Reading(by=q.BY_PHONE, at=1, fields=fields)

    def one(item: q.Row) -> dict[str, object]:
        queue = q.add(q.Queue(), item)
        return view.rows(queue, FORM, 1)[0]

    off = Reader()
    both = (phone(title="Salt", titles=["Angelina", "Pepper"], typed=[]),)
    item = row("a", reader=off, readings=both)
    got = one(item)
    assert got["fields"] == {"title": "Salt"}
    assert got["choices"] == [
        {"id": "0:0", "title": "Salt", "sub": ""},
        {"id": "0:1", "title": "Angelina", "sub": ""},
        {"id": "0:2", "title": "Pepper", "sub": ""},
    ]
    shown = q.find(q.add(q.Queue(), item), "a")
    assert view.chosen(shown, "0:2") == "Pepper"
    assert view.chosen(shown, None) is None
    # A choice of an old screen, after another reading came.
    newer = replace(shown, readings=(*both, phone(title="Haet")), shown=1)
    for item, choice in ((shown, "0:3"), (shown, ""), (newer, "0:0")):
        with pytest.raises(q.QueueError) as err:
            view.chosen(item, choice)
        assert err.value.key == "scan_changed"
    assert view.chosen(newer, "1:0") == "Haet"
    # A row with 1 title still has its id. An item of the library has no choices.
    (only,) = one(row("b", reader=off, readings=(phone(title="Salt", titles=[]),)))[
        "choices"
    ]
    assert only == {"id": "0:0", "title": "Salt", "sub": ""}
    assert one(row("c", reader=off, readings=both, item_id="i"))["choices"] == []
    assert one(row("d", reader=off))["choices"] == []


def test_a_typed_title_says_nothing_about_the_kind() -> None:
    fields = {"title": "Salt", "kind": "book", "certainty": 0.9}
    for more, home in (({}, "library"), ({"typed": ["title"]}, "")):
        reading = q.Reading(by=q.BY_AI, at=1, fields=fields | more)
        queue = q.add(q.Queue(), row("a", reader=Reader(), readings=(reading,)))
        assert view.rows(queue, FORM, 1)[0]["other_home"] == home

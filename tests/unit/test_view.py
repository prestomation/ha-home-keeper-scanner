"""What the screen gets."""

from __future__ import annotations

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
        "name": "Big model",
        "pictures": True,
        "problem": "",
        "why": "",
    }
    assert view.reader(Choice(Reader(), "ai_gone", "ai_gone"))["why"] == "ai_gone"

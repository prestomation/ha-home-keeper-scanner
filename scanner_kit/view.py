"""What the scan screen of the browser gets. Pure functions.

The screen gets only what it shows: no user ids, no text that the phone read, and no
state of a request. ``web/src/screen/types.ts`` has the same names.
"""

from __future__ import annotations

from typing import Any

from . import queue as q
from .extract import Form, other_home
from .readers import Choice, Reader


def reader(choice: Choice) -> dict[str, Any]:
    """The reader of the next picture, for the label and the settings."""
    return {
        "ai": choice.reader.is_ai,
        "name": choice.reader.name,
        "pictures": choice.reader.pictures,
        "problem": choice.problem,
        "why": choice.why,
    }


def rows(queue: q.Queue, form: Form, now: float) -> list[dict[str, Any]]:
    """The rows for the screen, the oldest first. A row that is done is not there."""
    return [_row(queue, form, r, now) for r in queue.rows if r.state != q.DONE]


def _row(queue: q.Queue, form: Form, row: q.Row, now: float) -> dict[str, Any]:
    reading = row.reading
    fields = dict(reading.fields) if reading else {}
    for name in ("titles", "typed"):
        fields.pop(name, None)
    return {
        "id": row.id,
        "state": row.state,
        "note": row.note,
        "photos": [{"file": p.file, "side": p.side} for p in row.photos],
        "fields": fields,
        "certainty": q.certainty(row),
        "by": reading.by if reading else "",
        "reader_name": reading.name if reading else _name(row),
        "other_home": other_home(form, fields),
        "item_id": row.item_id,
        "request_id": row.request.id if row.request else None,
        "passed": max(0.0, now - row.request.started) if row.request else None,
        "left": q.estimate(queue, row.id, now),
        "hold": q.held(row, now) if row.state == q.WAITING else 0.0,
        "later": len(row.readings) - 1 - row.shown if row.state == q.READY else 0,
        "choices": [
            {"id": str(i), "title": title, "sub": ""}
            for i, title in enumerate(_titles(row))
        ],
    }


def _titles(row: q.Row) -> list[str]:
    """The title and the other ones that the phone found, if there are others."""
    fields = row.reading.fields if row.reading and row.item_id is None else {}
    others = fields.get("titles") or []
    return [str(fields["title"]), *map(str, others)] if others else []


def chosen(row: q.Row, choice: str | None) -> str | None:
    """The title of a choice that the screen showed, or None for the first one."""
    names = {str(i): title for i, title in enumerate(_titles(row))}
    return names.get(choice) if choice else None


def _name(row: q.Row) -> str:
    used: Reader = row.request.reader if row.request else row.reader
    return used.name

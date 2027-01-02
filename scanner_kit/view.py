"""What the scan screen of the browser gets. Pure functions.

The screen gets only what it shows: no user ids, no text that the phone read, and no
state of a request. ``web/src/screen/types.ts`` has the same names.
"""

from __future__ import annotations

import hashlib
import json
from typing import Any

from . import queue as q
from .extract import Form, other_home
from .readers import Choice, Reader


def reader(choice: Choice) -> dict[str, Any]:
    """The reader of the next picture, for the label and the settings."""
    return {
        "ai": choice.reader.is_ai,
        "id": choice.reader.entity_id,
        "name": choice.reader.name,
        "pictures": choice.reader.pictures,
        "problem": choice.problem,
        "why": choice.why,
    }


def rows(queue: q.Queue, form: Form, now: float) -> list[dict[str, Any]]:
    """The rows for the screen, the oldest first. A row that is done is not there."""
    left = q.estimates(queue, now)
    return [row(form, r, now, left[r.id]) for r in queue.rows if r.state != q.DONE]


def row(form: Form, row: q.Row, now: float, left: float | None) -> dict[str, Any]:
    """1 row for the screen. ``left`` is the result of ``queue.estimate``."""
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
        # A typed title says nothing about the kind that the reader gave.
        "other_home": "" if _typed(row) else other_home(form, fields),
        "item_id": row.item_id,
        "request_id": row.request.id if row.request else None,
        "passed": max(0.0, now - row.request.started) if row.request else None,
        "left": left,
        "hold": q.held(row, now) if row.state == q.WAITING else 0.0,
        "later": len(row.readings) - 1 - row.shown if row.state == q.READY else 0,
        "choices": [
            {"id": key, "title": title, "sub": ""}
            for key, title in _titles(row).items()
        ],
    }


def _typed(row: q.Row) -> bool:
    return bool(row.reading and row.reading.fields.get("typed"))


def _titles(row: q.Row) -> dict[str, str]:
    """The title of a new item and the other ones that the phone found.

    The id of a title has a mark of the whole reading, so a tap on an old screen cannot
    take a title of another reading. The place of a reading can change.
    """
    if row.reading is None or row.item_id is not None:
        return {}
    fields = row.reading.fields
    titles = [fields["title"], *(fields.get("titles") or [])]
    text = json.dumps(dict(fields), sort_keys=True)
    mark = hashlib.sha256(text.encode()).hexdigest()[:12]
    return {f"{mark}:{i}": str(title) for i, title in enumerate(titles)}


def chosen(row: q.Row, choice: str | None) -> str | None:
    """The title of a choice that the screen showed, or None with no choice.

    Raise ``QueueError`` if the row shows another reading now.
    """
    if choice is None:
        return None
    if (title := _titles(row).get(choice)) is None:
        raise q.QueueError("scan_changed")
    return title


def _name(row: q.Row) -> str:
    used: Reader = row.request.reader if row.request else row.reader
    return used.name

"""The queue as JSON, for the storage of the companion. Pure functions."""

from __future__ import annotations

from collections.abc import Mapping
from dataclasses import asdict, fields, replace
from typing import Any

from .queue import (
    DONE,
    Photo,
    Queue,
    Reading,
    Request,
    Row,
    problems,
    stopped,
)
from .readers import Reader

#: The version of the stored form. A change of a field needs a new version.
FORMAT = 1


class NewerFormat(ValueError):
    """A newer version of the scanner wrote this queue."""


def dump(queue: Queue) -> dict[str, Any]:
    """The queue as plain data."""
    rows = [
        asdict(
            replace(
                row,
                texts=dict(row.texts),
                target=dict(row.target),
                readings=tuple(replace(r, fields=dict(r.fields)) for r in row.readings),
            )
        )
        for row in queue.rows
    ]
    return {
        "format": FORMAT,
        "rows": [
            row | {"photos": [*row["photos"]], "readings": [*row["readings"]]}
            for row in rows
        ],
        "times": {key: list(value) for key, value in queue.times.items()},
        "open": [asdict(r) for r in queue.open],
    }


def load(data: Mapping[str, Any] | None) -> Queue:
    """The queue from plain data. No data is an empty queue.

    1 damaged row must not stop the others. A row that breaks a rule of the queue is
    stopped, so the user can send it again. A row that has no meaning is left out.
    """
    if not data:
        return Queue()
    if data.get("format", FORMAT) > FORMAT:
        raise NewerFormat(data["format"])
    found = [_row(row) for row in data.get("rows", ())]
    return Queue(
        rows=tuple(row for row in found if row),
        times={key: tuple(value) for key, value in data.get("times", {}).items()},
        open=tuple(_request(r) for r in data.get("open", ())),
    )


def _make[T](cls: type[T], data: Mapping[str, Any], **parts: Any) -> T:
    """The object, with no keys that this version does not know."""
    names = {f.name for f in fields(cls)}  # type: ignore[arg-type]
    return cls(**{**{k: v for k, v in data.items() if k in names}, **parts})


def _request(data: Mapping[str, Any]) -> Request:
    return _make(Request, data, reader=_make(Reader, data["reader"]))


def _row(data: Mapping[str, Any]) -> Row | None:
    try:
        row = _make(
            Row,
            data,
            photos=tuple(_make(Photo, p) for p in data.get("photos", ())),
            readings=tuple(_make(Reading, r) for r in data.get("readings", ())),
            reader=_make(Reader, data.get("reader", {})),
            request=_request(data["request"]) if data.get("request") else None,
        )
    except (TypeError, KeyError, AttributeError):
        return None
    if not problems(Queue(rows=(row,))):
        return row
    return None if row.state == DONE else stopped(row)

"""The queue as JSON, for the storage of the companion. Pure functions."""

from __future__ import annotations

from collections.abc import Callable, Iterable, Mapping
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

#: The version of the stored form. A change of a field needs a new version. A new field
#: with a default does not, because an older version ignores it.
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
        "ended": [*queue.ended],
    }


def load(data: Mapping[str, Any] | None) -> Queue:
    """The queue from plain data. No data is an empty queue.

    1 damaged entry must not stop the others. A row that breaks a rule of the queue is
    stopped, so the user can send it again. An entry that has no meaning is left out.
    """
    if not data:
        return Queue()
    if data.get("format", FORMAT) > FORMAT:
        raise NewerFormat(data["format"])
    found = _each(_row, data.get("rows", ()))
    return Queue(
        rows=tuple(row for row in found if row),
        times=dict(_each(_times, data.get("times", {}).items())),
        open=tuple(_each(_request, data.get("open", ()))),
        ended=tuple(str(row_id) for row_id in data.get("ended") or ()),
    )


def _each[A, T](make: Callable[[A], T], entries: Iterable[A]) -> list[T]:
    """Make each entry, and leave out an entry that is damaged."""
    out = []
    for entry in entries:
        try:
            out.append(make(entry))
        except (TypeError, KeyError, ValueError, AttributeError):
            continue
    return out


def _times(entry: tuple[str, Any]) -> tuple[str, tuple[float, ...]]:
    key, value = entry
    return key, tuple(float(seconds) for seconds in value)


def _make[T](cls: type[T], data: Mapping[str, Any], **parts: Any) -> T:
    """The object, with no keys that this version does not know."""
    names = {f.name for f in fields(cls)}  # type: ignore[arg-type]
    return cls(**{**{k: v for k, v in data.items() if k in names}, **parts})


def _request(data: Mapping[str, Any]) -> Request:
    return _make(Request, data, reader=_make(Reader, data["reader"]))


def _row(data: Mapping[str, Any]) -> Row | None:
    row = _make(
        Row,
        data,
        photos=tuple(_make(Photo, p) for p in data.get("photos", ())),
        readings=tuple(_make(Reading, r) for r in data.get("readings", ())),
        reader=_make(Reader, data.get("reader", {})),
        request=_request(data["request"]) if data.get("request") else None,
    )
    if not problems(Queue(rows=(row,))):
        return row
    return None if row.state == DONE else stopped(row)

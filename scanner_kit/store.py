"""The queue as JSON, for the storage of the companion. Pure functions."""

from __future__ import annotations

from collections.abc import Mapping
from dataclasses import asdict
from typing import Any

from .queue import Photo, Queue, Reading, Request, Row
from .readers import Reader

#: The version of the stored form. A change of a field needs a new version.
FORMAT = 1


class NewerFormat(ValueError):
    """A newer version of the scanner wrote this queue."""


def dump(queue: Queue) -> dict[str, Any]:
    """The queue as plain data."""
    rows = [
        asdict(row)
        | {"texts": dict(row.texts), "target": dict(row.target)}
        | {"photos": [asdict(p) for p in row.photos]}
        | {"readings": [asdict(r) for r in row.readings]}
        for row in queue.rows
    ]
    times = {key: list(value) for key, value in queue.times.items()}
    return {"format": FORMAT, "rows": rows, "times": times}


def load(data: Mapping[str, Any] | None) -> Queue:
    """The queue from plain data. No data is an empty queue."""
    if not data:
        return Queue()
    if data["format"] > FORMAT:
        raise NewerFormat(data["format"])
    return Queue(
        rows=tuple(_row(row) for row in data["rows"]),
        times={key: tuple(value) for key, value in data["times"].items()},
    )


def _row(data: Mapping[str, Any]) -> Row:
    request = data["request"]
    parts = {
        "photos": tuple(Photo(**p) for p in data["photos"]),
        "readings": tuple(Reading(**r) for r in data["readings"]),
        "reader": Reader(**data["reader"]),
        "request": request
        and Request(**{**request, "reader": Reader(**request["reader"])}),
    }
    return Row(**{**data, **parts})

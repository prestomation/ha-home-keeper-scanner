"""The queue of scans that an AI reads in the background. A pure state machine.

A slow AI is not a failure, so nothing here has a time limit for an answer. The user
goes on to the next item, and confirms the results when they are there.

The rules:

* No result is lost. An answer that comes late is a new reading of its row. If the
  item is already in the library, the answer is a proposal for that item.
* A request is sent 1 time. Only a tap of the user sends a row again, and never while
  its request is still open.
* An item is added 1 time. A row with an ``item_id`` can only change that item.

Each function takes a :class:`Queue` and returns a new one. The caller gives the time
in seconds and the ids. ``problems`` lists the rules for the tests.
"""

from __future__ import annotations

from collections.abc import Iterable, Mapping
from dataclasses import dataclass, field, replace
from statistics import median
from typing import Any

from .readers import ON_PHONE, Reader

WAITING = "waiting"
READING = "reading"
READY = "ready"
FAILED = "failed"
#: The item is in the library and a request is still open. The screen does not show it.
DONE = "done"
STATES = (WAITING, READING, READY, FAILED, DONE)

BY_AI = "ai"
BY_PHONE = "phone"
#: An unconfirmed row goes away after this number of days with no change.
KEEP_DAYS = 30
#: After an automatic picture, the user has this many seconds to remove it.
HOLD_SECONDS = 5
#: While the user takes a photo of the back, the row waits this many seconds at most.
BACK_SECONDS = 60
_TIMES = 9
#: The queue remembers this number of rows that are gone.
MAX_ENDED = 200


class QueueError(ValueError):
    """The change is not possible. ``key`` is the translation key of the message."""

    def __init__(self, key: str) -> None:
        super().__init__(key)
        self.key = key


@dataclass(frozen=True, slots=True, kw_only=True)
class Photo:
    """A stored photo of 1 side of the item."""

    file: str
    side: str


@dataclass(frozen=True, slots=True, kw_only=True)
class Reading:
    """What 1 reader found. The fields are from ``extract.clean``."""

    by: str
    at: float
    fields: Mapping[str, Any]
    entity_id: str = ""
    name: str = ""


@dataclass(frozen=True, slots=True, kw_only=True)
class Request:
    """A request that the AI has and did not answer yet."""

    id: str
    started: float
    reader: Reader
    missed: bool = False
    """The user added a photo after the request went out."""


@dataclass(frozen=True, slots=True, kw_only=True)
class Row:
    """1 item of a scan, or 1 item of the library that is read again."""

    id: str
    user_id: str
    created: float
    changed: float
    state: str = WAITING
    target: Mapping[str, Any] = field(default_factory=dict)
    """Where the item goes, such as the shelf. Only the companion reads it."""
    photos: tuple[Photo, ...] = ()
    texts: Mapping[str, str] = field(default_factory=dict)
    """The text that the phone read, by side."""
    reader: Reader = ON_PHONE
    """The reader for the next request."""
    request: Request | None = None
    readings: tuple[Reading, ...] = ()
    shown: int = -1
    """The reading that the user sees."""
    note: str = ""
    """Why an AI result is not there, as a translation key."""
    item_id: str | None = None
    hold: float = 0.0
    """The row does not go to the AI before this time. 0 is at once."""

    @property
    def reading(self) -> Reading | None:
        """The reading that the user sees."""
        return self.readings[self.shown] if self.shown >= 0 else None


@dataclass(frozen=True, slots=True, kw_only=True)
class Queue:
    """All rows, the oldest first, and how long each AI took."""

    rows: tuple[Row, ...] = ()
    times: Mapping[str, tuple[float, ...]] = field(default_factory=dict)
    open: tuple[Request, ...] = ()
    """Requests that the AI still works on, for rows that are gone."""
    ended: tuple[str, ...] = ()
    """The newest rows that are gone. A late copy of a scan must not make 1 again."""


def find(queue: Queue, row_id: str) -> Row:
    """The row. Raise :class:`QueueError` if it is gone."""
    for row in queue.rows:
        if row.id == row_id:
            return row
    raise QueueError("scan_gone")


def _put(queue: Queue, row: Row) -> Queue:
    rows = tuple(row if r.id == row.id else r for r in queue.rows)
    return replace(queue, rows=rows)


def _drop(queue: Queue, ids: Iterable[str]) -> Queue:
    """Take rows out. The AI still works on an open request, so it still counts."""
    gone = set(ids)
    left = tuple(r for r in queue.rows if r.id not in gone)
    still = tuple(r.request for r in queue.rows if r.id in gone and r.request)
    ended = (*queue.ended, *(r.id for r in queue.rows if r.id in gone))[-MAX_ENDED:]
    return replace(queue, rows=left, open=(*queue.open, *still), ended=ended)


def used_files(queue: Queue) -> set[str]:
    """The photos that a row names. The items of the library have their own."""
    return {photo.file for row in queue.rows for photo in row.photos}


def _unused(queue: Queue, row: Row, files: Iterable[str]) -> tuple[str, ...]:
    """The files to delete, after ``row`` lost them. Another row can have them too.

    The photos of an item in the library belong to that item, so they stay.
    """
    if row.item_id is not None:
        return ()
    used = used_files(queue)
    return tuple(file for file in files if file not in used)


def _requests(queue: Queue) -> tuple[Request, ...]:
    """All requests that the AI works on."""
    return (*queue.open, *(r.request for r in queue.rows if r.request))


def _can_send(row: Row, reader: Reader) -> bool:
    return bool(row.photos) if reader.pictures else any(row.texts.values())


def _settle(row: Row, note: str) -> Row:
    """The row with no new AI answer. It fails only if it has no reading at all.

    The reading that the user saw before stays. Else the phone goes before an AI.
    """
    if not row.readings:
        # The screen must always say why there is no result.
        return replace(row, state=FAILED, shown=-1, note=note or "scan_no_title")
    own = [i for i, r in enumerate(row.readings) if r.by == BY_PHONE]
    last = own[-1] if own else len(row.readings) - 1
    shown = row.shown if row.shown >= 0 else last
    return replace(row, state=READY, shown=shown, note=note)


def stopped(row: Row) -> Row:
    """A stored row that breaks a rule, as a row that the user can use again."""
    return _settle(replace(row, request=None, shown=-1), "scan_stopped")


# ── What the user does ──────────────────────────────────────────────────────


def add(queue: Queue, row: Row) -> Queue:
    """Add a new row. With an AI reader it waits. Else the phone reads it."""
    if any(
        r.id == row.id or (row.item_id is not None and r.item_id == row.item_id)
        for r in queue.rows
    ):
        raise QueueError("scan_exists")
    clean = replace(row, request=None, note="", state=WAITING)
    if not row.reader.is_ai:
        clean = _settle(clean, "")
    elif not _can_send(row, row.reader):
        raise QueueError("scan_nothing_to_send")
    return replace(queue, rows=(*queue.rows, clean))


def knows(queue: Queue, row_id: str) -> bool:
    """True if the row is there, or if the user confirmed or deleted it."""
    return row_id in queue.ended or any(row.id == row_id for row in queue.rows)


def scan(
    queue: Queue,
    row: Row,
    *,
    text: str,
    fields: Mapping[str, Any] | None,
    title: str,
    auto: bool,
    now: float,
) -> Queue:
    """A new scan: 1 photo, or only a title that the user typed.

    ``row`` has the id, the photo, the target and the reader. ``text`` is the text that
    the phone read, and ``fields`` is its reading, from ``extract.from_phone``. The
    browser can send the same scan again, so the same id changes nothing. That is also
    true after the user removed or confirmed it.
    """
    if knows(queue, row.id):
        return queue
    if text and row.photos:
        row = replace(row, texts={row.photos[0].side: text})
    if not row.reader.is_ai or not _can_send(row, row.reader):
        # Also an AI that takes only text, if there is none.
        row = replace(row, reader=ON_PHONE)
    if fields:
        row = replace(row, readings=(Reading(by=BY_PHONE, at=now, fields=fields),))
    if auto and row.reader.is_ai:
        row = replace(row, hold=now + HOLD_SECONDS)
    queue = add(queue, row)
    if title:
        return type_title(queue, row.id, title, now)
    if not row.reader.is_ai and not fields:
        # This gives the scan the note that no title was found.
        return read_on_phone(queue, row.id, {}, None, now)
    return queue


def add_photo(
    queue: Queue,
    row_id: str,
    photo: Photo,
    text: str,
    reader: Reader,
    now: float,
    user_id: str,
) -> tuple[Queue, tuple[str, ...]]:
    """The user took 1 more photo of the item, such as the back.

    It replaces a photo of the same side. Return the files to delete too.

    A row that waits goes to ``reader`` now with all its photos, and to no AI if that is
    the phone. A row that has a result goes to the AI again, because the user asked for
    it with this photo. An AI that takes only text gets nothing if the phone found no
    text, and the photo stays.

    A row with an open request keeps the photo and does not ask again, but its answer
    then gets the note ``scan_new_photo``. The same photo counts 1 time.
    """
    row = find(queue, row_id)
    if row.state == DONE:
        raise QueueError("scan_gone")
    if photo in row.photos:
        return queue, ()
    old = [p.file for p in row.photos if p.side == photo.side]
    photos = (*(p for p in row.photos if p.side != photo.side), photo)
    texts = {**row.texts, photo.side: text} if text else row.texts
    request = row.request
    if request is not None and request.reader.pictures:
        request = replace(request, missed=True)
    row = replace(
        row,
        photos=photos,
        texts=texts,
        changed=now,
        hold=0,
        request=request,
        user_id=user_id,
    )
    send = reader.is_ai and _can_send(row, reader)
    if row.state == WAITING:
        row = replace(row, reader=reader) if send else _settle(row, "")
    queue = _put(queue, row)
    if row.state != WAITING and row.request is None and send:
        queue = send_again(queue, row_id, reader, now, user_id)
    return queue, _unused(queue, row, old)


def wait_for_back(queue: Queue, row_id: str, on: bool, now: float) -> Queue:
    """The user starts or stops to take the back. A row that waits is held for it.

    After a stop, the user again has the time to remove an automatic picture.
    """
    row = find(queue, row_id)
    if row.state != WAITING:
        return queue
    hold = now + (BACK_SECONDS if on else HOLD_SECONDS)
    return _put(queue, replace(row, hold=hold, changed=now))


def read_again(queue: Queue, row: Row) -> tuple[Queue, str]:
    """Read an item of the library again. Return the queue and the id of the row.

    An item has 1 row at most. A second call thus never makes a second request while
    the first is open. If the row still waits, the new photos and the new reader count.
    """
    if row.item_id is None:
        raise QueueError("scan_gone")
    for old in queue.rows:
        if old.item_id != row.item_id:
            continue
        if old.state == READING:
            return queue, old.id
        fresh = replace(
            old,
            photos=row.photos,
            texts=row.texts or old.texts,
            changed=row.changed,
        )
        if old.state == DONE:
            # The request is still open, so its answer is the new reading.
            return _put(queue, replace(fresh, state=READING)), old.id
        if old.state == WAITING:
            fresh = _settle(fresh, "")
        queue = _put(queue, fresh)
        if not row.reader.is_ai:
            return queue, old.id
        again = send_again(queue, old.id, row.reader, row.changed, row.user_id)
        return again, old.id
    return add(queue, row), row.id


def send_again(
    queue: Queue, row_id: str, reader: Reader, now: float, user_id: str
) -> Queue:
    """The user tapped "Try again" or "Read with AI".

    ``user_id`` is the user who tapped, because that user must be allowed to use the AI.
    """
    row = find(queue, row_id)
    if row.state not in (READY, FAILED):
        raise QueueError("scan_busy")
    if row.request is not None:
        return _put(queue, replace(row, state=READING, changed=now, note=""))
    if not reader.is_ai or not _can_send(row, reader):
        raise QueueError("scan_nothing_to_send")
    return _put(
        queue,
        replace(
            row, state=WAITING, reader=reader, changed=now, note="", user_id=user_id
        ),
    )


def read_on_phone(
    queue: Queue,
    row_id: str,
    texts: Mapping[str, str],
    fields: Mapping[str, Any] | None,
    now: float,
) -> Queue:
    """The phone read the row. ``fields`` is None if it found no title.

    With a title, the user has a result, so a row that waits does not go to the AI. With
    no title, the row goes on as before. A request that is open stays open in both
    cases, and its answer is kept.
    """
    row = find(queue, row_id)
    if row.state == DONE:
        raise QueueError("scan_gone")
    found = {side: text for side, text in texts.items() if text}
    row = replace(row, texts={**row.texts, **found}, changed=now)
    if fields is None:
        if row.state == FAILED and not row.note:
            row = replace(row, note="scan_no_title")
        return _put(queue, row)
    reading = Reading(by=BY_PHONE, at=now, fields=_with_typed(row, fields))
    readings = (*row.readings, reading)
    # An error of the AI stays on the screen, but there is a title now.
    keep = row.state == FAILED and row.note != "scan_no_title"
    note = row.note if keep else ""
    return _put(
        queue,
        replace(
            row, readings=readings, shown=len(readings) - 1, state=READY, note=note
        ),
    )


def _with_typed(row: Row, fields: Mapping[str, Any]) -> dict[str, Any]:
    """The fields of a new reading, with the title that the user typed before it."""
    mine = row.reading.fields if row.reading else {}
    if not mine.get("typed"):
        return dict(fields)
    others = {k: v for k, v in fields.items() if k != "titles"}
    return others | {k: mine[k] for k in ("title", "certainty", "typed")}


def type_title(queue: Queue, row_id: str, title: str, now: float) -> Queue:
    """The user typed the title, so the row has a result and it is sure.

    The other fields of the reading that the user saw stay. A row that waits does not go
    to the AI. The answer of an open request is kept, and a later reading still counts
    as not seen. The field ``typed`` is for the companion, which can mark the title in
    the item. ``extract.typed_title`` checks the title first.
    """
    row = find(queue, row_id)
    if row.state == DONE:
        raise QueueError("scan_gone")
    before = row.reading or Reading(by="", at=now, fields={})
    fields = {k: v for k, v in before.fields.items() if k != "titles"}
    fields |= {"title": title, "certainty": 1.0, "typed": ["title"]}
    reading = replace(before, at=now, fields=fields)
    at = row.shown + 1 if row.reading else len(row.readings)
    readings = (*row.readings[:at], reading, *row.readings[at:])
    row = replace(row, readings=readings, shown=at, changed=now)
    return _put(queue, replace(row, state=READY, note=""))


def show(queue: Queue, row_id: str, index: int, now: float) -> Queue:
    """The user looks at another reading of the row."""
    row = find(queue, row_id)
    if row.state != READY or not 0 <= index < len(row.readings):
        raise QueueError("scan_gone")
    return _put(queue, replace(row, shown=index, changed=now))


def confirm(queue: Queue, row_id: str, item_id: str, now: float) -> Queue:
    """The item is in the library. Save this with the item, in 1 step.

    The user can also type the title, so a row in each state can be confirmed. A
    request that waits is not sent. A request that is open keeps the row as ``done``.
    """
    row = find(queue, row_id)
    other = any(r.item_id == item_id and r.id != row_id for r in queue.rows)
    if row.state == DONE or row.item_id not in (None, item_id) or other:
        raise QueueError("scan_already_added")
    if row.request is None:
        return _drop(queue, [row_id])
    return _put(queue, replace(row, state=DONE, item_id=item_id, changed=now))


def confirmed(
    queue: Queue, row_id: str, item_id: str, now: float, readings: int
) -> Queue:
    """Like :func:`confirm`, when the item is already saved.

    ``readings`` is the number of readings that the row had when the user confirmed it.
    An answer that came during the save is a proposal for the item, so it is not lost.
    """
    row = find(queue, row_id)
    if row.request is None and len(row.readings) > readings:
        row = replace(row, item_id=item_id, shown=len(row.readings) - 1, changed=now)
        return _put(queue, row)
    return confirm(queue, row_id, item_id, now)


def remove(queue: Queue, row_id: str) -> tuple[Queue, tuple[str, ...]]:
    """The user deleted the row. Return the files of the photos to delete."""
    row = find(queue, row_id)
    queue = _drop(queue, [row_id])
    return queue, _unused(queue, row, [p.file for p in row.photos])


def item_deleted(queue: Queue, item_id: str) -> Queue:
    """The item is gone, so a proposal for it has no meaning."""
    return _drop(queue, [r.id for r in queue.rows if r.item_id == item_id])


def photos_deleted(queue: Queue, item_id: str) -> Queue:
    """The photos of an item are gone. A row that waits for them cannot be sent."""
    for row in queue.rows:
        if row.item_id != item_id:
            continue
        bare = replace(row, photos=())
        if row.state == WAITING and not _can_send(bare, row.reader):
            bare = _settle(bare, "scan_no_photos")
        queue = _put(queue, bare)
    return queue


def phone_only(queue: Queue, now: float) -> Queue:
    """The setting is now On this phone: send nothing more.

    A request that the AI already has cannot come back. Its answer is kept.
    """
    for row in queue.rows:
        if row.state == WAITING:
            queue = _put(queue, replace(_settle(row, "scan_phone_only"), changed=now))
    return queue


# ── What the server does ────────────────────────────────────────────────────


def start(
    queue: Queue, request_id: str, now: float, limit: int = 1
) -> tuple[Queue, Row | None]:
    """Take the next row that waits, if the AI has fewer than ``limit`` requests.

    Save the queue before the request goes out. If Home Assistant stops between the 2,
    the row is stopped and not sent 2 times.
    """
    if len(_requests(queue)) >= limit:
        return queue, None
    for row in queue.rows:
        if row.state != WAITING or held(row, now):
            continue
        request = Request(id=request_id, started=now, reader=row.reader)
        row = replace(row, state=READING, request=request, changed=now)
        return _put(queue, row), row
    return queue, None


def held(row: Row, now: float) -> float:
    """The seconds until the row can go. A clock that jumped back does not hold it."""
    left = row.hold - now
    return left if 0 < left <= BACK_SECONDS else 0.0


def next_start(queue: Queue, now: float, limit: int = 1) -> float | None:
    """The seconds until a row can go to the AI, or None if no row waits for that."""
    if len(_requests(queue)) >= limit:
        return None
    return min((held(r, now) for r in queue.rows if r.state == WAITING), default=None)


def _with_request(queue: Queue, request_id: str) -> tuple[Row, Request] | None:
    for row in queue.rows:
        if row.request is not None and row.request.id == request_id:
            return row, row.request
    return None


def _without(queue: Queue, request_id: str) -> Queue:
    return replace(queue, open=tuple(r for r in queue.open if r.id != request_id))


def answer(
    queue: Queue, request_id: str, fields: Mapping[str, Any], now: float
) -> Queue:
    """The AI answered. An answer for a row that the user deleted has no effect."""
    if (found := _with_request(queue, request_id)) is None:
        return _without(queue, request_id)
    row, request = found
    reader = request.reader
    reading = Reading(
        by=BY_AI,
        at=now,
        fields=_with_typed(row, fields),
        entity_id=reader.entity_id,
        name=reader.name,
    )
    readings = (*row.readings, reading)
    # If the user looks at another reading now, that one stays on the screen.
    shown = row.shown if row.state == READY else len(readings) - 1
    key = time_key(reader)
    times = (*queue.times.get(key, ()), max(0.0, now - request.started))[-_TIMES:]
    row = replace(
        row,
        request=None,
        readings=readings,
        shown=shown,
        state=READY,
        note="scan_new_photo" if request.missed else "",
        changed=now,
    )
    return replace(_put(queue, row), times={**queue.times, key: times})


def fail(queue: Queue, request_id: str, note: str, now: float) -> Queue:
    """The AI gave an error. The text of the phone is used, if it is there."""
    if (found := _with_request(queue, request_id)) is None:
        return _without(queue, request_id)
    row = replace(found[0], request=None, changed=now)
    if row.state == DONE:
        return _drop(_put(queue, row), [row.id])
    return _put(queue, _settle(row, note) if row.state == READING else row)


def restart(queue: Queue, now: float) -> Queue:
    """Home Assistant started again, so nobody waits for an open request now."""
    for row in queue.rows:
        if row.request is not None:
            queue = fail(queue, row.request.id, "scan_stopped", now)
    return replace(queue, open=())


def expire(queue: Queue, now: float) -> tuple[Queue, tuple[str, ...]]:
    """Delete the rows that nobody confirmed in time. Return the files to delete.

    A row that waits for the AI stays, however long the AI takes.
    """
    limit = now - KEEP_DAYS * 24 * 60 * 60
    files: tuple[str, ...] = ()
    for row in queue.rows:
        if row.state in (READY, FAILED) and row.request is None and row.changed < limit:
            queue, more = remove(queue, row.id)
            files += more
    return queue, files


# ── What the screen shows ───────────────────────────────────────────────────


def time_key(reader: Reader) -> str:
    """A picture takes longer than text, so the 2 have times of their own."""
    return f"{reader.entity_id}|{'pictures' if reader.pictures else 'text'}"


def estimate(queue: Queue, row_id: str, now: float) -> float | None:
    """About how many seconds until the answer, or None before the third answer."""
    wanted = find(queue, row_id)
    if wanted.state == READING and wanted.request:
        return _left(queue, [wanted.request], [], now)
    if wanted.state != WAITING:
        return None
    waiting = [r for r in queue.rows if r.state == WAITING]
    before = waiting[: waiting.index(wanted) + 1]
    return _left(queue, _requests(queue), [r.reader for r in before], now)


def estimates(queue: Queue, now: float) -> dict[str, float | None]:
    """:func:`estimate` of each row, in 1 pass over a long queue."""
    medians = {key: median(times) for key, times in queue.times.items()}
    line = _left(queue, _requests(queue), [], now)
    out: dict[str, float | None] = {}
    for row in queue.rows:
        out[row.id] = None
        if row.state == READING:
            out[row.id] = estimate(queue, row.id, now)
        elif row.state == WAITING:
            key = time_key(row.reader)
            known = line is not None and len(queue.times.get(key, ())) >= 3
            line = line + medians[key] if line is not None and known else None
            out[row.id] = line
    return out


def _left(
    queue: Queue, requests: Iterable[Request], waiting: Iterable[Reader], now: float
) -> float | None:
    """The time for the open requests and then for the readers that wait."""
    steps = [(r.reader, now - r.started) for r in requests]
    total = 0.0
    for reader, passed in [*steps, *((r, 0.0) for r in waiting)]:
        times = queue.times.get(time_key(reader), ())
        if len(times) < 3:
            return None
        total += max(0.0, median(times) - passed)
    return total


def certainty(row: Row) -> float:
    """How sure the reading is that the user sees, from 0 to 1."""
    return float(row.reading.fields.get("certainty") or 0.0) if row.reading else 0.0


def to_confirm(queue: Queue) -> list[Row]:
    """The rows that are ready, the least sure first."""
    return sorted((r for r in queue.rows if r.state == READY), key=certainty)


def problems(queue: Queue, limit: int = 1) -> list[str]:
    """The rules that do not hold. It is empty after each change."""
    out = []
    ids = [r.id for r in queue.rows]
    if len(set(ids)) != len(ids):
        out.append("2 rows with 1 id")
    if len(_requests(queue)) > limit:
        out.append("too many open requests")
    items = [r.item_id for r in queue.rows if r.item_id is not None]
    if len(set(items)) != len(items):
        out.append("2 rows for 1 item")
    if set(ids) & set(queue.ended):
        out.append("a row that is gone is there")
    for row in queue.rows:
        rules = {
            "the state is known": row.state in STATES,
            "a row that waits has no request": row.state != WAITING
            or (
                row.request is None and row.reader.is_ai and _can_send(row, row.reader)
            ),
            "a row that is read has a request": row.state != READING
            or row.request is not None,
            "a ready row has a reading": row.state != READY
            or 0 <= row.shown < len(row.readings),
            "a failed row has no reading": row.state != FAILED or not row.readings,
            "a done row has an item and a request": row.state != DONE
            or (row.item_id is not None and row.request is not None),
        }
        out += [f"{row.id}: {rule}" for rule, holds in rules.items() if not holds]
    return out

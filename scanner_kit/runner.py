"""Sends the rows of a queue to the AI, in the background.

The rules are in ``queue.py``. This module only keeps the queue, saves it and has the
tasks. The companion gives the functions for the store and for the AI.
"""

from __future__ import annotations

import asyncio
import logging
from collections.abc import Awaitable, Callable, Coroutine, Mapping
from typing import Any

from . import queue as q
from .extract import ScanError

_LOGGER = logging.getLogger(__name__)


class Runner:
    """The queue of a companion, and the requests that run.

    ``save`` must raise if the queue is not on the disk. The ``Store`` of Home Assistant
    only logs an error, so use ``checked_store.CheckedStore``. 1 save runs at a time.
    """

    def __init__(
        self,
        queue: q.Queue,
        *,
        read: Callable[[q.Row], Awaitable[Mapping[str, Any]]],
        save: Callable[[q.Queue], Awaitable[None]],
        may_send: Callable[[q.Row], bool],
        changed: Callable[[q.Queue], None],
        now: Callable[[], float],
        new_id: Callable[[], str],
        limit: int = 1,
    ) -> None:
        """Take a queue from the store. Its open requests ended with the restart.

        ``may_send`` reads the setting. It is false if only the phone reads now.
        Call ``start`` to send the rows that wait.
        """
        self.queue = q.restart(queue, now())
        self._read = read
        self._save = save
        self._allowed = may_send
        self._changed = changed
        self._now = now
        self._new_id = new_id
        self._limit = limit
        self._requests: dict[str, asyncio.Task[None]] = {}
        self._work: set[asyncio.Task[Any]] = set()
        self._lock = asyncio.Lock()
        self._saved: q.Queue | None = None
        self._timer: asyncio.TimerHandle | None = None
        #: The calls that change the setting to On this phone now.
        self._to_phone = 0
        self._closed = False

    async def start(self) -> None:
        """Save the queue after a restart, and send the rows that wait."""
        await self.put(self.queue)

    async def put(self, queue: q.Queue) -> None:
        """Use a queue that a function of ``queue.py`` made from ``self.queue``.

        Make the new queue and call this with no ``await`` between the 2. Else a result
        of the AI that came in that time is lost, and its request can hold the line.

        This raises the error of ``save``. The queue in memory then has the change.
        """
        self.queue = queue
        self._send()
        await self._keep()

    async def stop(self, request_id: str) -> None:
        """The user does not want to wait for a request. The row keeps its photos."""
        if task := self._requests.pop(request_id, None):
            task.cancel()
        await self.put(q.fail(self.queue, request_id, "scan_stopped", self._now()))

    def may_send(self, row: q.Row) -> bool:
        """False if the user chose On this phone.

        The runner asks this just before it calls ``read``. If ``read`` waits for
        something before the row leaves the home, it must ask again after that.
        """
        return not self._to_phone and self._allowed(row)

    async def phone_only(self, change: Callable[[], Awaitable[None]]) -> None:
        """The user chose On this phone. ``change`` saves the setting.

        From this tap, no row goes out, also while ``change`` runs. A request that the
        AI already has goes on, and its answer is kept.
        """
        self._to_phone += 1
        try:
            await change()
            await self.put(q.phone_only(self.queue, self._now()))
        finally:
            self._to_phone -= 1

    async def close(self) -> None:
        """Home Assistant stops. The store still has each open request.

        An answer that is already there is saved before this ends.
        """
        self._closed = True
        self._no_timer()
        # An answer that came just now gets its turn.
        await asyncio.sleep(0)
        for task in self._requests.values():
            task.cancel()
        while self._work:
            # Not ``gather``: it cancels the saves if somebody cancels ``close``.
            await asyncio.wait(self._work)
        if err := await self._write():
            self._not_saved(err)

    def _send(self) -> None:
        while not self._closed:
            request_id = self._new_id()
            self.queue, row = q.start(self.queue, request_id, self._now(), self._limit)
            if row is None:
                self._wait()
                return
            self._requests[request_id] = self._spawn(self._run(request_id, row))

    def _wait(self) -> None:
        """Wake up when the user had the time to remove an automatic picture."""
        self._no_timer()
        left = q.next_start(self.queue, self._now(), self._limit)
        if left is not None:
            loop = asyncio.get_running_loop()
            self._timer = loop.call_later(left, lambda: self._spawn(self._wake()))

    def _no_timer(self) -> None:
        if self._timer:
            self._timer.cancel()
        self._timer = None

    async def _wake(self) -> None:
        try:
            await self.put(self.queue)
        except Exception as err:
            self._not_saved(err)

    def _spawn[T](self, work: Coroutine[Any, Any, T]) -> asyncio.Task[T]:
        task = asyncio.ensure_future(work)
        self._work.add(task)
        task.add_done_callback(self._work.discard)
        return task

    async def _keep(self) -> None:
        """Save the queue and tell the companion. A cancel does not stop the save."""
        saving = self._spawn(self._write())
        try:
            self._changed(self.queue)
        except Exception:
            _LOGGER.exception("A listener of the scan queue failed")
        if err := await asyncio.shield(saving):
            raise err

    async def _write(self) -> Exception | None:
        """Save the newest queue. The order is fixed, so an old queue never wins.

        It returns an error, because after a cancel nobody waits for this task.
        """
        async with self._lock:
            queue = self.queue
            if queue is not self._saved:
                try:
                    await self._save(queue)
                except Exception as err:
                    return err
                self._saved = queue
        return None

    async def _run(self, request_id: str, row: q.Row) -> None:
        # Save first. After a crash, the row is then stopped and not sent again.
        if err := await asyncio.shield(self._spawn(self._write())):
            self._not_saved(err)
            await self._end(request_id, "scan_not_saved")
            return
        if not any(r.request and r.request.id == request_id for r in self.queue.rows):
            # The user deleted the row during the save, so its picture stays here.
            await self._end(request_id, "scan_stopped")
            return
        if not self.may_send(row):
            # The user chose On this phone during the save.
            await self._end(request_id, "scan_phone_only")
            return
        try:
            fields = await self._read(row)
        except ScanError as err:
            await self._end(request_id, err.key)
        except asyncio.CancelledError:
            # An AI integration can cancel its own work. That is an error, not a stop:
            # ``close`` and ``stop`` tell the runner before they cancel.
            if self._closed or request_id not in self._requests:
                raise
            await self._end(request_id, "scan_ai_failed")
        except Exception as err:
            # The text of the error can have the text of the cover, so it stays out.
            _LOGGER.warning("The AI did not read a scan: %s", type(err).__name__)
            await self._end(request_id, "scan_ai_failed")
        else:
            await self._end(request_id, fields)

    async def _end(self, request_id: str, result: str | Mapping[str, Any]) -> None:
        """Keep the fields or the error of a request. Then send the next row."""
        self._requests.pop(request_id, None)
        if isinstance(result, str):
            self.queue = q.fail(self.queue, request_id, result, self._now())
        else:
            self.queue = q.answer(self.queue, request_id, result, self._now())
        try:
            # If this save fails, no row is sent, so the others do not fail also.
            await self._keep()
            await self.put(self.queue)
        except Exception as err:
            # The next ``put`` saves again and sends the next row.
            self._not_saved(err)

    def _not_saved(self, err: Exception) -> None:
        # While Home Assistant stops, its ``Store`` does not write at once. It writes
        # the newest data at the end, and logs an error of that write itself.
        level = logging.DEBUG if self._closed else logging.ERROR
        _LOGGER.log(level, "The scan queue is not saved: %s", err)

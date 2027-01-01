"""Sends the rows of a queue to the AI, in the background.

The rules are in ``queue.py``. This module only keeps the queue, saves it and has the
tasks. The companion gives the functions for the store and for the AI.
"""

from __future__ import annotations

import asyncio
from collections.abc import Awaitable, Callable, Mapping
from typing import Any

from . import queue as q
from .extract import ScanError


class Runner:
    """The queue of a companion, and the requests that run."""

    def __init__(
        self,
        queue: q.Queue,
        *,
        read: Callable[[q.Row], Awaitable[Mapping[str, Any]]],
        save: Callable[[q.Queue], Awaitable[None]],
        changed: Callable[[q.Queue], None],
        now: Callable[[], float],
        new_id: Callable[[], str],
        limit: int = 1,
    ) -> None:
        """Take a queue from the store. Its open requests ended with the restart."""
        self.queue = q.restart(queue, now())
        self._read = read
        self._save = save
        self._changed = changed
        self._now = now
        self._new_id = new_id
        self._limit = limit
        self._tasks: dict[str, asyncio.Task[None]] = {}
        self._closed = False

    async def put(self, queue: q.Queue) -> None:
        """Use a queue that a function of ``queue.py`` made from ``self.queue``.

        Make the new queue and call this with no ``await`` between the 2. Else a result
        of the AI that came in that time is lost.
        """
        self.queue = queue
        self._send()
        self._changed(self.queue)
        await self._save(self.queue)

    async def stop(self, request_id: str) -> None:
        """The user does not want to wait for a request. The row keeps its photos."""
        if task := self._tasks.pop(request_id, None):
            task.cancel()
        await self.put(q.fail(self.queue, request_id, "scan_stopped", self._now()))

    async def close(self) -> None:
        """Home Assistant stops. The store still has each open request."""
        self._closed = True
        tasks = list(self._tasks.values())
        for task in tasks:
            task.cancel()
        await asyncio.gather(*tasks, return_exceptions=True)

    def _send(self) -> None:
        while not self._closed:
            request_id = self._new_id()
            self.queue, row = q.start(self.queue, request_id, self._now(), self._limit)
            if row is None:
                return
            task = asyncio.ensure_future(self._run(request_id, row))
            self._tasks[request_id] = task

    async def _run(self, request_id: str, row: q.Row) -> None:
        try:
            # Save first. After a crash, the row is then stopped and not sent again.
            await self._save(self.queue)
            fields = await self._read(row)
        except ScanError as err:
            queue = q.fail(self.queue, request_id, err.key, self._now())
        except Exception:
            queue = q.fail(self.queue, request_id, "scan_ai_failed", self._now())
        else:
            queue = q.answer(self.queue, request_id, fields, self._now())
        self._tasks.pop(request_id, None)
        await self.put(queue)

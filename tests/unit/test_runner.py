"""The runner with a fake AI: what is saved, what is sent and what is stopped."""

from __future__ import annotations

import asyncio
import contextlib
from collections.abc import Awaitable, Callable
from typing import Any

from scanner_kit import queue as q
from scanner_kit.extract import ScanError
from scanner_kit.readers import Reader
from scanner_kit.runner import Runner

AI = Reader("ai_task.big", "Big model", True)


def row(row_id: str) -> q.Row:
    photos = (q.Photo(file=f"{row_id}.jpg", side="cover"),)
    return q.Row(id=row_id, user_id="u", created=0, changed=0, photos=photos, reader=AI)


class Home:
    """A store and an AI. Each request waits until the test gives its answer."""

    def __init__(self, stored: q.Queue | None = None, limit: int = 1) -> None:
        self.saved: list[q.Queue] = []
        self.seen: list[q.Queue] = []
        self.asked: list[str] = []
        self.open: dict[str, asyncio.Future[Any]] = {}
        self.clock = 0.0
        self.ids = 0
        self.runner = Runner(
            stored or q.Queue(),
            read=self.read,
            save=self.save,
            changed=self.seen.append,
            now=lambda: self.clock,
            new_id=self.new_id,
            limit=limit,
        )

    def new_id(self) -> str:
        self.ids += 1
        return f"r{self.ids}"

    async def save(self, queue: q.Queue) -> None:
        await asyncio.sleep(0)
        self.saved.append(queue)

    async def read(self, row: q.Row) -> Any:
        # The store must know the request before the AI gets it.
        assert q.find(self.saved[-1], row.id).request == row.request
        self.asked.append(row.id)
        self.open[row.id] = asyncio.get_running_loop().create_future()
        return await self.open[row.id]

    async def add(self, *ids: str) -> None:
        for row_id in ids:
            await self.runner.put(q.add(self.runner.queue, row(row_id)))
        await settle()

    async def end(self, row_id: str, result: Any) -> None:
        if isinstance(result, BaseException):
            self.open[row_id].set_exception(result)
        else:
            self.open[row_id].set_result(result)
        await settle()

    def state(self, row_id: str) -> tuple[str, str]:
        found = q.find(self.runner.queue, row_id)
        return found.state, found.note


async def settle() -> None:
    for _ in range(20):
        await asyncio.sleep(0)


def run(test: Callable[[], Awaitable[None]]) -> None:
    async def body() -> None:
        await test()

    asyncio.run(body())


def test_1_at_a_time_in_order_and_saved() -> None:
    async def body() -> None:
        home = Home()
        await home.add("a", "b")
        assert home.asked == ["a"]
        home.clock = 9000.0
        await home.end("a", {"title": "Heat"})
        assert home.asked == ["a", "b"]
        found = q.find(home.runner.queue, "a")
        assert found.reading is not None
        assert (found.reading.fields, found.reading.at) == ({"title": "Heat"}, 9000)
        await home.end("b", {"title": "Alien"})
        assert home.saved[-1] == home.seen[-1] == home.runner.queue

    run(body)


def test_2_at_a_time() -> None:
    async def body() -> None:
        home = Home(limit=2)
        await home.add("a", "b", "c")
        assert home.asked == ["a", "b"]
        await home.end("b", {"title": "B"})
        assert home.asked == ["a", "b", "c"]

    run(body)


def test_an_error_stops_1_row_only() -> None:
    async def body() -> None:
        home = Home()
        await home.add("a", "b", "c")
        await home.end("a", ScanError("ai_gone"))
        await home.end("b", RuntimeError("bug of a provider"))
        assert home.state("a") == (q.FAILED, "ai_gone")
        assert home.state("b") == (q.FAILED, "scan_ai_failed")
        assert home.asked == ["a", "b", "c"]

    run(body)


def test_stop_cancels_the_call_and_sends_the_next_row() -> None:
    async def body() -> None:
        home = Home()
        await home.add("a", "b")
        await home.runner.stop("r1")
        await settle()
        assert home.open["a"].cancelled()
        assert home.state("a") == (q.FAILED, "scan_stopped")
        assert home.asked == ["a", "b"]
        # An unknown request changes nothing.
        before = home.runner.queue
        await home.runner.stop("r99")
        assert home.runner.queue == before

    run(body)


def test_stop_a_request_of_a_deleted_row() -> None:
    async def body() -> None:
        home = Home()
        await home.add("a", "b")
        queue, _ = q.remove(home.runner.queue, "a")
        await home.runner.put(queue)
        await settle()
        assert home.asked == ["a"]
        await home.runner.stop(home.runner.queue.open[0].id)
        await settle()
        assert home.asked == ["a", "b"]

    run(body)


def test_close_keeps_the_request_in_the_store_and_a_restart_does_not_send_it() -> None:
    async def body() -> None:
        home = Home()
        await home.add("a", "b")
        await home.runner.close()
        await settle()
        assert home.open["a"].cancelled()
        assert home.asked == ["a"]
        stored = home.saved[-1]
        assert q.find(stored, "a").request is not None
        again = Home(stored)
        assert again.state("a") == (q.FAILED, "scan_stopped")
        await again.runner.put(again.runner.queue)
        await settle()
        assert again.asked == ["b"]
        await home.add("c")
        assert home.asked == ["a"]

    run(body)


def test_a_store_that_does_not_save_sends_nothing() -> None:
    async def body() -> None:
        home = Home()
        save = home.save

        async def full(queue: q.Queue) -> None:
            if q.find(queue, "a").request:
                raise OSError("no space")
            await save(queue)

        home.runner._save = full
        with contextlib.suppress(OSError):
            await home.add("a")
        await settle()
        assert home.asked == []
        assert home.state("a") == (q.FAILED, "scan_ai_failed")

    run(body)

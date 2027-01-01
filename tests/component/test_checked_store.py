"""The store raises if the data is not on the disk. Home Assistant only logs it."""

from __future__ import annotations

import asyncio
import json
from pathlib import Path
from typing import Any
from unittest.mock import patch

import pytest
from homeassistant.core import CoreState, HomeAssistant
from homeassistant.helpers.storage import Store
from homeassistant.util.file import WriteError

from scanner_kit.checked_store import CheckedStore, NotSaved


@pytest.fixture
def hass_storage() -> None:
    """Write real files, and not the store in memory of the test harness."""


@pytest.fixture
def store(hass: HomeAssistant, tmp_path: Path) -> CheckedStore[dict[str, Any]]:
    hass.config.config_dir = str(tmp_path)
    return CheckedStore(hass, 1, "scans")


def on_disk(store: Store[Any]) -> Any:
    path = Path(store.path)
    return json.loads(path.read_text())["data"] if path.exists() else None


async def test_it_saves(store: CheckedStore[dict[str, Any]]) -> None:
    await store.async_save({"n": 1})
    await asyncio.gather(*(store.async_save({"n": n}) for n in range(2, 9)))
    assert on_disk(store) == {"n": 8}


async def test_a_full_disk(store: CheckedStore[dict[str, Any]]) -> None:
    await store.async_save({"n": 1})
    with (
        patch.object(Store, "_async_write_data", side_effect=WriteError("no space")),
        pytest.raises(NotSaved),
    ):
        await store.async_save({"n": 2})
    assert on_disk(store) == {"n": 1}
    await store.async_save({"n": 3})
    assert on_disk(store) == {"n": 3}


async def test_an_older_write_does_not_hide_an_error(
    store: CheckedStore[dict[str, Any]],
) -> None:
    write = Store._async_write_data
    go, calls = asyncio.Event(), 0

    async def first_only(self: Store[Any], *args: Any) -> None:
        nonlocal calls
        calls += 1
        if calls > 1:
            raise WriteError("no space")
        await go.wait()
        await write(self, *args)

    with patch.object(Store, "_async_write_data", first_only):
        old = asyncio.ensure_future(store.async_save({"n": 1}))
        await asyncio.sleep(0)
        new = asyncio.ensure_future(store.async_save({"n": 2}))
        await asyncio.sleep(0)
        go.set()
        await old
        with pytest.raises(NotSaved):
            await new


async def test_home_assistant_stops(
    hass: HomeAssistant, store: CheckedStore[dict[str, Any]]
) -> None:
    hass.set_state(CoreState.stopping)
    with pytest.raises(NotSaved):
        await store.async_save({"n": 1})
    hass.set_state(CoreState.running)
    await store.async_save({"n": 1})


async def test_a_migration_loads_also_if_it_cannot_be_saved(
    store: CheckedStore[dict[str, Any]],
) -> None:
    await store.async_save({"n": 1})

    class Newer(CheckedStore[dict[str, Any]]):
        async def _async_migrate_func(self, major: int, minor: int, old: Any) -> Any:
            return old | {"new": True}

    newer = Newer(store.hass, 2, "scans")
    with patch.object(Store, "_async_write_data", side_effect=WriteError("no space")):
        assert await newer.async_load() == {"n": 1, "new": True}
        with pytest.raises(NotSaved):
            await newer.async_save({"n": 2})

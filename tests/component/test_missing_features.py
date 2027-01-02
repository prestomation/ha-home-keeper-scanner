"""The phone reads if the AI tasks of Home Assistant miss a feature."""

from __future__ import annotations

from typing import Any
from unittest.mock import patch

import pytest
from homeassistant.const import __version__
from homeassistant.core import HomeAssistant
from homeassistant.setup import async_setup_component

from scanner_kit import ai
from scanner_kit.readers import (
    AI,
    AUTOMATIC,
    GENERATE_DATA,
    ON_PHONE,
    SUPPORT_ATTACHMENTS,
    Choice,
    Reader,
)

ENTITY = "ai_task.fake"


@pytest.fixture(autouse=True)
async def ai_entity(hass: HomeAssistant) -> None:
    """An AI with pictures, which the home prefers."""
    for domain in ("homeassistant", "conversation", "ai_task"):
        assert await async_setup_component(hass, domain, {})
    from homeassistant.components.ai_task.const import DATA_PREFERENCES

    hass.data[DATA_PREFERENCES].gen_data_entity_id = ENTITY
    features = {"supported_features": GENERATE_DATA | SUPPORT_ATTACHMENTS}
    hass.states.async_set(ENTITY, "unknown", features)


def missing(*names: str) -> Any:
    real = ai.accepts
    return patch.object(ai, "accepts", lambda name: name not in names and real(name))


def test_the_features_of_the_tested_versions() -> None:
    version = tuple(int(v) for v in __version__.split(".")[:2])
    assert ai.accepts("structure") == (version >= (2025, 8))
    assert ai.accepts("attachments") == (version >= (2025, 8))
    assert not ai.accepts("no_such_argument")


@pytest.mark.parametrize("setting", [AUTOMATIC, AI])
async def test_no_form(hass: HomeAssistant, setting: str) -> None:
    assert ai.preferred(hass) == ENTITY
    with missing("structure"):
        got = ai.reader_now(hass, setting, None)
    assert got == Choice(
        ON_PHONE, "ai_cannot_read" if setting == AI else "", "ai_cannot_read"
    )


async def test_no_pictures(hass: HomeAssistant) -> None:
    with missing("attachments"):
        got = ai.reader_now(hass, AUTOMATIC, None).reader
    want = Reader(ENTITY, ENTITY, False) if ai.accepts("structure") else ON_PHONE
    assert got == want


async def test_ai_task_cannot_be_imported(hass: HomeAssistant) -> None:
    with patch.dict("sys.modules", {"homeassistant.components.ai_task": None}):
        assert not ai.accepts("structure")
        assert ai.reader_now(hass, AUTOMATIC, None).reader == ON_PHONE

"""A Home Assistant with no forms for AI tasks (before 2025.8) uses the phone."""

from __future__ import annotations

from unittest.mock import patch

import pytest
from homeassistant.const import __version__
from homeassistant.core import HomeAssistant
from homeassistant.setup import async_setup_component

from scanner_kit import ai
from scanner_kit.readers import AI, AUTOMATIC, ON_PHONE, Choice

ENTITY = "ai_task.fake"


def test_the_version() -> None:
    old = tuple(int(v) for v in __version__.split(".")[:2]) < (2025, 8)
    assert old != ai.HAS_FORMS


@pytest.mark.parametrize("setting", [AUTOMATIC, AI])
async def test_the_phone_reads(hass: HomeAssistant, setting: str) -> None:
    for domain in ("homeassistant", "conversation", "ai_task"):
        assert await async_setup_component(hass, domain, {})
    from homeassistant.components.ai_task.const import DATA_PREFERENCES

    hass.data[DATA_PREFERENCES].gen_data_entity_id = ENTITY
    hass.states.async_set(ENTITY, "unknown", {"supported_features": 1})
    assert ai.preferred(hass) == ENTITY
    with patch.object(ai, "HAS_FORMS", False):
        got = ai.reader_now(hass, setting, None)
    assert got == Choice(ON_PHONE, "ai_cannot_read" if setting == AI else "")

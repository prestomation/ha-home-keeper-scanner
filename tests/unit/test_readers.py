"""Which reader does a scan use: each setting with each state of the entities."""

from __future__ import annotations

from collections.abc import Callable

import pytest

from scanner_kit.readers import (
    AI,
    AUTOMATIC,
    ON_PHONE,
    PHONE,
    SETTINGS,
    AiEntity,
    Choice,
    Reader,
    choose,
)

ENTITIES = {
    "ai_task.pictures": AiEntity("ai_task.pictures", "Pictures", True, 1 | 2),
    "ai_task.text": AiEntity("ai_task.text", "Text", True, 1),
    "ai_task.away": AiEntity("ai_task.away", "Away", False, 3),
    "ai_task.images": AiEntity("ai_task.images", "Images", True, 2 | 4),
}
PICTURES = Reader("ai_task.pictures", "Pictures", True)
TEXT = Reader("ai_task.text", "Text", False)
#: The preferred entity, the reader, and the problem with the setting AI.
STATES = [
    ("ai_task.pictures", PICTURES, ""),
    ("ai_task.text", TEXT, ""),
    ("ai_task.away", ON_PHONE, "ai_not_available"),
    ("ai_task.images", ON_PHONE, "ai_cannot_read"),
    ("ai_task.gone", ON_PHONE, "ai_gone"),
    (None, ON_PHONE, "ai_not_chosen"),
]


@pytest.mark.parametrize(("entity", "reader", "problem"), STATES)
def test_each_setting_with_each_state(
    entity: str | None, reader: Reader, problem: str
) -> None:
    get = ENTITIES.get
    assert choose(AUTOMATIC, None, entity, get) == Choice(reader, "", problem)
    assert choose(AI, None, entity, get) == Choice(reader, problem, problem)
    assert choose(AI, entity, "ai_task.text", get) == (
        Choice(reader, problem, problem) if entity else Choice(TEXT)
    )
    assert choose(PHONE, entity, entity, get) == Choice(ON_PHONE, why="ai_not_wanted")


def test_automatic_uses_the_entity_of_the_home_only() -> None:
    got = choose(AUTOMATIC, "ai_task.pictures", "ai_task.text", ENTITIES.get)
    assert got.reader == TEXT


@pytest.mark.parametrize("setting", [PHONE, "", "cloud"])
def test_the_phone_setting_does_not_look_at_an_entity(setting: str) -> None:
    def fail(entity_id: str) -> AiEntity | None:
        raise AssertionError(entity_id)

    find: Callable[[str], AiEntity | None] = fail
    assert (
        choose(setting, "ai_task.pictures", "ai_task.pictures", find).reader == ON_PHONE
    )


def test_the_default_is_automatic() -> None:
    assert SETTINGS[0] == AUTOMATIC


def test_a_change_of_the_preference_counts_for_the_next_scan() -> None:
    assert choose(AUTOMATIC, None, "ai_task.pictures", ENTITIES.get).reader.is_ai
    assert not choose(AUTOMATIC, None, None, ENTITIES.get).reader.is_ai

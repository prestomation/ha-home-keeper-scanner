"""Which reader does a scan use? Pure rules.

An admin sets "Scan method" to Automatic, AI or On this phone. Automatic uses the AI
entity that the home chose in Home Assistant, if it can be used now. The screen shows
the name of the reader before the first picture.
"""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass

AUTOMATIC = "automatic"
AI = "ai"
PHONE = "phone"
#: The values of the setting "Scan method". The first is the default.
SETTINGS = (AUTOMATIC, AI, PHONE)

#: ``AITaskEntityFeature`` of Home Assistant.
GENERATE_DATA = 1
SUPPORT_ATTACHMENTS = 2


@dataclass(frozen=True, slots=True)
class AiEntity:
    """An AI entity as it is now."""

    entity_id: str
    name: str
    available: bool
    features: int


@dataclass(frozen=True, slots=True)
class Reader:
    """The reader of a scan. ``entity_id`` is empty for the phone."""

    entity_id: str = ""
    name: str = ""
    pictures: bool = False
    """The AI gets the pictures. Else it gets the text that the phone read."""

    @property
    def is_ai(self) -> bool:
        """Something leaves this home, or goes to a model in it."""
        return bool(self.entity_id)


ON_PHONE = Reader()


@dataclass(frozen=True, slots=True)
class Choice:
    """The reader for the next scan, and the problem that the screen must show."""

    reader: Reader
    problem: str = ""
    why: str = ""
    """Why the phone reads, for the settings. It is also there with no problem."""


def choose(
    setting: str,
    picked: str | None,
    preferred: str | None,
    find: Callable[[str], AiEntity | None],
) -> Choice:
    """The reader for a scan that starts now.

    ``picked`` is the entity that an admin chose for the setting AI, and ``preferred``
    is the one of Home Assistant. ``find`` gives the state of an entity.

    With the setting AI and no entity that can be used, the phone reads and ``problem``
    says why. Automatic has no problem: to read on the phone is normal there. A setting
    that is not known is On this phone, because that sends nothing. ``why`` has the
    reason in all cases.
    """
    if setting not in (AUTOMATIC, AI):
        return Choice(ON_PHONE, why="ai_not_wanted")
    wanted = (picked or preferred) if setting == AI else preferred
    entity = find(wanted) if wanted else None
    if not wanted:
        problem = "ai_not_chosen"
    elif entity is None:
        problem = "ai_gone"
    elif not entity.available:
        problem = "ai_not_available"
    elif not entity.features & GENERATE_DATA:
        problem = "ai_cannot_read"
    else:
        pictures = bool(entity.features & SUPPORT_ATTACHMENTS)
        return Choice(Reader(entity.entity_id, entity.name, pictures))
    return Choice(ON_PHONE, problem if setting == AI else "", problem)

"""Compare a new reading with an item, and accept all or single fields. Pure rules.

Nothing changes before the user accepts. Only the fields of the form can change, so a
shelf, a copy, a loan or a note never does.
"""

from __future__ import annotations

import unicodedata
from collections.abc import Collection, Iterable, Mapping
from dataclasses import dataclass
from typing import Any

#: The fields of a reading that say something about the item itself.
FIELDS = (
    "title",
    "kind",
    "label",
    "creator",
    "year",
    "format",
    "edition",
    "barcode",
)


@dataclass(frozen=True, slots=True)
class Difference:
    """1 field where the reading and the item are not the same."""

    field: str
    old: Any
    new: Any
    by_hand: bool
    """The user typed the old value, so it is not selected by default."""

    @property
    def selected(self) -> bool:
        """Whether the screen selects this field at first."""
        return not self.by_hand


class StaleProposal(ValueError):
    """The item changed after the user saw the proposal."""


def _plain(value: Any) -> Any:
    if value is None:
        return ""
    if not isinstance(value, str):
        return value
    return " ".join(unicodedata.normalize("NFC", value).split())


def compare(
    item: Mapping[str, Any], reading: Mapping[str, Any], by_hand: Collection[str] = ()
) -> list[Difference]:
    """The fields that differ. A reading with no value never empties a field."""
    return [
        Difference(name, item.get(name), reading[name], name in by_hand)
        for name in FIELDS
        if _plain(reading.get(name)) != ""
        and _plain(reading[name]) != _plain(item.get(name))
    ]


def accept(
    item: Mapping[str, Any], seen: Iterable[Difference], fields: Collection[str]
) -> dict[str, Any]:
    """The new values of the fields that the user accepted.

    ``seen`` is what the user saw. Raise :class:`StaleProposal` if an accepted field
    has another value now, because the user then decided on an old value.
    """
    chosen = {d.field: d for d in seen if d.field in fields}
    if set(fields) - set(chosen):
        raise StaleProposal
    for name, difference in chosen.items():
        if _plain(item.get(name)) != _plain(difference.old):
            raise StaleProposal
    return {name: difference.new for name, difference in chosen.items()}


def by_hand_after(
    before: Collection[str], typed: Iterable[str] = (), accepted: Iterable[str] = ()
) -> list[str]:
    """The fields that the user typed, after an edit or an accepted proposal."""
    now = (set(before) | (set(typed) & set(FIELDS))) - set(accepted)
    return sorted(now)

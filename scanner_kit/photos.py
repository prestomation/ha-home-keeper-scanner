"""How large a stored photo is. Pure rules.

The photos stay with the item, so an AI can read them again later. 165 test pictures
gave the same result with an AI at these sizes as at 1280 px for each side. The text
reader of the phone needs the larger spine.
"""

from __future__ import annotations

from collections.abc import Iterable
from dataclasses import dataclass


@dataclass(frozen=True, slots=True)
class PhotoSize:
    """The longest side in pixels, the JPEG quality, and the mean size of the file."""

    pixels: int
    quality: int
    mean_bytes: int


SIZES = {
    "cover": PhotoSize(960, 75, 98_000),
    "back": PhotoSize(960, 75, 116_000),
    "spine": PhotoSize(1280, 80, 29_000),
}


def fit(width: int, height: int, side: str) -> tuple[int, int]:
    """The size of the stored photo. A small photo stays as it is."""
    scale = min(1.0, SIZES[side].pixels / max(width, height, 1))
    return max(1, round(width * scale)), max(1, round(height * scale))


def expected_bytes(sides: Iterable[str], items: int) -> int:
    """About how much space a number of items needs, each with these sides."""
    return items * sum(SIZES[side].mean_bytes for side in sides)

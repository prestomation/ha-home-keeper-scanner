"""The size of a stored photo."""

from __future__ import annotations

from hypothesis import given
from hypothesis import strategies as st

from scanner_kit.extract import SIDES
from scanner_kit.photos import SIZES, expected_bytes, fit

pixels = st.integers(1, 8000)


def test_each_side_has_a_size() -> None:
    assert set(SIZES) == set(SIDES)


def test_fit() -> None:
    assert fit(4000, 3000, "cover") == (960, 720)
    assert fit(600, 3000, "spine") == (256, 1280)
    assert fit(300, 200, "back") == (300, 200)
    assert fit(8000, 1, "cover") == (960, 1)
    assert fit(0, 0, "cover") == (1, 1)


@given(pixels, pixels, st.sampled_from(SIDES))
def test_a_photo_is_never_larger(width: int, height: int, side: str) -> None:
    new_width, new_height = fit(width, height, side)
    assert 1 <= new_width <= width
    assert 1 <= new_height <= height
    assert max(new_width, new_height) <= SIZES[side].pixels


def test_500_items_with_a_cover_and_a_spine_need_about_64_mb() -> None:
    assert expected_bytes(["cover", "spine"], 500) == 63_500_000
    assert expected_bytes([], 500) == 0

"""A new reading of an item is a proposal. Nothing changes before the user accepts."""

from __future__ import annotations

from typing import Any

import pytest
from hypothesis import given
from hypothesis import strategies as st

from scanner_kit.proposal import (
    FIELDS,
    Difference,
    StaleProposal,
    accept,
    by_hand_after,
    compare,
)

ITEM = {
    "title": "Heet",
    "year": 1995,
    "creator": "Michael Mann",
    "barcode": "",
    "notes": "from Ana",
    "shelf_id": "s1",
}
values = st.none() | st.text(max_size=6) | st.integers(1900, 2030)
items = st.dictionaries(st.sampled_from([*FIELDS, "notes", "shelf_id"]), values)
names = st.sets(st.sampled_from(FIELDS))


def test_only_the_fields_that_differ() -> None:
    reading = {
        "title": "Heat",
        "year": 1995,
        "creator": " Michael  Mann",
        "barcode": "1",
    }
    assert compare(ITEM, reading | {"notes": "x"}) == [
        Difference("title", "Heet", "Heat", False),
        Difference("barcode", "", "1", False),
    ]


def test_a_reading_with_no_value_empties_nothing() -> None:
    assert compare(ITEM, {"title": "", "year": None, "creator": "  "}) == []


def test_the_same_letters_in_another_unicode_form_do_not_differ() -> None:
    assert compare({"title": "Ame\u0301lie"}, {"title": "Am\u00e9lie"}) == []


def test_a_field_that_the_user_typed_is_marked_and_not_selected() -> None:
    title, year = compare(ITEM, {"title": "Heat", "year": 1996}, ["title"])
    assert (title.by_hand, title.selected) == (True, False)
    assert (year.by_hand, year.selected) == (False, True)


def test_accept_gives_only_the_chosen_fields() -> None:
    seen = compare(ITEM, {"title": "Heat", "year": 1996})
    assert accept(ITEM, seen, ["title"]) == {"title": "Heat"}
    assert accept(ITEM, seen, []) == {}


def test_accept_is_refused_if_the_item_changed() -> None:
    seen = compare(ITEM, {"title": "Heat", "year": 1996})
    now = ITEM | {"title": "Heat (1995)"}
    with pytest.raises(StaleProposal):
        accept(now, seen, ["title"])
    assert accept(now, seen, ["year"]) == {"year": 1996}


@pytest.mark.parametrize("name", ["notes", "shelf_id", "creator"])
def test_accept_is_refused_for_a_field_that_was_not_shown(name: str) -> None:
    with pytest.raises(StaleProposal):
        accept(ITEM, compare(ITEM, {"title": "Heat"}), ["title", name])


@given(items, items, names, st.data())
def test_all_rules(
    item: dict[str, Any], reading: dict[str, Any], hand: set[str], data: st.DataObject
) -> None:
    seen = compare(item, reading, hand)
    assert all(d.selected == (d.field not in hand) for d in seen)
    picked = (
        data.draw(st.sets(st.sampled_from([d.field for d in seen]))) if seen else set()
    )
    new = accept(item, seen, picked)
    assert set(new) == picked <= set(FIELDS)
    after = item | new
    # What the user accepted does not come again, and the rest stays as it was.
    assert {d.field for d in compare(after, reading, hand)} == {
        d.field for d in seen
    } - picked
    assert {k: v for k, v in after.items() if k not in picked} == {
        k: v for k, v in item.items() if k not in picked
    }


def test_by_hand_after_an_edit_and_an_accept() -> None:
    assert by_hand_after([], typed=["year", "title", "notes"]) == ["title", "year"]
    assert by_hand_after(["title", "year"], accepted=["title"]) == ["year"]

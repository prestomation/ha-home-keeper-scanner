"""The names and limits that the Python part and the screens both have."""

from __future__ import annotations

import ast
import json
import re
from pathlib import Path

from scanner_kit import extract, photos, view
from scanner_kit import queue as q
from scanner_kit.readers import ON_PHONE, Choice

ROOT = Path(__file__).parents[2]
SCREEN = ROOT / "web/src/screen"
FORM = extract.Form((extract.Kind("movie", "a film", "the director"),), ("dvd",))


def notes() -> set[str]:
    """Each key that a row or a reader can show. A ``QueueError`` is not one."""
    found: set[str] = set()
    for path in (ROOT / "scanner_kit").glob("*.py"):
        nodes = list(ast.walk(ast.parse(path.read_text())))
        errors = {
            id(arg)
            for node in nodes
            if isinstance(node, ast.Call)
            and ast.unparse(node.func).endswith("QueueError")
            for arg in node.args
        }
        found |= {
            node.value
            for node in nodes
            if isinstance(node, ast.Constant)
            and id(node) not in errors
            and re.fullmatch("(scan|ai)_[a-z_]+", str(node.value))
        }
    return found - {"ai_task"}


def names(interface: str) -> tuple[set[str], set[str]]:
    """The fields that an interface of ``types.ts`` needs, and all of its fields."""
    text = (SCREEN / "types.ts").read_text()
    body = text.split(f"export interface {interface} {{")[1].split("\n}")[0]
    found = re.findall(r"^  (\w+)(\??):", body, re.MULTILINE)
    return {name for name, maybe in found if not maybe}, {name for name, _ in found}


def test_each_note_has_a_text() -> None:
    texts = json.loads((SCREEN / "lang/en.json").read_text())
    shown = {key.removeprefix("note.") for key in texts if key.startswith("note.")}
    assert notes() == shown


def test_the_screen_gets_the_fields_that_it_reads() -> None:
    row = q.Row(id="a", user_id="", created=0, changed=0, reader=ON_PHONE)
    (shown,) = view.rows(q.Queue(rows=(row,)), FORM, 0)
    for given, interface in (
        (view.reader(Choice(ON_PHONE)), "ScanReader"),
        (shown, "ScanRow"),
    ):
        needed, known = names(interface)
        assert needed <= set(given) <= known


def test_a_typed_title_has_the_same_limit() -> None:
    (limit,) = re.findall(r'maxlength="(\d+)"', (SCREEN / "rows.ts").read_text())
    assert int(limit) == extract.MAX_TITLE


def test_a_reading_of_the_phone_is_not_marked_as_unsure() -> None:
    (sure,) = re.findall(r"const SURE = ([\d.]+);", (SCREEN / "rules.ts").read_text())
    assert float(sure) == extract.PHONE_CERTAINTY


def test_the_test_page_waits_as_long_as_the_queue() -> None:
    page = (ROOT / "web/demo/companion.ts").read_text()
    found = dict(re.findall(r"const (HOLD|BACK)_SECONDS = (\d+);", page))
    assert found == {"HOLD": str(q.HOLD_SECONDS), "BACK": str(q.BACK_SECONDS)}


def test_the_sides_and_the_sizes_of_the_photos_are_the_same() -> None:
    eye = (SCREEN / "eye.ts").read_text()
    (sizes,) = re.findall(r"const SIZE: Record<Side, number> = {(.*?)}", eye)
    found = {name: int(n) for name, n in re.findall(r"(\w+): (\d+)", sizes)}
    assert found == {side: size.pixels for side, size in photos.SIZES.items()}
    assert set(found) == set(extract.SIDES)

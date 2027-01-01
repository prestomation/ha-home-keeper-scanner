"""The release notes come from the CHANGELOG."""

from __future__ import annotations

import importlib.util
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[2]
spec = importlib.util.spec_from_file_location("notes", ROOT / "tools" / "notes.py")
assert spec is not None
assert spec.loader is not None
tool = importlib.util.module_from_spec(spec)
spec.loader.exec_module(tool)


def test_this_version_has_notes() -> None:
    version = (ROOT / "VERSION").read_text().strip()
    assert tool.notes((ROOT / "CHANGELOG.md").read_text(), version)


def test_only_the_section_of_the_version() -> None:
    text = "# Changelog\n\n## 1.1.0\n\n- new\n\n## 1.0.0\n\n- old\n\n## 0.9.0\n"
    assert tool.notes(text, "1.1.0") == "- new"
    assert tool.notes(text, "1.0.0") == "- old"
    for version in ("0.9.0", "1.0", "1x1.0"):
        with pytest.raises(SystemExit):
            tool.notes(text, version)

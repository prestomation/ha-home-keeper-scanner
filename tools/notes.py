#!/usr/bin/env python3
"""Print the CHANGELOG section of a version. Fail if there is none."""

from __future__ import annotations

import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


def notes(changelog: str, version: str) -> str:
    """The text below the heading of the version."""
    pattern = rf"^## {re.escape(version)}\n(.*?)(?=^## |\Z)"
    found = re.search(pattern, changelog, re.MULTILINE | re.DOTALL)
    if not found or not found[1].strip():
        raise SystemExit(f"CHANGELOG.md has no text for {version}")
    return found[1].strip()


if __name__ == "__main__":
    print(notes((ROOT / "CHANGELOG.md").read_text(), sys.argv[1]))

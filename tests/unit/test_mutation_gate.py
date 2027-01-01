"""The mutation gate."""

from __future__ import annotations

import subprocess
import sys
from pathlib import Path

import pytest

GATE = Path(__file__).resolve().parents[2] / "tools" / "mutation_gate.py"


@pytest.mark.parametrize(
    ("states", "code"),
    [
        (["killed"] * 4 + ["survived"], 0),
        (["killed"] * 3 + ["timeout", "survived"], 0),
        (["killed"] * 3 + ["survived"], 1),
        (["killed"] * 4 + ["survived", "no tests"], 1),
        ([], 1),
    ],
)
def test_gate(states: list[str], code: int) -> None:
    text = "".join(f"    a.b__mutmut_{i}: {s}\n" for i, s in enumerate(states))
    done = subprocess.run([sys.executable, GATE], input=text, text=True, check=False)
    assert done.returncode == code

#!/usr/bin/env python3
"""Fail if the mutation score of the Python part is below 80%.

Use: ``mutmut run && mutmut results --all=1 | python tools/mutation_gate.py``.
mutmut itself never fails for a mutant that survives.
"""

from __future__ import annotations

import sys
from collections import Counter

MINIMUM = 80.0
FOUND = {"killed", "timeout"}


def score(lines: list[str]) -> float:
    """The percentage of the mutants that a test found. No mutant at all is 0."""
    states = Counter(line.rpartition(": ")[2].strip() for line in lines if ": " in line)
    total = sum(states.values())
    return 100 * sum(states[s] for s in FOUND) / total if total else 0.0


if __name__ == "__main__":
    result = score(sys.stdin.readlines())
    print(f"Mutation score: {result:.1f}% (minimum {MINIMUM:.0f}%)")
    sys.exit(result < MINIMUM)

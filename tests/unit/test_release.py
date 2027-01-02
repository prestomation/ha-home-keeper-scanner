"""A release must wait for the same checks as a pull request."""

from pathlib import Path

WORKFLOWS = Path(__file__).parents[2] / ".github/workflows"


def test_a_release_waits_for_ci() -> None:
    release = (WORKFLOWS / "release.yml").read_text()
    assert "uses: ./.github/workflows/ci.yml" in release
    assert "    needs: checks\n" in release
    assert "  workflow_call:\n" in (WORKFLOWS / "ci.yml").read_text()

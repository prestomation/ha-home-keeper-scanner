"""The package imports only Python and itself."""

from __future__ import annotations

import ast
import sys
from pathlib import Path

import pytest

PACKAGE = Path(__file__).resolve().parents[2] / "scanner_kit"
#: Modules that read a clock, make an id or touch the outside.
FORBIDDEN = {
    *("time", "datetime", "uuid", "secrets", "random", "os", "pathlib", "socket"),
    *("subprocess", "urllib", "http", "io", "shutil", "tempfile", "threading"),
    *("asyncio", "importlib", "logging"),
}


@pytest.mark.parametrize("path", sorted(PACKAGE.glob("*.py")), ids=lambda p: p.name)
def test_imports(path: Path) -> None:
    for node in ast.walk(ast.parse(path.read_text())):
        if isinstance(node, ast.ImportFrom):
            assert node.level < 2, "an import from above the package"
        names = []
        if isinstance(node, ast.Import):
            names = [a.name for a in node.names]
        elif isinstance(node, ast.ImportFrom) and not node.level:
            names = [node.module or ""]
        for name in names:
            top = name.split(".")[0]
            assert top in sys.stdlib_module_names, name
            assert top not in FORBIDDEN, name

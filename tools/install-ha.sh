#!/usr/bin/env bash
# Install a Home Assistant test harness, and the packages that ai_task needs. Home
# Assistant names them in the manifest of each integration. Use:
#   tools/install-ha.sh 'pytest-homeassistant[bluetooth]==2026.12.3'
set -euo pipefail
pip="${PIP:-pip}"
$pip install "$@"
mapfile -t packages < <("${PYTHON:-python}" - <<'PY'
import json
from pathlib import Path

import homeassistant

root = Path(homeassistant.__file__).parent / "components"
# 2025.7 imports assist_pipeline in conversation, and no manifest says so.
todo, seen, packages = ["ai_task", "media_source", "assist_pipeline"], set(), set()
while todo:
    name = todo.pop()
    if name in seen:
        continue
    seen.add(name)
    manifest = json.loads((root / name / "manifest.json").read_text())
    packages.update(manifest.get("requirements", []))
    todo += manifest.get("dependencies", []) + manifest.get("after_dependencies", [])
print("\n".join(sorted(packages)))
PY
)
$pip install "${packages[@]}"

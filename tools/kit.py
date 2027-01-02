#!/usr/bin/env python3
"""Build the release file of the scanner, and keep the copy in a companion correct.

    kit.py build OUT_DIR             write scanner-kit-<version>.zip
    kit.py update ZIP [--root DIR]   put the files of a release in a companion
    kit.py check [--root DIR]        fail if a file of the copy is not the released one

A companion has ``scanner.lock.json``: the version, the 2 folders and the SHA-256 of
each file. The copy is part of the companion, so 2 companions in 1 home can have
different versions. ``requirements`` of Home Assistant cannot do this, because all
integrations share 1 Python environment.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import sys
import tempfile
import zipfile
from pathlib import Path, PurePosixPath

HERE = Path(__file__).resolve().parent.parent
LOCK = "scanner.lock.json"
MANIFEST = "manifest.json"
#: The folder in the release, the folder in this repository and the files in it.
PARTS = {
    "python": ("scanner_kit", ("*.py",)),
    "web": ("web/src", ("*.ts", "*.mjs", "*.json")),
}


def sha256(data: bytes) -> str:
    """The SHA-256 of the data, as hex digits."""
    return hashlib.sha256(data).hexdigest()


def sources(root: Path) -> dict[str, bytes]:
    """The files of a release, by their path in it."""
    return {
        f"{part}/{path.relative_to(root / folder).as_posix()}": path.read_bytes()
        for part, (folder, patterns) in PARTS.items()
        for pattern in patterns
        for path in sorted((root / folder).rglob(pattern))
    }


def build(root: Path, out: Path) -> Path:
    """Write the release file. The same sources always give the same bytes."""
    version = (root / "VERSION").read_text().strip()
    files = sources(root)
    hashes = {name: sha256(data) for name, data in sorted(files.items())}
    manifest = json.dumps({"version": version, "files": hashes}, indent=2) + "\n"
    out.mkdir(parents=True, exist_ok=True)
    target = out / f"scanner-kit-{version}.zip"
    extra = {MANIFEST: manifest.encode(), "LICENSE": (root / "LICENSE").read_bytes()}
    with zipfile.ZipFile(target, "w", zipfile.ZIP_DEFLATED) as archive:
        for name, data in sorted({**files, **extra}.items()):
            info = zipfile.ZipInfo(name, (1980, 1, 1, 0, 0, 0))
            info.compress_type = zipfile.ZIP_DEFLATED
            archive.writestr(info, data)
    return target


def inside(path: str) -> bool:
    """True if a path stays below the folder of the companion, on each system."""
    parts = PurePosixPath(path).parts
    strange = path.startswith("/") or ".." in parts or set(path) & {"\\", ":"}
    return bool(parts) and not strange


def _target(folders: dict[str, str], name: str) -> str:
    part, _, rest = name.partition("/")
    if part not in folders or not inside(rest):
        raise SystemExit(f"{name} is not a file of the scanner")
    return f"{folders[part]}/{rest}"


def update(root: Path, release: Path) -> str:
    """Replace the copy in a companion with a release. Return the version."""
    lock = json.loads((root / LOCK).read_text())
    if not all(inside(folder) for folder in lock["folders"].values()):
        raise SystemExit(f"{LOCK} names a folder outside the companion")
    with zipfile.ZipFile(release) as archive:
        manifest = json.loads(archive.read(MANIFEST))
        files = {name: archive.read(name) for name in manifest["files"]}
    for name, data in files.items():
        if sha256(data) != manifest["files"][name]:
            raise SystemExit(f"{name} is not the file that the release names")
    # A companion with no screens yet takes only the Python part.
    parts = {name.partition("/")[0] for name in files}
    if not lock["folders"] or not set(lock["folders"]) <= parts:
        raise SystemExit(f"{LOCK} names a part that the release does not have")
    targets = {
        _target(lock["folders"], name): data
        for name, data in files.items()
        if name.partition("/")[0] in lock["folders"]
        or name.partition("/")[0] not in PARTS
    }
    # Write all files first, so a full disk leaves the old copy as it was.
    with tempfile.TemporaryDirectory(dir=root) as temporary:
        new, old = Path(temporary, "new"), Path(temporary, "old")
        for path, data in targets.items():
            (new / path).parent.mkdir(parents=True, exist_ok=True)
            (new / path).write_bytes(data)
        for folder in lock["folders"].values():
            (old / folder).parent.mkdir(parents=True, exist_ok=True)
            (root / folder).parent.mkdir(parents=True, exist_ok=True)
            if (root / folder).exists():
                (root / folder).rename(old / folder)
            (new / folder).rename(root / folder)
    lock["version"] = manifest["version"]
    lock["files"] = {path: sha256(data) for path, data in sorted(targets.items())}
    (root / LOCK).write_text(json.dumps(lock, indent=2) + "\n")
    return str(lock["version"])


def check(root: Path) -> list[str]:
    """What is wrong with the copy in a companion. It is empty for a correct copy."""
    lock = json.loads((root / LOCK).read_text())
    found = {
        path.relative_to(root).as_posix()
        for folder in lock["folders"].values()
        for path in (root / folder).rglob("*")
        if path.is_file() and "__pycache__" not in path.parts
    }
    out = [
        f"{name} is not in the release" for name in sorted(found - set(lock["files"]))
    ]
    for name, want in lock["files"].items():
        if name not in found:
            out.append(f"{name} is missing")
        elif sha256((root / name).read_bytes()) != want:
            out.append(f"{name} changed. Change it in the scanner repository")
    return out


def main() -> int:
    """Run 1 command."""
    parser = argparse.ArgumentParser(description="Build or copy the scanner.")
    commands = parser.add_subparsers(dest="command", required=True)
    commands.add_parser("build").add_argument("out", type=Path)
    commands.add_parser("update").add_argument("release", type=Path)
    commands.add_parser("check")
    for name in ("update", "check"):
        commands.choices[name].add_argument("--root", type=Path, default=Path.cwd())
    args = parser.parse_args()
    if args.command == "build":
        print(build(HERE, args.out))
    elif args.command == "update":
        print(update(args.root, args.release))
    elif wrong := check(args.root):
        print("\n".join(wrong), file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())

"""The release file, and the copy in a companion."""

from __future__ import annotations

import importlib.util
import json
import subprocess
import sys
import zipfile
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[2]
SCRIPT = ROOT / "tools" / "kit.py"
spec = importlib.util.spec_from_file_location("kit", SCRIPT)
assert spec is not None
assert spec.loader is not None
kit = importlib.util.module_from_spec(spec)
spec.loader.exec_module(kit)

FOLDERS = {"python": "custom_components/x/scanner_kit", "web": "frontend/scanner-kit"}


@pytest.fixture
def release(tmp_path: Path) -> Path:
    return kit.build(ROOT, tmp_path / "out")


@pytest.fixture
def companion(tmp_path: Path, release: Path) -> Path:
    root = tmp_path / "companion"
    old = root / FOLDERS["python"] / "old.py"
    old.parent.mkdir(parents=True)
    old.write_text("gone")
    (root / kit.LOCK).write_text(json.dumps({"folders": FOLDERS}))
    kit.update(root, release)
    return root


def test_the_same_sources_give_the_same_file(tmp_path: Path, release: Path) -> None:
    again = kit.build(ROOT, tmp_path / "again")
    assert again.read_bytes() == release.read_bytes()
    assert again.name == f"scanner-kit-{(ROOT / 'VERSION').read_text().strip()}.zip"


def test_a_release_has_the_sources_and_no_tests(release: Path) -> None:
    names = zipfile.ZipFile(release).namelist()
    assert {"python/queue.py", "web/title.ts", "LICENSE", "manifest.json"} <= set(names)
    assert not [n for n in names if "test" in n]


def test_update_and_check(companion: Path) -> None:
    assert kit.check(companion) == []
    copy = companion / FOLDERS["python"]
    assert (copy / "queue.py").read_bytes() == (
        ROOT / "scanner_kit/queue.py"
    ).read_bytes()
    assert not (copy / "old.py").exists()
    (copy / "__pycache__").mkdir()
    (copy / "__pycache__" / "a.pyc").write_text("")
    assert kit.check(companion) == []


def test_check_finds_each_change(companion: Path) -> None:
    copy = companion / FOLDERS["python"]
    (copy / "queue.py").write_text("x = 1\n")
    (copy / "new.py").write_text("")
    (companion / FOLDERS["web"] / "title.ts").unlink()
    wrong = "\n".join(kit.check(companion))
    for text in ("queue.py changed", "new.py is not in", "title.ts is missing"):
        assert text in wrong
    done = subprocess.run(
        [sys.executable, SCRIPT, "check", "--root", companion],
        capture_output=True,
        check=False,
    )
    assert done.returncode == 1
    assert b"queue.py changed" in done.stderr


@pytest.mark.parametrize(
    "name", ["python/../../x.py", "other/x.py", "python//etc/x.py"]
)
def test_update_writes_only_in_its_folders(
    companion: Path, tmp_path: Path, name: str
) -> None:
    bad = tmp_path / "bad.zip"
    with zipfile.ZipFile(bad, "w") as archive:
        archive.writestr(name, "x")
        files = {name: kit.sha256(b"x")}
        archive.writestr("manifest.json", json.dumps({"version": "9", "files": files}))
    with pytest.raises(SystemExit):
        kit.update(companion, bad)
    assert kit.check(companion) == []


@pytest.mark.parametrize(
    "path", ["", ".", "..", "../x", "/x", "a/../../x", "a\\..\\x", "c:x", "//x"]
)
def test_a_path_outside_the_companion(path: str) -> None:
    assert not kit.inside(path)


@pytest.mark.parametrize("path", ["a", "a/b.py", "./a", "a..b"])
def test_a_path_inside_the_companion(path: str) -> None:
    assert kit.inside(path)


def test_update_refuses_a_release_with_a_missing_part(
    companion: Path, tmp_path: Path
) -> None:
    for files in ({}, {"python/a.py": kit.sha256(b"x")}):
        bad = tmp_path / "bad.zip"
        with zipfile.ZipFile(bad, "w") as archive:
            archive.writestr("python/a.py", "x")
            manifest = {"version": "9", "files": files}
            archive.writestr("manifest.json", json.dumps(manifest))
        with pytest.raises(SystemExit, match="a part that the release"):
            kit.update(companion, bad)
    assert kit.check(companion) == []


def test_a_write_error_leaves_the_old_copy(
    companion: Path, release: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    write, left = Path.write_bytes, [3]

    def full(path: Path, data: bytes) -> int:
        left[0] -= 1
        if left[0] < 0:
            raise OSError("no space")
        return write(path, data)

    monkeypatch.setattr(Path, "write_bytes", full)
    with pytest.raises(OSError, match="no space"):
        kit.update(companion, release)
    assert kit.check(companion) == []


def test_a_release_is_compressed(release: Path) -> None:
    info = zipfile.ZipFile(release).getinfo("python/queue.py")
    assert info.compress_size < info.file_size / 2


def test_update_refuses_a_file_with_another_hash(
    companion: Path, tmp_path: Path
) -> None:
    bad = tmp_path / "bad.zip"
    with zipfile.ZipFile(bad, "w") as archive:
        archive.writestr("python/a.py", "x")
        files = {"python/a.py": kit.sha256(b"y")}
        archive.writestr("manifest.json", json.dumps({"version": "9", "files": files}))
    with pytest.raises(SystemExit, match="is not the file that the release names"):
        kit.update(companion, bad)
    assert kit.check(companion) == []


def test_a_companion_with_no_screens(tmp_path: Path, release: Path) -> None:
    root = tmp_path / "small"
    root.mkdir()
    lock = root / kit.LOCK
    lock.write_text(json.dumps({"folders": {"python": "x/scanner_kit"}}))
    kit.update(root, release)
    assert kit.check(root) == []
    assert (root / "x/scanner_kit/queue.py").exists()
    assert [p.name for p in root.iterdir() if p.is_dir()] == ["x"]
    for folders in ({}, {"python": "x", "other": "y"}):
        lock.write_text(json.dumps({"folders": folders}))
        with pytest.raises(SystemExit, match="a part that the release"):
            kit.update(root, release)

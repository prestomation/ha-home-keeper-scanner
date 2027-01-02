"""The photo files, and who can store and see one."""

from __future__ import annotations

import io
import os
import time
from collections.abc import Awaitable, Callable
from pathlib import Path
from typing import Any
from unittest.mock import patch

import pytest
from homeassistant.auth.const import GROUP_ID_ADMIN
from homeassistant.core import HomeAssistant
from homeassistant.setup import async_setup_component
from PIL import Image

from scanner_kit import files as f

ONE, TWO = "a" * 32 + ".jpg", "b" * 32 + ".jpg"
URL = "/api/demo/scan_photos/"


def jpeg(width: int = 600, height: int = 900, mode: str = "RGB", **more: Any) -> bytes:
    out = io.BytesIO()
    Image.new(mode, (width, height), 120).save(out, "JPEG", **more)
    return out.getvalue()


def opened(data: bytes) -> Image.Image:
    return Image.open(io.BytesIO(data))


async def test_a_second_try_makes_an_old_photo_new(files: f.PhotoFiles) -> None:
    await files.async_save(ONE, "cover", jpeg())
    path = files.path(ONE)
    assert path is not None
    os.utime(path, (1, 1))
    await files.async_save(ONE, "cover", jpeg())
    await files.async_sweep(set())
    assert await files.async_exists(ONE)


async def test_a_sweep_during_an_upload(files: f.PhotoFiles) -> None:
    await files.async_save(ONE, "cover", jpeg())
    path = files.path(ONE)
    assert path is not None
    os.utime(path, (1, 1))
    gone = path.with_suffix(".1.tmp")
    with patch.object(Path, "glob", return_value=[gone, path]):
        await files.async_sweep(set())
    assert not await files.async_exists(ONE)


async def test_an_empty_file_is_written_again(files: f.PhotoFiles) -> None:
    """The computer stopped before the picture was on the disk."""
    await files.async_save(ONE, "cover", jpeg())
    path = files.path(ONE)
    assert path is not None
    path.write_bytes(b"")
    assert not await files.async_exists(ONE)
    await files.async_save(ONE, "cover", jpeg())
    assert opened(path.read_bytes()).size == (600, 900)


async def test_the_picture_is_on_the_disk_before_its_name(files: f.PhotoFiles) -> None:
    done: list[str] = []
    sync, replace = os.fsync, Path.replace

    def synced(number: int) -> None:
        done.append(f"sync {os.fstat(number).st_size > 0}")
        sync(number)

    def named(path: Path, target: Path) -> Path:
        done.append("name")
        return replace(path, target)

    with patch.object(os, "fsync", synced), patch.object(Path, "replace", named):
        await files.async_save(ONE, "cover", jpeg())
    assert done == ["sync True", "name"]


async def test_a_full_disk_leaves_no_file(files: f.PhotoFiles, tmp_path: Path) -> None:
    with patch.object(Path, "replace", side_effect=OSError), pytest.raises(OSError):
        await files.async_save(ONE, "cover", jpeg())
    assert not list((tmp_path / ".storage" / "demo_photos").iterdir())


@pytest.fixture
def files(hass: HomeAssistant, tmp_path: Path) -> f.PhotoFiles:
    hass.config.config_dir = str(tmp_path)
    return f.PhotoFiles(hass, "demo_photos")


async def test_the_files(files: f.PhotoFiles, tmp_path: Path) -> None:
    assert await files.async_size([ONE]) == (0, 0)
    await files.async_sweep(set())
    await files.async_save(ONE, "cover", jpeg())
    await files.async_save(ONE, "cover", jpeg(5, 5))
    await files.async_save(TWO, "cover", jpeg())
    folder = tmp_path / ".storage" / "demo_photos"
    assert sorted(p.name for p in folder.iterdir()) == [ONE, TWO]
    assert (folder / ONE).read_bytes() == jpeg()
    assert await files.async_size([ONE, TWO, "c" * 32 + ".jpg"]) == (
        2,
        2 * len(jpeg()),
    )
    await files.async_sweep(set())
    assert await files.async_exists(ONE)
    old = time.time() - f.KEEP_SECONDS - 9
    for name in (ONE, TWO):
        os.utime(folder / name, (old, old))
    await files.async_sweep({ONE})
    assert await files.async_exists(ONE)
    assert not await files.async_exists(TWO)
    await files.async_delete([ONE, TWO, "../demo"])
    assert not await files.async_exists(ONE)
    await files.async_remove()
    assert not folder.exists()


@pytest.mark.parametrize(
    "name", ["../x.jpg", "a.jpg", ONE[:-4], ONE + "\n", ONE.upper(), "a" * 32 + ".png"]
)
async def test_a_wrong_name(files: f.PhotoFiles, name: str) -> None:
    assert files.path(name) is None
    assert not await files.async_exists(name)
    with pytest.raises(f.BadPhoto):
        await files.async_save(name, "cover", jpeg())


Client = Callable[..., Awaitable[Any]]


@pytest.fixture
async def site(
    hass: HomeAssistant, files: f.PhotoFiles, hass_client: Client
) -> tuple[Client, list[f.PhotoFiles]]:
    """The view. A user who is not an admin sees only the first photo."""
    there = [files]
    assert await async_setup_component(hass, "http", {})
    hass.http.register_view(
        f.PhotoView(
            "demo",
            lambda: there[0] if there else None,
            lambda user, name: user.is_admin or name == ONE,
        )
    )
    return hass_client, there


async def test_the_view(
    site: tuple[Client, list[f.PhotoFiles]],
    hass_read_only_access_token: str,
    hass_client_no_auth: Client,
) -> None:
    client, there = site
    admin = await client()
    for name in (ONE, TWO):
        done = await admin.post(f"{URL}{name}?side=cover", data=jpeg())
        assert (done.status, await done.json()) == (200, {"file": name})
    seen = await admin.get(URL + TWO)
    assert (seen.status, await seen.read()) == (200, jpeg())
    assert seen.headers["Content-Type"] == "image/jpeg"
    assert seen.headers["X-Content-Type-Options"] == "nosniff"
    assert seen.headers["Cache-Control"].startswith("private")

    user = await client(hass_read_only_access_token)
    assert (await user.get(URL + ONE)).status == 200
    assert (await user.get(URL + TWO)).status == 404
    assert (await user.post(f"{URL}{'c' * 32}.jpg?side=cover")).status == 403

    nobody = await hass_client_no_auth()
    assert (await nobody.get(URL + ONE)).status == 401
    assert (await nobody.post(URL + ONE)).status == 401

    for path, data, status in (
        (f"{ONE}?side=top", jpeg(), 400),
        ("x.jpg?side=cover", jpeg(), 400),
        (f"{'d' * 32}.jpg?side=cover", b"no", 400),
        (f"{'d' * 32}.jpg?side=cover", b"x" * (f.MAX_BYTES + 1), 413),
    ):
        assert (await admin.post(URL + path, data=data)).status == status
    assert (await admin.get(f"{URL}{'d' * 32}.jpg")).status == 404
    there.clear()
    assert (await admin.get(URL + ONE)).status == 404
    assert (await admin.post(f"{URL}{ONE}?side=cover", data=jpeg())).status == 503


async def test_a_program_cannot_store_a_photo(
    hass: HomeAssistant, site: tuple[Client, list[f.PhotoFiles]]
) -> None:
    """An add-on has a user of its own, which can be in the group of the admins."""
    client, (files,) = site
    user = await hass.auth.async_create_system_user(
        "Add-on", group_ids=[GROUP_ID_ADMIN]
    )
    assert user.is_admin
    token = await hass.auth.async_create_refresh_token(user)
    program = await client(hass.auth.async_create_access_token(token))
    sent = await program.post(f"{URL}{ONE}?side=cover", data=jpeg())
    assert sent.status == 403
    assert not await files.async_exists(ONE)

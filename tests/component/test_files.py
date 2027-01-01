"""The photo files, and who can store and see one."""

from __future__ import annotations

import io
import os
import time
from collections.abc import Awaitable, Callable
from pathlib import Path
from typing import Any

import pytest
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


def test_a_small_plain_photo_stays_as_it_is() -> None:
    assert f.checked(jpeg(), "cover") == jpeg()


def test_a_large_photo_gets_smaller() -> None:
    assert opened(f.checked(jpeg(3000, 4000), "cover")).size == (720, 960)
    assert opened(f.checked(jpeg(3000, 300), "spine")).size == (1280, 128)
    assert opened(f.checked(jpeg(mode="L"), "cover")).mode == "RGB"


def test_the_metadata_goes_away() -> None:
    exif = Image.Exif()
    exif[0x010E] = "my home"
    exif[0x0112] = 6  # The camera was turned.
    made = f.checked(jpeg(exif=exif.tobytes(), comment=b"my home"), "cover")
    assert b"my home" not in made
    assert opened(made).size == (900, 600)
    assert not opened(made).getexif()


def test_a_file_that_is_not_a_jpeg() -> None:
    png = io.BytesIO()
    Image.new("RGB", (9, 9)).save(png, "PNG")
    for data in (b"", b"<svg onload=alert(1)>", png.getvalue(), jpeg()[:-400]):
        with pytest.raises(f.BadPhoto):
            f.checked(data, "cover")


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
    assert (await user.post(f"{URL}{'c' * 32}.jpg?side=cover")).status == 401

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

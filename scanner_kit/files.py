"""The stored photos of the scans: the files, and the HTTP view to save and show them.

The files are in a folder of their own in ``.storage``, so the backup of Home Assistant
has them and no web address shows them without a login. The queue and the items have
only the name of a file. :meth:`PhotoFiles.async_sweep` deletes the files that nothing
names.
"""

from __future__ import annotations

import asyncio
import io
import os
import re
import secrets
import shutil
import time
from collections.abc import Callable, Collection
from contextlib import suppress
from http import HTTPStatus
from pathlib import Path

from aiohttp import web
from homeassistant.auth.models import User
from homeassistant.components.http import KEY_HASS_USER, HomeAssistantView
from homeassistant.core import HomeAssistant
from PIL import Image

from .photos import SIZES, fit

#: The name of a file: the id of the photo, which the browser makes.
NAME = re.compile(r"[0-9a-f]{32}\.jpg")
#: The screens send about 0.1 MB. A script can send a larger photo.
MAX_BYTES = 10 * 1024 * 1024
MAX_PIXELS = 50_000_000
#: A segment of a JPEG file that can have metadata, in the part with the picture.
LATE = re.compile(rb"\xff[\xe0-\xef\xfe]")
#: How to turn a picture, for each value of the EXIF field "orientation".
ORIENTATION = 0x0112
TURNS = {
    2: Image.Transpose.FLIP_LEFT_RIGHT,
    3: Image.Transpose.ROTATE_180,
    4: Image.Transpose.FLIP_TOP_BOTTOM,
    5: Image.Transpose.TRANSPOSE,
    6: Image.Transpose.ROTATE_270,
    7: Image.Transpose.TRANSVERSE,
    8: Image.Transpose.ROTATE_90,
}
#: A photo that no row names after this time is from a scan that was not saved.
KEEP_SECONDS = 24 * 60 * 60


class BadPhoto(ValueError):
    """The data is not a JPEG picture that the scanner accepts."""


def _plain(data: bytes) -> bool:
    """True if the JPEG file has nothing but the picture and its usual first segment."""
    at = 2
    while data[at : at + 1] == b"\xff":
        kind, size = data[at + 1], int.from_bytes(data[at + 2 : at + 4])
        if kind == 0xDA:
            return data.find(b"\xff\xd9", at) == len(data) - 2 and not LATE.search(
                data, at
            )
        # APP0 with no small picture in it has 16 bytes.
        if kind == 0xFE or (0xE0 <= kind <= 0xEF and (kind, size) != (0xE0, 16)):
            return False
        at += 2 + size
    return False


def _orientation(image: Image.Image) -> int:
    try:
        return int(image.getexif().get(ORIENTATION, 1))
    except Exception:  # Damaged metadata gives many kinds of errors.
        return 1


def checked(data: bytes, side: str) -> bytes:
    """The JPEG picture to store, with no metadata and not larger than necessary.

    This blocks, so run it in the executor.
    """
    try:
        with Image.open(io.BytesIO(data), formats=("JPEG",)) as image:
            if image.width * image.height > MAX_PIXELS:
                raise BadPhoto
            turn = TURNS.get(_orientation(image))
            on_side = turn is not None and turn in tuple(TURNS.values())[3:]
            width, height = image.size
            size = fit(height, width, side) if on_side else fit(width, height, side)
            before = (size[1], size[0]) if on_side else size
            if image.mode == "RGB" and before == image.size and _plain(data):
                # This reads all of the picture, so a damaged one fails here.
                image.load()
                return data
            # A large picture is read in a smaller size, which needs less memory.
            image.draft("RGB", before)
            small = image.convert("RGB").resize(before)
            if turn is not None:
                small = small.transpose(turn)
            # A new picture has no metadata, such as the place of the photo.
            clean = Image.new("RGB", size)
            clean.paste(small)
            out = io.BytesIO()
            clean.save(out, "JPEG", quality=SIZES[side].quality)
            return out.getvalue()
    except (Image.DecompressionBombError, OSError, SyntaxError, ValueError) as err:
        raise BadPhoto from err


class PhotoFiles:
    """The folder with the photos of 1 companion."""

    def __init__(self, hass: HomeAssistant, folder: str) -> None:
        self._hass = hass
        self._folder = Path(hass.config.path(".storage", folder))
        # 1 picture at a time, because a large one needs much memory.
        self._lock = asyncio.Lock()

    def path(self, file: str) -> Path | None:
        """The path of a photo, or None for a name that is not correct."""
        return self._folder / file if NAME.fullmatch(file) else None

    async def async_save(self, file: str, side: str, data: bytes) -> None:
        """Store a photo. The same name again is the same photo, so it stays."""
        if (path := self.path(file)) is None or side not in SIZES:
            raise BadPhoto

        def save() -> None:
            with suppress(FileNotFoundError):
                # A second try can come after a day, so the photo is new again.
                os.utime(path)
                return
            photo = checked(data, side)
            path.parent.mkdir(parents=True, exist_ok=True)
            new = path.with_suffix(f".{secrets.token_hex(4)}.tmp")
            try:
                new.write_bytes(photo)
                new.replace(path)
            finally:
                new.unlink(missing_ok=True)

        async with self._lock:
            await self._hass.async_add_executor_job(save)

    async def async_exists(self, file: str) -> bool:
        """True if the photo is there."""
        path = self.path(file)
        return path is not None and await self._hass.async_add_executor_job(
            path.is_file
        )

    async def async_delete(self, files: Collection[str]) -> None:
        """Delete these photos."""
        paths = [path for file in files if (path := self.path(file))]

        def delete() -> None:
            for path in paths:
                path.unlink(missing_ok=True)

        if paths:
            await self._hass.async_add_executor_job(delete)

    async def async_sweep(self, used: Collection[str]) -> None:
        """Delete each old file that is not in ``used``.

        A new file stays, because its row can come some seconds later.
        """
        limit = time.time() - KEEP_SECONDS

        def sweep() -> None:
            for path in self._folder.glob("*"):
                # An upload or a delete at the same time can take a file away.
                with suppress(FileNotFoundError):
                    if path.name not in used and path.stat().st_mtime < limit:
                        path.unlink()

        await self._hass.async_add_executor_job(sweep)

    async def async_size(self, files: Collection[str]) -> tuple[int, int]:
        """The number of these photos that are there, and their bytes."""
        paths = [path for file in files if (path := self.path(file))]

        def size() -> tuple[int, int]:
            sizes = []
            for path in paths:
                with suppress(FileNotFoundError):
                    sizes.append(path.stat().st_size)
            return len(sizes), sum(sizes)

        return await self._hass.async_add_executor_job(size)

    async def async_remove(self) -> None:
        """Delete the folder, when the user removes the companion."""
        await self._hass.async_add_executor_job(
            lambda: shutil.rmtree(self._folder, ignore_errors=True)
        )


class PhotoView(HomeAssistantView):
    """``/api/<domain>/scan_photos/<file>``: GET shows a photo and POST stores one.

    Both need a login. Only an admin can store a photo. ``may_read`` decides who can see
    one: it gets the user and the name of the file. An ``<img>`` needs a signed path.
    """

    requires_auth = True

    def __init__(
        self,
        domain: str,
        files: Callable[[], PhotoFiles | None],
        may_read: Callable[[User, str], bool],
    ) -> None:
        self.url = f"/api/{domain}/scan_photos/{{file}}"
        self.name = f"api:{domain}:scan_photos"
        self._files = files
        self._may_read = may_read

    async def get(self, request: web.Request, file: str) -> web.StreamResponse:
        """The photo. One that the user must not see is the same as one not there."""
        files = self._files()
        if (
            files is None
            or (path := files.path(file)) is None
            or not self._may_read(request[KEY_HASS_USER], file)
            or not await files.async_exists(file)
        ):
            return web.Response(status=HTTPStatus.NOT_FOUND)
        return web.FileResponse(
            path,
            headers={
                "Content-Type": "image/jpeg",
                "X-Content-Type-Options": "nosniff",
                # The name is new for each photo, so the browser can keep it.
                "Cache-Control": "private, max-age=31536000, immutable",
            },
        )

    async def post(self, request: web.Request, file: str) -> web.Response:
        """Store the JPEG picture in the body. ``?side=`` is cover, spine or back."""
        if not request[KEY_HASS_USER].is_admin:
            return web.Response(status=HTTPStatus.UNAUTHORIZED)
        if (files := self._files()) is None:
            return web.Response(status=HTTPStatus.SERVICE_UNAVAILABLE)
        if (request.content_length or 0) > MAX_BYTES:
            return web.Response(status=HTTPStatus.REQUEST_ENTITY_TOO_LARGE)
        data = await request.read()
        if len(data) > MAX_BYTES:
            return web.Response(status=HTTPStatus.REQUEST_ENTITY_TOO_LARGE)
        try:
            await files.async_save(file, request.query.get("side", ""), data)
        except BadPhoto:
            return web.Response(status=HTTPStatus.BAD_REQUEST)
        return self.json({"file": file})

"""The stored photos of the scans: the files, and the HTTP view to save and show them.

The files are in a folder of their own in ``.storage``, so the backup of Home Assistant
has them and no web address shows them without a login. The queue and the items have
only the name of a file. :meth:`PhotoFiles.async_sweep` deletes the files that nothing
names.
"""

from __future__ import annotations

import asyncio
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

from .jpeg import BadPhoto, checked
from .photos import SIZES

#: The name of a file: the id of the photo, which the browser makes.
NAME = re.compile(r"[0-9a-f]{32}\.jpg")
#: The screens send about 0.1 MB. A script can send a larger photo.
MAX_BYTES = 10 * 1024 * 1024
#: A photo that no row names after this time is from a scan that was not saved.
KEEP_SECONDS = 24 * 60 * 60


def _there(path: Path) -> bool:
    try:
        return path.stat().st_size > 0
    except FileNotFoundError:
        return False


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
        """Store a photo. The same name again is the same photo, so it stays.

        A stop of the computer can leave an empty file, and that one is written again.
        """
        if (path := self.path(file)) is None or side not in SIZES:
            raise BadPhoto

        def save() -> None:
            if _there(path):
                # A second try can come after a day, so the photo is new again.
                with suppress(FileNotFoundError):
                    os.utime(path)
                    return
            photo = checked(data, side)
            path.parent.mkdir(parents=True, exist_ok=True)
            new = path.with_suffix(f".{secrets.token_hex(4)}.tmp")
            try:
                with new.open("wb") as out:
                    out.write(photo)
                    out.flush()
                    # Else the new name can be on the disk before the picture.
                    os.fsync(out.fileno())
                new.replace(path)
            finally:
                new.unlink(missing_ok=True)

        async with self._lock:
            await self._hass.async_add_executor_job(save)

    async def async_exists(self, file: str) -> bool:
        """True if the photo is there, and not empty."""
        path = self.path(file)
        return path is not None and await self._hass.async_add_executor_job(
            _there, path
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

    Both need a login. Only an admin can store a photo, and not the user of a program,
    such as an add-on. ``may_read`` decides who can see one: it gets the user and the
    name of the file. An ``<img>`` needs a signed path.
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
        user = request.get(KEY_HASS_USER)
        if user is None or user.system_generated or not user.is_admin:
            return web.Response(status=HTTPStatus.FORBIDDEN)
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

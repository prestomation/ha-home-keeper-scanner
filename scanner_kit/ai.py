"""Ask an AI entity of Home Assistant to fill in the form for a scanned item.

This module, ``checked_store.py`` and ``files.py`` are the only ones that use Home
Assistant.

The call goes through the service ``ai_task.generate_data`` with the context of the
user. It gives the AI no tools of Home Assistant: it never sets ``llm_api``. An AI
entity can have tools of its provider, such as a web search, which no caller can turn
off.

Home Assistant takes a picture only from a media source with a local file.
:class:`ScanPictures` is that source. It knows a picture only during the call, under
a random name, and it never gives a web address for it.
"""

from __future__ import annotations

import logging
import secrets
from collections.abc import Iterator, Mapping, Sequence
from contextlib import contextmanager
from inspect import signature
from pathlib import Path
from typing import Any

from homeassistant.auth.permissions.const import POLICY_CONTROL
from homeassistant.components.media_player import MediaClass
from homeassistant.components.media_source import (
    BrowseMediaSource,
    MediaSource,
    MediaSourceItem,
    PlayMedia,
    Unresolvable,
)
from homeassistant.const import (
    ATTR_FRIENDLY_NAME,
    ATTR_SUPPORTED_FEATURES,
    STATE_UNAVAILABLE,
)
from homeassistant.core import Context, HomeAssistant, callback
from homeassistant.exceptions import Unauthorized

from .extract import Form, ScanError, clean, instructions, structure
from .photos import SIZES
from .readers import AI, SUPPORT_ATTACHMENTS, AiEntity, Choice, Reader, choose

_LOGGER = logging.getLogger(__name__)
#: 1 picture of each side of an item.
MAX_PICTURES = len(SIZES)
_MIME = "image/jpeg"


class ScanPictures(MediaSource):
    """The pictures of the scans that run now."""

    def __init__(self, domain: str, name: str) -> None:
        super().__init__(domain)
        self.name = name
        self._open: dict[str, Path] = {}

    @contextmanager
    def lend(self, paths: Sequence[Path]) -> Iterator[list[dict[str, str]]]:
        """Give the pictures as attachments, until the block ends."""
        names = {secrets.token_hex(16): path for path in paths}
        self._open |= names
        try:
            yield [
                {
                    "media_content_id": f"media-source://{self.domain}/{name}",
                    "media_content_type": _MIME,
                }
                for name in names
            ]
        finally:
            for name in names:
                del self._open[name]

    async def async_resolve_media(self, item: MediaSourceItem) -> PlayMedia:
        """The file of a picture, for the AI only. It has no web address."""
        if (path := self._open.get(item.identifier)) is None:
            raise Unresolvable("The picture is not there")
        return PlayMedia("", _MIME, path=path)

    async def async_browse_media(self, item: MediaSourceItem) -> BrowseMediaSource:
        """An empty folder. The pictures of a scan are not for the media browser."""
        return BrowseMediaSource(
            domain=self.domain,
            identifier=None,
            media_class=MediaClass.DIRECTORY,
            media_content_type="",
            title=self.name,
            can_play=False,
            can_expand=True,
            children=[],
        )


def accepts(name: str) -> bool:
    """True if the AI tasks of this Home Assistant take this argument.

    Ask for the feature and not for a version: an old one has no form or no pictures.
    """
    try:
        from homeassistant.components.ai_task import async_generate_data
    except ImportError:
        return False
    return name in signature(async_generate_data).parameters


@callback
def find(hass: HomeAssistant, entity_id: str) -> AiEntity | None:
    """What Home Assistant knows about an AI entity now."""
    if (state := hass.states.get(entity_id)) is None:
        return None
    features = int(state.attributes.get(ATTR_SUPPORTED_FEATURES) or 0)
    if not accepts("structure"):
        features = 0
    elif not accepts("attachments"):
        features &= ~SUPPORT_ATTACHMENTS
    return AiEntity(
        entity_id,
        state.attributes.get(ATTR_FRIENDLY_NAME) or entity_id,
        state.state != STATE_UNAVAILABLE,
        features,
    )


@callback
def preferred(hass: HomeAssistant) -> str | None:
    """The AI entity that the home prefers for data. Read it again for each scan."""
    if "ai_task" not in hass.config.components:
        return None
    # A home with no AI does not have the packages of ``ai_task``.
    from homeassistant.components.ai_task.const import DATA_PREFERENCES

    return hass.data[DATA_PREFERENCES].gen_data_entity_id


@callback
def reader_now(hass: HomeAssistant, setting: str, picked: str | None) -> Choice:
    """The reader for a picture that the user takes now."""
    return choose(setting, picked, preferred(hass), lambda e: find(hass, e))


async def _check_user(hass: HomeAssistant, entity_id: str, user_id: str | None) -> None:
    """Home Assistant before 2026.11 does not check if the user may use the entity."""
    if user_id is None:
        return
    user = await hass.auth.async_get_user(user_id)
    if user is None or not user.is_active:
        raise ScanError("scan_ai_not_allowed")
    if not user.permissions.check_entity(entity_id, POLICY_CONTROL):
        raise ScanError("scan_ai_not_allowed")


async def async_read(
    hass: HomeAssistant,
    *,
    reader: Reader,
    task_name: str,
    form: Form,
    texts: Mapping[str, str],
    pictures: Sequence[Path],
    source: ScanPictures,
    user_id: str | None,
) -> dict[str, Any]:
    """Ask the AI for the fields of 1 item. Each error is a :class:`ScanError`, but an
    AI integration that cancels its own work gives a ``CancelledError``.

    There is no time limit, because a large model at home can need very long. To stop
    the call, cancel the task.
    """
    now = choose(AI, reader.entity_id, None, lambda e: find(hass, e))
    if now.problem:
        raise ScanError(now.problem)
    if reader.pictures and not now.reader.pictures:
        raise ScanError("ai_no_pictures")
    files = list(pictures) if reader.pictures else []
    if not files and not any(t.strip() for t in texts.values()):
        raise ScanError("scan_no_text")
    if len(files) > MAX_PICTURES:
        raise ScanError("scan_too_many_pictures")
    await _check_user(hass, reader.entity_id, user_id)
    with source.lend(files) as attachments:
        data: dict[str, Any] = {
            "entity_id": reader.entity_id,
            "task_name": task_name,
            "instructions": instructions(texts, len(files)),
            "structure": structure(form),
        }
        if attachments:
            data["attachments"] = attachments
        try:
            reply = await hass.services.async_call(
                "ai_task",
                "generate_data",
                data,
                blocking=True,
                context=Context(user_id=user_id),
                return_response=True,
            )
        except Unauthorized as err:
            raise ScanError("scan_ai_not_allowed") from err
        except Exception as err:
            # An AI integration can raise any error, also one of its provider.
            # Its text can have the text of the cover, so only the debug log has it.
            name = type(err).__name__
            _LOGGER.warning("%s did not read a scan: %s", reader.entity_id, name)
            _LOGGER.debug("The error of %s", reader.entity_id, exc_info=True)
            raise ScanError("scan_ai_failed") from err
    return clean(form, (reply or {}).get("data"))

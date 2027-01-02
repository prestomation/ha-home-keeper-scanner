"""The AI call with a fake AI entity in a real Home Assistant."""

from __future__ import annotations

import asyncio
from pathlib import Path
from types import SimpleNamespace
from typing import Any
from unittest.mock import patch

import pytest
from homeassistant.auth.const import GROUP_ID_READ_ONLY, GROUP_ID_USER
from homeassistant.components import ai_task, conversation, media_source
from homeassistant.components.ai_task.const import DATA_PREFERENCES
from homeassistant.components.media_source import Unresolvable
from homeassistant.core import HomeAssistant
from homeassistant.exceptions import HomeAssistantError, Unauthorized
from homeassistant.setup import async_setup_component

from scanner_kit.ai import (
    MAX_PICTURES,
    ScanPictures,
    accepts,
    async_read,
    find,
    preferred,
    reader_now,
)
from scanner_kit.extract import Form, Kind, ScanError
from scanner_kit.photos import SIZES
from scanner_kit.readers import AUTOMATIC, ON_PHONE, PHONE, Reader

try:
    from pytest_homeassistant import common
except ImportError:
    # The harness for an old Home Assistant.
    from pytest_homeassistant_custom_component import common

if not accepts("structure"):
    pytest.skip(
        "The AI tasks of this Home Assistant take no form", allow_module_level=True
    )

DOMAIN = "home_keeper_example"
ENTITY = "ai_task.fake"
Feature = ai_task.AITaskEntityFeature
PICTURES = Reader(ENTITY, "Fake", True)
TEXT = Reader(ENTITY, "Fake", False)
FORM = Form(
    kinds=(Kind("movie", "a film", "the director"), Kind("other", "else", "maker")),
    formats=("dvd", "bluray"),
    label="For the kind other: what it is.",
)


class FakeAI(ai_task.AITaskEntity):
    """An AI entity that keeps each task and gives a fixed answer."""

    _attr_name = "Fake"
    entity_id = ENTITY
    _attr_supported_features = Feature.GENERATE_DATA | Feature.SUPPORT_ATTACHMENTS

    def __init__(self) -> None:
        self.tasks: list[ai_task.GenDataTask] = []
        self.pictures: list[bytes] = []
        self.answer: Any = {"title": "Heat", "kind": "movie", "certainty": 0.9}
        self.error: Exception | None = None
        self.wait: asyncio.Event | None = None

    async def _async_generate_data(
        self, task: ai_task.GenDataTask, chat_log: conversation.ChatLog
    ) -> ai_task.GenDataTaskResult:
        self.tasks.append(task)
        for item in task.attachments or []:
            self.pictures.append(
                await self.hass.async_add_executor_job(item.path.read_bytes)
            )
        if self.wait:
            await self.wait.wait()
        if self.error:
            raise self.error
        return ai_task.GenDataTaskResult(chat_log.conversation_id, self.answer)


@pytest.fixture
def source(hass: HomeAssistant) -> ScanPictures:
    """The source of the pictures, in an integration that is loaded."""
    pictures = ScanPictures(DOMAIN, "Example scans")

    async def async_get_media_source(hass: HomeAssistant) -> ScanPictures:
        return pictures

    common.mock_integration(hass, common.MockModule(DOMAIN))
    common.mock_platform(
        hass,
        f"{DOMAIN}.media_source",
        SimpleNamespace(async_get_media_source=async_get_media_source),
    )
    hass.config.components.add(DOMAIN)
    return pictures


@pytest.fixture
async def fake(hass: HomeAssistant, source: ScanPictures) -> FakeAI:
    for domain in ("homeassistant", "conversation", "media_source", "ai_task"):
        assert await async_setup_component(hass, domain, {})
    entity = FakeAI()
    await hass.data[ai_task.const.DATA_COMPONENT].async_add_entities([entity])
    await hass.async_block_till_done()
    return entity


async def read(
    hass: HomeAssistant, source: ScanPictures, **more: Any
) -> dict[str, Any]:
    args: dict[str, Any] = {
        "reader": TEXT,
        "task_name": "Cover scan",
        "form": FORM,
        "texts": {"cover": "HEAT\nAL PACINO"},
        "pictures": [],
        "source": source,
        "user_id": None,
    }
    return await async_read(hass, **(args | more))


async def refused(
    key: str, hass: HomeAssistant, source: ScanPictures, **more: Any
) -> None:
    with pytest.raises(ScanError) as err:
        await read(hass, source, **more)
    assert err.value.key == key


async def test_text(hass: HomeAssistant, fake: FakeAI, source: ScanPictures) -> None:
    got = await read(hass, source, pictures=[Path("not-used")])
    assert (got["title"], got["kind"], got["certainty"]) == ("Heat", "movie", 0.9)
    [task] = fake.tasks
    assert task.llm_api is None
    assert not task.attachments
    assert '{"cover": "HEAT\\nAL PACINO"}' in task.instructions
    # Home Assistant made a schema from the form, and it accepts a full answer.
    assert task.structure is not None
    task.structure({"title": "Heat", "kind": "movie", "certainty": 1, "year": 1995})


async def test_picture(
    hass: HomeAssistant, fake: FakeAI, source: ScanPictures, tmp_path: Path
) -> None:
    file = tmp_path / "a.jpg"
    file.write_bytes(b"\xff\xd8\xffpicture")
    await read(hass, source, reader=PICTURES, texts={}, pictures=[file])
    assert fake.pictures == [b"\xff\xd8\xffpicture"]
    [attachment] = fake.tasks[0].attachments or []
    assert attachment.mime_type == "image/jpeg"
    assert file.exists()
    # After the call the name of the picture is not valid.
    with pytest.raises(Unresolvable):
        await media_source.async_resolve_media(hass, attachment.media_content_id, None)


async def test_a_picture_has_no_web_address_and_no_list(
    hass: HomeAssistant, fake: FakeAI, source: ScanPictures, tmp_path: Path
) -> None:
    with source.lend([tmp_path / "a.jpg"]) as [attachment]:
        found = await media_source.async_resolve_media(
            hass, attachment["media_content_id"], None
        )
        assert (found.url, found.path) == ("", tmp_path / "a.jpg")
        folder = await media_source.async_browse_media(hass, f"media-source://{DOMAIN}")
        assert folder.children == []


@pytest.mark.parametrize(
    "error",
    [HomeAssistantError("down"), TimeoutError(), RuntimeError("bug"), KeyError()],
)
async def test_each_error_of_an_ai_is_a_scan_error(
    hass: HomeAssistant,
    fake: FakeAI,
    source: ScanPictures,
    tmp_path: Path,
    error: Exception,
) -> None:
    (tmp_path / "a.jpg").write_bytes(b"x")
    fake.error = error
    picture = {"reader": PICTURES, "pictures": [tmp_path / "a.jpg"]}
    await refused("scan_ai_failed", hass, source, **picture)
    assert source._open == {}


async def test_an_answer_with_no_title(
    hass: HomeAssistant, fake: FakeAI, source: ScanPictures
) -> None:
    fake.answer = {"title": "", "kind": "movie", "certainty": 0}
    await refused("scan_no_title", hass, source)


async def test_nothing_goes_to_the_ai(
    hass: HomeAssistant, fake: FakeAI, source: ScanPictures
) -> None:
    gone = Reader("ai_task.gone", "Gone", False)
    await refused("ai_gone", hass, source, reader=gone)
    await refused("scan_no_text", hass, source, texts={"cover": " \n"})
    # 1 picture of each side is not too many.
    assert len(SIZES) <= MAX_PICTURES
    many = {"reader": PICTURES, "pictures": [Path("a")] * (MAX_PICTURES + 1)}
    await refused("scan_too_many_pictures", hass, source, **many)
    fake._attr_supported_features = Feature.GENERATE_DATA
    fake.async_write_ha_state()
    one = {"reader": PICTURES, "pictures": [Path("a")]}
    await refused("ai_no_pictures", hass, source, **one)
    hass.states.async_set(ENTITY, "unavailable", {"supported_features": 3})
    await refused("ai_not_available", hass, source)
    assert fake.tasks == []


async def test_a_cancelled_call_closes_the_picture(
    hass: HomeAssistant, fake: FakeAI, source: ScanPictures, tmp_path: Path
) -> None:
    (tmp_path / "a.jpg").write_bytes(b"x")
    fake.wait = asyncio.Event()
    picture = {"reader": PICTURES, "pictures": [tmp_path / "a.jpg"]}
    task = asyncio.ensure_future(read(hass, source, **picture))
    while not fake.tasks:
        await asyncio.sleep(0)
    assert len(source._open) == 1
    task.cancel()
    with pytest.raises(asyncio.CancelledError):
        await task
    assert source._open == {}


async def test_the_scanner_checks_the_user(
    hass: HomeAssistant, fake: FakeAI, source: ScanPictures
) -> None:
    """Also with a Home Assistant that does not check."""
    await hass.auth.async_create_user("the first user is the owner")
    viewer = await hass.auth.async_create_user("v", group_ids=[GROUP_ID_READ_ONLY])
    user = await hass.auth.async_create_user("u", group_ids=[GROUP_ID_USER])
    off = await hass.auth.async_create_user("o", group_ids=[GROUP_ID_USER])
    await hass.auth.async_update_user(off, is_active=False)
    with patch("homeassistant.core.ServiceRegistry.async_call") as call:
        for user_id in (viewer.id, off.id, "nobody"):
            await refused("scan_ai_not_allowed", hass, source, user_id=user_id)
        call.assert_not_called()
    assert (await read(hass, source, user_id=user.id))["title"] == "Heat"
    with patch(
        "homeassistant.core.ServiceRegistry.async_call", side_effect=Unauthorized
    ):
        await refused("scan_ai_not_allowed", hass, source, user_id=user.id)


async def test_the_reader_follows_the_home(hass: HomeAssistant, fake: FakeAI) -> None:
    """With no reload, also for a change in the middle of a scan."""
    hass.data[DATA_PREFERENCES].gen_data_entity_id = None
    assert preferred(hass) is None
    assert reader_now(hass, AUTOMATIC, None).reader == ON_PHONE
    hass.data[DATA_PREFERENCES].gen_data_entity_id = ENTITY
    name = hass.states.get(ENTITY).name
    assert reader_now(hass, AUTOMATIC, None).reader == Reader(ENTITY, name, True)
    assert reader_now(hass, PHONE, None).reader == ON_PHONE
    fake._attr_supported_features = Feature.GENERATE_DATA
    fake.async_write_ha_state()
    assert reader_now(hass, AUTOMATIC, None).reader == Reader(ENTITY, name, False)
    hass.states.async_remove(ENTITY)
    assert reader_now(hass, AUTOMATIC, None).reader == ON_PHONE


async def test_a_home_with_no_ai(hass: HomeAssistant) -> None:
    assert preferred(hass) is None
    assert find(hass, ENTITY) is None


async def test_home_assistant_gets_the_user(
    hass: HomeAssistant, fake: FakeAI, source: ScanPictures
) -> None:
    """The newest Home Assistant checks the user also by itself."""
    await hass.auth.async_create_user("the first user is the owner")
    viewer = await hass.auth.async_create_user("v", group_ids=[GROUP_ID_READ_ONLY])
    calls = []
    hass.bus.async_listen("call_service", lambda e: calls.append(e.context.user_id))
    with patch("scanner_kit.ai._check_user"):
        if accepts("context"):
            await refused("scan_ai_not_allowed", hass, source, user_id=viewer.id)
            assert fake.tasks == []
        else:
            await read(hass, source, user_id=viewer.id)
    await hass.async_block_till_done()
    assert calls == [viewer.id]

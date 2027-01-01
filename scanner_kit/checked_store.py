"""A store of Home Assistant that tells when the data is not on the disk.

``Store.async_save`` only logs a full disk. While Home Assistant stops, it returns
before it writes. The queue must know both, because it saves before it sends a picture.
"""

from __future__ import annotations

from typing import Any

from homeassistant.exceptions import HomeAssistantError
from homeassistant.helpers.storage import Store


class NotSaved(HomeAssistantError):
    """The data is in memory, but not on the disk."""


class CheckedStore[T: dict[str, Any] | list[Any]](Store[T]):
    """``async_save`` raises :class:`NotSaved` if the data is not on the disk."""

    _asked = 0
    _written = 0
    _loading = False

    async def async_load(self) -> T | None:
        """Load the data. It must work also if a migrated form cannot be saved."""
        self._loading = True
        try:
            return await super().async_load()
        finally:
            self._loading = False

    async def async_save(self, data: T) -> None:
        """Save the data, and check that a write with this data ended well."""
        self._asked += 1
        mine = self._asked
        await super().async_save(data)
        if self._written < mine and not self._loading:
            raise NotSaved(f"{self.key} is not saved")

    async def _async_write_data(self, *args: Any) -> None:
        # Home Assistant took the newest data just before this call.
        newest = self._asked
        await super()._async_write_data(*args)
        self._written = newest

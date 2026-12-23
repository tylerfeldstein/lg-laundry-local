"""The laundry card (frontend/): served at /lg_laundry/ and loaded in every dashboard, so there is nothing to install."""

from __future__ import annotations

from hashlib import sha256
from pathlib import Path

from homeassistant.components.http import StaticPathConfig
from homeassistant.core import HomeAssistant

from .const import DOMAIN

URL = f"/{DOMAIN}"


def _fingerprint(folder: Path) -> str:
    """Changes when a file of the card does."""
    digest = sha256()
    for file in sorted(f for f in folder.iterdir() if f.is_file()):
        digest.update(file.name.encode() + b"\0" + file.read_bytes())
    return digest.hexdigest()[:10]


async def async_register_card(hass: HomeAssistant) -> None:
    folder = Path(__file__).parent / "frontend"
    await hass.http.async_register_static_paths([StaticPathConfig(URL, str(folder), True)])
    if "frontend" not in hass.config.components:
        return
    from homeassistant.components.frontend import add_extra_js_url

    # Browsers keep the files for weeks, so another card needs another URL.
    fingerprint = await hass.async_add_executor_job(_fingerprint, folder)
    add_extra_js_url(hass, f"{URL}/laundry-machine-card.js?v={fingerprint}")

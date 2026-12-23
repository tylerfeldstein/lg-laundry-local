"""The laundry card (frontend/): served at /lg_laundry/ and loaded in every dashboard, so there is nothing to install."""

from __future__ import annotations

from pathlib import Path

from homeassistant.components.http import StaticPathConfig
from homeassistant.core import HomeAssistant
from homeassistant.loader import async_get_integration

from .const import DOMAIN

URL = f"/{DOMAIN}"


async def async_register_card(hass: HomeAssistant) -> None:
    folder = Path(__file__).parent / "frontend"
    await hass.http.async_register_static_paths([StaticPathConfig(URL, str(folder), True)])
    if "frontend" not in hass.config.components:
        return
    from homeassistant.components.frontend import add_extra_js_url

    version = (await async_get_integration(hass, DOMAIN)).version
    add_extra_js_url(hass, f"{URL}/laundry-machine-card.js?v={version}")  # another URL per version: browsers keep it

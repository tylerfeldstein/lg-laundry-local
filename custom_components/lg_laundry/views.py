"""The appliances' HTTPS requests during Wi-Fi setup, on Home Assistant's own web server.

Only used when a reverse proxy serves https://common.lgthinq.com and passes /route and /device/ here
(docs/server-setup.md); otherwise server.py serves that name itself. The answers are the same (server.Enrollment).

The views answer only for the API server's host names, so /route on Home Assistant's own address is a 404.
"""

from __future__ import annotations

from collections.abc import Awaitable, Callable
from urllib.parse import urlparse

from aiohttp import web

from homeassistant.components.http import HomeAssistantView
from homeassistant.core import HomeAssistant

from .certs import SETUP_HOSTS
from .server import Enrollment

type Answer = Callable[[web.Request], Awaitable[web.Response]]


class SetupView(HomeAssistantView):
    requires_auth = False

    def __init__(self, url: str, name: str, hosts: set[str], method: str, answer: Answer) -> None:
        self.url, self.name = url, name

        async def handler(request: web.Request, did: str | None = None) -> web.Response:
            if request.host.rsplit(":", 1)[0].lower() not in hosts:
                raise web.HTTPNotFound
            return await answer(request)

        setattr(self, method, handler)  # HomeAssistantView finds its methods by name


def register_views(hass: HomeAssistant, enrollment: Enrollment) -> None:
    hosts = {*SETUP_HOSTS, (urlparse(enrollment.servers["apiServer"]).hostname or "").lower()}
    for url, name, method, answer in (
        ("/route", "lg_laundry:route", "get", enrollment.route),
        ("/route/certificate", "lg_laundry:route:certificate", "get", enrollment.roots),
        ("/device/{did}/certificate", "lg_laundry:device:certificate", "post", enrollment.certificate),
    ):
        hass.http.register_view(SetupView(url, name, hosts, method, answer))

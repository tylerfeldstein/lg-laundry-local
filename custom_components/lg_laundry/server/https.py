"""The appliances' HTTPS requests during Wi-Fi setup: the answers, and the server for https://common.lgthinq.com."""

from __future__ import annotations

import json
import re
import ssl

from aiohttp import web
from cryptography import x509

from ..appliances.protocol import did_from_topic
from ..log import Log
from .certs import Authority

log = Log("https")


class Enrollment:
    """The answers to an appliance's HTTPS requests, whichever server they arrive through."""

    def __init__(self, api_server: str, mqtt_server: str, authority: Authority) -> None:
        self.servers = {"apiServer": api_server, "mqttServer": mqtt_server}
        self.authority = authority

    async def route(self, request: web.Request) -> web.Response:
        log.info("setup_route", "The appliance asked for its servers", _did(request), model=request.headers.get("x-model-name"))
        return _ok(self.servers)

    async def roots(self, request: web.Request) -> web.Response:
        # Without ?name= the appliance asks which roots exist; it then fetches the one it needs. Both are our CA:
        # "common-server" is for this server, "aws-iot" for the MQTT server.
        name = request.query.get("name")
        log.info("setup_ca", f"The appliance asked for {'a CA' if name else 'the list of CAs'}", _did(request), ca=name)
        return _ok({"certificatePem": self.authority.pem} if name else ["common-server", "aws-iot"])

    async def certificate(self, request: web.Request) -> web.Response:
        did = request.match_info["did"]
        try:
            csr = x509.load_pem_x509_csr(extract_csr(await request.text()).encode())
            pem = self.authority.sign_request(csr)
        except ValueError as err:
            log.error("setup_certificate_refused", "The appliance's certificate request was not signed", did_from_topic(did), reason=err)
            return web.json_response({"resultCode": "9999", "result": None})
        log.info("setup_certificate", "Signed the appliance's certificate", did_from_topic(did))
        return _ok({"certificatePem": pem})


def _did(request: web.Request) -> str | None:
    return did_from_topic(request.headers.get("x-device-id", ""))


def _ok(result) -> web.Response:
    return web.json_response({"resultCode": "0000", "result": result})


def extract_csr(body: str) -> str:
    """The PEM certificate request in the appliance's JSON body ({"otp": ..., "csr": "-----BEGIN ..."})."""
    try:
        data = json.loads(body)
        if isinstance(data, dict) and isinstance(data.get("csr"), str):
            body = data["csr"]
    except ValueError:
        pass
    body = body.replace("\\n", "\n").replace("\r", "")
    found = re.search(r"-----BEGIN [A-Z ]*REQUEST-----[\s\S]*?-----END [A-Z ]*REQUEST-----", body)
    if not found:
        raise ValueError("no certificate request in the body")
    return found.group(0) + "\n"


@web.middleware
async def _others(request: web.Request, handler) -> web.StreamResponse:
    """Another model may ask for something that isn't answered yet."""
    try:
        return await handler(request)
    except web.HTTPException as err:
        log.info("other_request", "Something was asked that isn't answered", _did(request), method=request.method, path=request.path[:120], status=err.status)
        raise
    except Exception:
        log.exception("failed", "Failed on a request", _did(request), method=request.method, path=request.path[:120])
        raise


async def serve(port: int, context: ssl.SSLContext, enrollment: Enrollment) -> web.AppRunner:
    """Runs until the runner's cleanup(). Raises OSError if the port can't be opened."""
    app = web.Application(middlewares=[_others])
    app.add_routes(
        [
            web.get("/route", enrollment.route),
            web.get("/route/certificate", enrollment.roots),
            web.post("/device/{did}/certificate", enrollment.certificate),
        ]
    )
    runner = web.AppRunner(app, access_log=None)
    await runner.setup()
    try:
        await web.TCPSite(runner, None, port, ssl_context=context).start()
    except OSError:
        await runner.cleanup()
        raise
    return runner

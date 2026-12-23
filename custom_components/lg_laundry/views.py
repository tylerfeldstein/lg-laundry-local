"""The HTTPS part of ThinQ2 setup, which the appliances call during Wi-Fi setup only.

A reverse proxy serves https://common.lgthinq.com and passes /route and /device/ here (docs/server-setup.md). The appliance asks
/route for its API and MQTT servers, fetches the CA it should trust from /route/certificate, and posts a certificate
request to /device/<id>/certificate. We return the private "LG ThinQ" CA and sign with it. Mosquitto doesn't check
the appliances' client certificates (the dryer never asks for one and keeps LG's own), so the signed certificate only
lets the appliance finish setup.

The views answer only for the API server's host name, so /route on Home Assistant's own address is a 404.
"""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
import json
import logging
import re
from urllib.parse import urlparse

from aiohttp import web
from cryptography import x509
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.x509.oid import ExtendedKeyUsageOID

from homeassistant.components.http import HomeAssistantView
from homeassistant.core import HomeAssistant

from .ca import ca_problems

_LOGGER = logging.getLogger(__name__)

DEVICE_CERT_DAYS = 7300  # the appliance keeps it; nothing checks its expiry


def _ok(result) -> web.Response:
    return web.json_response({"resultCode": "0000", "result": result})


class _View(HomeAssistantView):
    requires_auth = False

    def __init__(self, host: str) -> None:
        self.host = host

    def ours(self, request: web.Request) -> bool:
        return request.host.rsplit(":", 1)[0].lower() == self.host


class RouteView(_View):
    url = "/route"
    name = "lg_laundry:route"

    def __init__(self, host: str, api_server: str, mqtt_server: str) -> None:
        super().__init__(host)
        self.servers = {"apiServer": api_server, "mqttServer": mqtt_server}

    async def get(self, request: web.Request) -> web.Response:
        if not self.ours(request):
            raise web.HTTPNotFound
        _LOGGER.info("Setup: %s (%s) asked for its servers", request.headers.get("x-device-id"), request.headers.get("x-model-name"))
        return _ok(self.servers)


class TrustView(_View):
    url = "/route/certificate"
    name = "lg_laundry:route:certificate"

    def __init__(self, host: str, ca_pem: str) -> None:
        super().__init__(host)
        self.ca_pem = ca_pem

    async def get(self, request: web.Request) -> web.Response:
        if not self.ours(request):
            raise web.HTTPNotFound
        # Without ?name= the appliance asks which roots exist; it then fetches the one it needs. Both are our CA: "common-server"
        # signs this host's certificate, "aws-iot" Mosquitto's.
        name = request.query.get("name")
        _LOGGER.info("Setup: %s asked for %s", request.headers.get("x-device-id"), f"the CA {name!r}" if name else "the list of CAs")
        if name:
            return _ok({"certificatePem": self.ca_pem})
        return _ok(["common-server", "aws-iot"])


class DeviceCertificateView(_View):
    url = "/device/{did}/certificate"
    name = "lg_laundry:device:certificate"

    def __init__(self, host: str, ca_cert: x509.Certificate, ca_key) -> None:
        super().__init__(host)
        self.ca_cert = ca_cert
        self.ca_key = ca_key

    async def post(self, request: web.Request, did: str) -> web.Response:
        if not self.ours(request):
            raise web.HTTPNotFound
        body = await request.text()
        try:
            csr = x509.load_pem_x509_csr(extract_csr(body).encode())
            pem = sign(csr, self.ca_cert, self.ca_key)
        except ValueError as err:
            _LOGGER.error("Setup: certificate request from %s not signed: %s", did, err)
            return web.json_response({"resultCode": "9999", "result": None})
        _LOGGER.info("Setup: signed a client certificate for %s", did)
        return _ok({"certificatePem": pem})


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


def sign(csr: x509.CertificateSigningRequest, ca_cert: x509.Certificate, ca_key) -> str:
    now = datetime.now(UTC)
    cert = (
        x509.CertificateBuilder()
        .subject_name(csr.subject)
        .issuer_name(ca_cert.subject)
        .public_key(csr.public_key())
        .serial_number(x509.random_serial_number())
        .not_valid_before(now - timedelta(days=1))
        .not_valid_after(now + timedelta(days=DEVICE_CERT_DAYS))
        .add_extension(x509.BasicConstraints(ca=False, path_length=None), critical=True)
        .add_extension(x509.ExtendedKeyUsage([ExtendedKeyUsageOID.CLIENT_AUTH]), critical=False)
        .sign(ca_key, hashes.SHA256())
    )
    return cert.public_bytes(serialization.Encoding.PEM).decode()


def register_views(hass: HomeAssistant, api_server: str, mqtt_server: str, ca_cert_pem: bytes, ca_key_pem: bytes) -> None:
    host = (urlparse(api_server).hostname or "").lower()
    # tls.crt is the CA certificate itself (cert-manager's name for it, kept for the CA folder).
    ca_cert = x509.load_pem_x509_certificate(ca_cert_pem)
    ca_key = serialization.load_pem_private_key(ca_key_pem, password=None)
    for problem in ca_problems(ca_cert, ca_key):
        _LOGGER.error("Appliance setup won't work: your CA (tls.crt) %s. See docs/server-setup.md, step 1", problem)
    hass.http.register_view(RouteView(host, api_server, mqtt_server))
    hass.http.register_view(TrustView(host, ca_cert.public_bytes(serialization.Encoding.PEM).decode()))
    hass.http.register_view(DeviceCertificateView(host, ca_cert, ca_key))

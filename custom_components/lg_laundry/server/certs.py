"""The private CA the appliances trust, and the server certificate they see.

The folder (`ca_dir`) holds tls.crt and tls.key, the CA, and server.crt and server.key, the certificate for
common.lgthinq.com and the MQTT server's name. What is missing is made, so nobody has to use openssl. An existing CA is
never replaced: every appliance keeps the CA it got at setup and trusts nothing else.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta
import ipaddress
import os
from pathlib import Path
import ssl
import tempfile
import time

from cryptography import x509
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import rsa
from cryptography.x509.oid import ExtendedKeyUsageOID, NameOID

from ..log import Log

COMMON_HOST = "common.lgthinq.com"
# What appliances ask for at setup. Nearly all ask for the first; some Korean units ask for their region's own name
# (https://github.com/anszom/rethink/issues/104).
SETUP_HOSTS = (COMMON_HOST, "aic-common.lgthinq.com", "eic-common.lgthinq.com", "kic-common.lgthinq.com")
VALID_DAYS = 7300
# A certificate from the future is refused, and a Raspberry Pi without a clock may start in the past.
BACKDATE = timedelta(days=30)
RENEW_BEFORE = timedelta(days=60)


class CAError(Exception):
    """The CA in the folder can't be used; the message says why."""


@dataclass
class Authority:
    cert: x509.Certificate
    key: rsa.RSAPrivateKey
    server_cert: bytes = b""  # PEM
    server_key: bytes = b""  # PEM
    notes: list[str] = field(default_factory=list)  # what was made or repaired, for the log

    @property
    def pem(self) -> str:
        return self.cert.public_bytes(serialization.Encoding.PEM).decode()

    def sign_request(self, csr: x509.CertificateSigningRequest) -> str:
        """The client certificate for an appliance's certificate request."""
        now = datetime.now(UTC)
        cert = (
            x509.CertificateBuilder()
            .subject_name(csr.subject)
            .issuer_name(self.cert.subject)
            .public_key(csr.public_key())
            .serial_number(x509.random_serial_number())
            .not_valid_before(now - timedelta(days=1))
            .not_valid_after(now + timedelta(days=VALID_DAYS))
            .add_extension(x509.BasicConstraints(ca=False, path_length=None), critical=True)
            .add_extension(x509.ExtendedKeyUsage([ExtendedKeyUsageOID.CLIENT_AUTH]), critical=False)
            .sign(self.key, hashes.SHA256())
        )
        return cert.public_bytes(serialization.Encoding.PEM).decode()


LEFT = "LEFT"


class _Handshakes:
    """asyncio says nothing about a TLS connection that fails, and it is why an appliance never appears. An appliance tries
    again and again, so the same reason is a warning only once in REPEAT seconds."""

    REPEAT = 600

    def __init__(self, log: Log) -> None:
        self.log = log
        self.latest: dict[str, tuple[float, int]] = {}  # by reason: when it was a warning, and how often it happened since

    def failed(self, reason: str) -> None:
        at, count = self.latest.get(reason, (0.0, 0))
        if at and time.monotonic() - at < self.REPEAT:
            self.latest[reason] = (at, count + 1)
            return
        self.latest[reason] = (time.monotonic(), 0)
        self.log.warning("tls_failed", _why(reason), reason=reason, more=count)


def _why(reason: str) -> str:
    if "ALERT" in reason and ("UNKNOWN_CA" in reason or "CERTIFICATE" in reason):
        return (
            "Something refused our certificate. An appliance does that if it was set up with another CA; it has to be set up "
            "again. A browser or a proxy does it too"
        )
    if reason in ("HTTP_REQUEST", "WRONG_VERSION_NUMBER", "UNKNOWN_PROTOCOL"):
        return "Something connected without TLS"
    if reason == LEFT:
        return "Something ended the connection before it was secure. An appliance may do that if it was set up with another CA"
    return "A secure connection failed"


def tls_context(authority: Authority, log: Log) -> ssl.SSLContext:
    """TLS as these Wi-Fi modules speak it: 1.2, with older cipher suites some of them still prefer. `log` gets the
    connections that fail."""
    handshakes = _Handshakes(log)

    class Connection(ssl.SSLObject):
        turns = 0  # the first one waits for the other side; None once it is over

        def do_handshake(self) -> None:
            try:
                super().do_handshake()
                self.turns = None
            except (ssl.SSLWantReadError, ssl.SSLWantWriteError):
                self.turns += 1
                raise  # it isn't over yet
            except ssl.SSLError as err:
                self.turns = None
                handshakes.failed(err.reason or type(err).__name__)
                raise

        def __del__(self) -> None:
            # Nothing else tells that the other side left. One that never said anything only looked whether the port is open.
            if self.turns is not None and self.turns > 1:
                handshakes.failed(LEFT)

    context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    context.sslobject_class = Connection
    context.minimum_version = ssl.TLSVersion.TLSv1_2
    context.set_ciphers("DEFAULT:ECDHE-RSA-AES256-SHA:ECDHE-RSA-AES128-SHA:AES256-SHA:AES128-SHA:@SECLEVEL=1")
    with tempfile.NamedTemporaryFile() as pem:  # load_cert_chain takes files only; this one is readable by us alone
        pem.write(authority.server_cert + authority.server_key)
        pem.flush()
        context.load_cert_chain(pem.name)
    return context


def open_authority(folder: Path, names: list[str]) -> Authority:
    """The CA in `folder` and a server certificate for `names`, made or repaired where needed. Raises CAError."""
    crt, key = folder / "tls.crt", folder / "tls.key"
    if crt.exists() != key.exists():
        raise CAError(f"{folder} has only one of tls.crt and tls.key. Restore the other one, or remove it to start over")
    if not crt.exists():
        authority = _new_ca()
        try:
            folder.mkdir(parents=True, exist_ok=True)
            _write(key, _key_pem(authority.key), 0o600)
            _write(crt, authority.pem.encode(), 0o644)
        except OSError as err:
            raise CAError(f"can't write the new CA to {folder}: {err}") from err
        authority.notes.append(f"Made a new CA in {folder}. Appliances set up with another CA have to be set up again")
    else:
        authority = _load_ca(crt, key)
    _add_server_cert(authority, folder, names)
    return authority


def _new_ca() -> Authority:
    key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    name = x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, "LG ThinQ local CA")])
    return Authority(_ca_cert(name, key, x509.random_serial_number()), key)


def _ca_cert(name: x509.Name, key: rsa.RSAPrivateKey, serial: int) -> x509.Certificate:
    now = datetime.now(UTC)
    usage = x509.KeyUsage(False, False, False, False, False, True, True, False, False)  # certificates and CRLs
    return (
        x509.CertificateBuilder()
        .subject_name(name)
        .issuer_name(name)
        .public_key(key.public_key())
        .serial_number(serial)
        .not_valid_before(now - BACKDATE)
        .not_valid_after(now + timedelta(days=VALID_DAYS))
        .add_extension(x509.BasicConstraints(ca=True, path_length=None), critical=True)
        .add_extension(usage, critical=True)
        .add_extension(x509.SubjectKeyIdentifier.from_public_key(key.public_key()), critical=False)
        .sign(key, hashes.SHA256())
    )


def _load_ca(crt: Path, key_file: Path) -> Authority:
    try:
        cert = x509.load_pem_x509_certificate(crt.read_bytes())
        key = serialization.load_pem_private_key(key_file.read_bytes(), password=None)
    except (OSError, ValueError, TypeError) as err:
        raise CAError(f"{crt} or {key_file} can't be read: {err}") from err
    if not isinstance(key, rsa.RSAPrivateKey):
        raise CAError(f"{key_file} isn't an RSA key, the only kind these appliances are known to accept")
    if cert.public_key() != key.public_key():
        raise CAError(f"{crt} doesn't belong to {key_file}")
    problem = _problem(cert)
    if problem is None:
        return Authority(cert, key)
    # Same key, name and serial number, so everything it has signed stays valid. Only an appliance that has already
    # accepted the old certificate keeps that one, and it works with either.
    fixed = _ca_cert(cert.subject, key, cert.serial_number)
    return Authority(fixed, key, notes=[f"The CA in {crt} {problem}. Using a corrected copy, made with the same key"])


def _problem(cert: x509.Certificate) -> str | None:
    """Why an appliance would refuse this CA, as the end of the sentence "the CA ..."."""
    if cert.not_valid_after_utc < datetime.now(UTC):
        return f"expired on {cert.not_valid_after_utc:%Y-%m-%d}"
    try:
        extensions = cert.extensions
    except x509.DuplicateExtension:
        # OpenSSL 1.1.1's `req -x509 -addext` adds to the default extensions instead of replacing them.
        return "has the same extension twice, which makes it invalid"
    except ValueError as err:
        return f"has extensions that can't be read ({err})"
    try:
        if not extensions.get_extension_for_class(x509.BasicConstraints).value.ca:
            return "isn't marked as a CA"
    except x509.ExtensionNotFound:
        return "isn't marked as a CA"
    try:
        if not extensions.get_extension_for_class(x509.KeyUsage).value.key_cert_sign:
            return "isn't allowed to sign certificates"
    except x509.ExtensionNotFound:
        pass
    return None


def _add_server_cert(authority: Authority, folder: Path, names: list[str]) -> None:
    crt, key_file = folder / "server.crt", folder / "server.key"
    try:
        cert_pem, key_pem = crt.read_bytes(), key_file.read_bytes()
        if _server_cert_ok(authority, cert_pem, key_pem, names):
            authority.server_cert, authority.server_key = cert_pem, key_pem
            return
    except (OSError, ValueError, TypeError):
        pass
    key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    now = datetime.now(UTC)
    cert = (
        x509.CertificateBuilder()
        .subject_name(x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, names[0])]))
        .issuer_name(authority.cert.subject)
        .public_key(key.public_key())
        .serial_number(x509.random_serial_number())
        .not_valid_before(now - BACKDATE)
        .not_valid_after(min(now + timedelta(days=3650), authority.cert.not_valid_after_utc))
        .add_extension(x509.SubjectAlternativeName([_general_name(n) for n in names]), critical=False)
        .add_extension(x509.BasicConstraints(ca=False, path_length=None), critical=True)
        .add_extension(x509.KeyUsage(True, False, True, False, False, False, False, False, False), critical=True)
        .add_extension(x509.ExtendedKeyUsage([ExtendedKeyUsageOID.SERVER_AUTH]), critical=False)
        .add_extension(x509.AuthorityKeyIdentifier.from_issuer_public_key(authority.key.public_key()), critical=False)
        .sign(authority.key, hashes.SHA256())
    )
    authority.server_cert, authority.server_key = cert.public_bytes(serialization.Encoding.PEM), _key_pem(key)
    try:
        _write(key_file, authority.server_key, 0o600)
        _write(crt, authority.server_cert, 0o644)
        authority.notes.append(f"Made the server certificate {crt} for {', '.join(names)}")
    except OSError:
        pass  # a read-only folder: it is made again at each start


def _server_cert_ok(authority: Authority, cert_pem: bytes, key_pem: bytes, names: list[str]) -> bool:
    cert = x509.load_pem_x509_certificate(cert_pem)
    if cert.public_key() != serialization.load_pem_private_key(key_pem, password=None).public_key():
        return False
    if cert.not_valid_after_utc < datetime.now(UTC) + RENEW_BEFORE:
        return False
    try:
        cert.verify_directly_issued_by(authority.cert)
        have = list(cert.extensions.get_extension_for_class(x509.SubjectAlternativeName).value)
    except Exception:  # noqa: BLE001 - any failure means: make a new one
        return False
    return all(_general_name(n) in have for n in names)


def _general_name(name: str) -> x509.GeneralName:
    try:
        return x509.IPAddress(ipaddress.ip_address(name))
    except ValueError:
        return x509.DNSName(name)


def _key_pem(key: rsa.RSAPrivateKey) -> bytes:
    return key.private_bytes(
        serialization.Encoding.PEM, serialization.PrivateFormat.TraditionalOpenSSL, serialization.NoEncryption()
    )


def _write(path: Path, data: bytes, mode: int) -> None:
    """Whole or not at all, and never readable by others in between."""
    temporary = path.with_name(path.name + ".new")
    temporary.unlink(missing_ok=True)
    with os.fdopen(os.open(temporary, os.O_WRONLY | os.O_CREAT | os.O_EXCL, mode), "wb") as file:
        file.write(data)
    os.replace(temporary, path)

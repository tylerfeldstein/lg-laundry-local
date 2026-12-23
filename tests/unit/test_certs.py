"""The CA and server certificate (certs.py): made when missing, repaired or refused when faulty, otherwise left alone."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
import os
import shutil
import ssl
import subprocess

from cryptography import x509
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec, rsa
from cryptography.x509.oid import NameOID
import pytest

from lg_laundry.server import certs

NAMES = [*certs.SETUP_HOSTS, "lg-mqtt.home.arpa"]
KEY = rsa.generate_private_key(public_exponent=65537, key_size=2048)

# Made for this test with OpenSSL 1.1.1w and `req -x509 -addext "basicConstraints=critical,CA:TRUE"`: the extension is
# in it twice. The cryptography package refuses to build such a certificate.
DUPLICATE = b"""\
-----BEGIN CERTIFICATE-----
MIIDOjCCAiKgAwIBAgIUbU+de0H+VWBgFObVh/iE/d/xgVQwDQYJKoZIhvcNAQEL
BQAwHDEaMBgGA1UEAwwRTEcgVGhpblEgbG9jYWwgQ0EwHhcNMjYxMjIzMTQxNDM0
WhcNNDYxMjE4MTQxNDM0WjAcMRowGAYDVQQDDBFMRyBUaGluUSBsb2NhbCBDQTCC
ASIwDQYJKoZIhvcNAQEBBQADggEPADCCAQoCggEBAMQrPIHvx+imocTDuIW9MJl1
tmzRLMQPaO3ZzV0A2v85uyYGULVb4A76ZBrEs266O/kKD08zeOIOFLdluRVFNbCG
8+u1LOEsdVVnlTsOhDEZ/wV4TaC93ImZ3/cqxpG9lvyutXA2xSThaVFr2hOb/yhM
U/tLp2jU+fzDEP+oDcSYqhNQg1Vs3iPqwfSTU3GsMmsKYUXPsbAsl/oDRu0+3vsg
Mexio6ekHwEANfQBhqRrN5nT0PajMsbP+hTu6yPWcYfze59eErs+kFiSKCIUoer4
kechZAdJPbRNGh4C/guzmSA4F+QzuK2fHHd1vO3yxeecgT5qbbGCCxuacYKkwRcC
AwEAAaN0MHIwHQYDVR0OBBYEFB7Xd3GeTYpCMAQeTcwTYABrkc5nMB8GA1UdIwQY
MBaAFB7Xd3GeTYpCMAQeTcwTYABrkc5nMA8GA1UdEwEB/wQFMAMBAf8wDwYDVR0T
AQH/BAUwAwEB/zAOBgNVHQ8BAf8EBAMCAQYwDQYJKoZIhvcNAQELBQADggEBAHUK
BWQeP9O4JtEjfcwhbdVTREo112gbRmbRiGqzIgdhbTSnM8foUusThPZ1NiQQo56X
ygIZwq1ZWceCM5bdYtDRxM7PGkDuuj9iW8cGC0SbjhBJE+D8siNYgHA3phNrAZQz
JJ4SzUDEWc8agarYgKEZfHlSKBBewSUFUe1VcRJnpRt+0Ao2gRgVRWDoCYzuDaPD
jGGN9Y5UtWE93J601ef8bOr2r/nJ2GhFDuAIi2gBXZmaDgBmvp4GnYFtExS05I96
m8b4MQhPNvCeGDT/R3NdWYGVRsGXcuwjMnjhVsiqhFacmxOxH0lxBVJJvbRC/hDr
tdqFGrxIiahN+h10HbQ=
-----END CERTIFICATE-----
"""


def save(folder, cert: x509.Certificate, key=KEY) -> None:
    (folder / "tls.crt").write_bytes(cert.public_bytes(serialization.Encoding.PEM))
    (folder / "tls.key").write_bytes(certs._key_pem(key))


def make(*, is_ca: bool | None = True, cert_sign: bool = True, days: int = 30) -> x509.Certificate:
    name = x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, "test CA")])
    now = datetime.now(UTC)
    builder = (
        x509.CertificateBuilder()
        .subject_name(name)
        .issuer_name(name)
        .public_key(KEY.public_key())
        .serial_number(7)
        .not_valid_before(now - timedelta(days=60))
        .not_valid_after(now + timedelta(days=days))
        .add_extension(x509.KeyUsage(not cert_sign, False, False, False, False, cert_sign, cert_sign, False, False), critical=True)
    )
    if is_ca is not None:
        builder = builder.add_extension(x509.BasicConstraints(ca=is_ca, path_length=None), critical=True)
    return builder.sign(KEY, hashes.SHA256())


def test_makes_everything_once(tmp_path):
    folder = tmp_path / "ca"
    first = certs.open_authority(folder, NAMES)
    assert len(first.notes) == 2
    assert oct((folder / "tls.key").stat().st_mode)[-3:] == "600" and oct((folder / "server.key").stat().st_mode)[-3:] == "600"
    second = certs.open_authority(folder, NAMES)
    assert second.notes == [] and second.pem == first.pem and second.server_cert == first.server_cert


@pytest.mark.skipif(shutil.which("openssl") is None, reason="needs openssl")
def test_openssl_accepts_them(tmp_path):
    """The system's own OpenSSL or LibreSSL, as strict as it can be."""
    certs.open_authority(tmp_path, NAMES)
    subprocess.run(
        ["openssl", "verify", "-x509_strict", "-purpose", "sslserver", "-CAfile", str(tmp_path / "tls.crt")]
        + [str(tmp_path / "server.crt")],
        check=True,
    )


def test_new_name_gets_a_new_server_certificate_from_the_same_ca(tmp_path):
    first = certs.open_authority(tmp_path, NAMES)
    second = certs.open_authority(tmp_path, [*NAMES, "192.168.1.10"])
    assert second.pem == first.pem and second.server_cert != first.server_cert


@pytest.mark.parametrize(
    ("cert", "why"),
    [
        (make(is_ca=False), "isn't marked as a CA"),
        (make(is_ca=None), "isn't marked as a CA"),
        (make(cert_sign=False), "isn't allowed to sign"),
        (make(days=-1), "expired"),
    ],
)
def test_repairs_with_the_same_key(tmp_path, cert, why):
    save(tmp_path, cert)
    authority = certs.open_authority(tmp_path, NAMES)
    assert why in authority.notes[0]
    assert certs._problem(authority.cert) is None
    assert authority.cert.subject == cert.subject and authority.cert.public_key() == cert.public_key()
    assert (tmp_path / "tls.crt").read_bytes() == cert.public_bytes(serialization.Encoding.PEM)  # the file is left alone


def test_sees_the_openssl_1_1_1_fault():
    assert "twice" in certs._problem(x509.load_pem_x509_certificate(DUPLICATE))


def test_refuses_what_it_cannot_use(tmp_path):
    save(tmp_path, make(), rsa.generate_private_key(public_exponent=65537, key_size=2048))
    with pytest.raises(certs.CAError, match="doesn't belong"):
        certs.open_authority(tmp_path, NAMES)
    (tmp_path / "tls.key").unlink()
    with pytest.raises(certs.CAError, match="only one of"):
        certs.open_authority(tmp_path, NAMES)
    (tmp_path / "tls.key").write_bytes(
        ec.generate_private_key(ec.SECP256R1()).private_bytes(
            serialization.Encoding.PEM, serialization.PrivateFormat.TraditionalOpenSSL, serialization.NoEncryption()
        )
    )
    with pytest.raises(certs.CAError, match="RSA"):
        certs.open_authority(tmp_path, NAMES)


@pytest.mark.skipif(os.geteuid() == 0, reason="root can write anywhere")
def test_read_only_folder(tmp_path):
    certs.open_authority(tmp_path, NAMES)
    (tmp_path / "server.crt").unlink()
    tmp_path.chmod(0o500)
    try:
        authority = certs.open_authority(tmp_path, NAMES)
        assert authority.server_cert and authority.notes == []
        with pytest.raises(certs.CAError, match="can't write"):
            certs.open_authority(tmp_path / "new", NAMES)
    finally:
        tmp_path.chmod(0o700)


def test_python_trusts_it(tmp_path):
    authority = certs.open_authority(tmp_path, NAMES)
    context = ssl.create_default_context(cadata=authority.pem)
    assert context.cert_store_stats()["x509_ca"] == 1

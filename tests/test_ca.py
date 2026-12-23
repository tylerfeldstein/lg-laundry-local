"""The checks on the user's CA (ca.py), loaded straight from its file like protocol.py in test_protocol.py."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
import importlib.util
from pathlib import Path

import pytest

pytest.importorskip("cryptography")  # `pip install cryptography` to run these; Home Assistant ships it

from cryptography import x509  # noqa: E402
from cryptography.hazmat.primitives import hashes  # noqa: E402
from cryptography.hazmat.primitives.asymmetric import rsa  # noqa: E402
from cryptography.x509.oid import NameOID  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
_spec = importlib.util.spec_from_file_location("lg_ca", ROOT / "custom_components/lg_laundry/ca.py")
ca = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(ca)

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


def make(*, is_ca: bool | None = True, cert_sign: bool = True, days: int = 30) -> x509.Certificate:
    name = x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, "test CA")])
    now = datetime.now(UTC)
    builder = (
        x509.CertificateBuilder()
        .subject_name(name)
        .issuer_name(name)
        .public_key(KEY.public_key())
        .serial_number(1)
        .not_valid_before(now - timedelta(days=60))
        .not_valid_after(now + timedelta(days=days))
        .add_extension(x509.KeyUsage(not cert_sign, False, False, False, False, cert_sign, cert_sign, False, False), critical=True)
    )
    if is_ca is not None:
        builder = builder.add_extension(x509.BasicConstraints(ca=is_ca, path_length=None), critical=True)
    return builder.sign(KEY, hashes.SHA256())


def test_good_ca():
    assert ca.ca_problems(make(), KEY) == []


def test_duplicate_extension():
    cert = x509.load_pem_x509_certificate(DUPLICATE)
    problems = ca.ca_problems(cert, cert)  # the certificate stands in for its key: only public_key() is used
    assert len(problems) == 1 and "twice" in problems[0]


def test_not_a_ca():
    assert "isn't a CA" in ca.ca_problems(make(is_ca=False), KEY)[0]
    assert "isn't a CA" in ca.ca_problems(make(is_ca=None), KEY)[0]


def test_may_not_sign():
    assert "keyCertSign" in ca.ca_problems(make(cert_sign=False), KEY)[0]


def test_expired():
    assert "expired" in ca.ca_problems(make(days=-1), KEY)[0]


def test_wrong_key():
    other = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    assert "tls.key" in ca.ca_problems(make(), other)[0]

"""Checks on the user's own CA. Pure Python with no Home Assistant imports, so the tests can load it by itself.

An appliance that can't use the CA gives no reason: it only downloads it again and again. So say it at start.
"""

from __future__ import annotations

from datetime import UTC, datetime

from cryptography import x509


def ca_problems(ca_cert: x509.Certificate, ca_key) -> list[str]:
    """Why appliances can't use this CA, each as the end of the sentence "your CA ..."; empty if it is fine."""
    problems = []
    if ca_cert.public_key() != ca_key.public_key():
        problems.append("doesn't belong to tls.key")
    if ca_cert.not_valid_after_utc < datetime.now(UTC):
        problems.append(f"expired on {ca_cert.not_valid_after_utc:%Y-%m-%d}")
    try:
        extensions = ca_cert.extensions
    except x509.DuplicateExtension:
        # OpenSSL 1.1.1's `req -x509 -addext` adds to the default config's extensions instead of replacing them.
        problems.append("has the same extension twice, which makes it invalid (OpenSSL 1.1.1 does this with -addext)")
        return problems
    except ValueError as err:
        problems.append(f"has extensions that can't be read ({err})")
        return problems
    try:
        is_ca = extensions.get_extension_for_class(x509.BasicConstraints).value.ca
    except x509.ExtensionNotFound:
        is_ca = False
    if not is_ca:
        problems.append("isn't a CA certificate (no basicConstraints CA:TRUE)")
    try:
        if not extensions.get_extension_for_class(x509.KeyUsage).value.key_cert_sign:
            problems.append("may not sign certificates (keyUsage has no keyCertSign)")
    except x509.ExtensionNotFound:
        pass
    return problems

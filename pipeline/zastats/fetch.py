"""Find and download new SAPS crime-statistics workbooks.

SAPS lists its releases on its crime-stats page. File names follow a stable
pattern, for example ``2025-2026_-_4th_Quarter_WEB.xlsx`` and
``2024-2025 _Annual_Financial year_WEB.xlsx``. We download every workbook
linked there that we have not ingested yet; ``zastats update`` then decides
what is new by content hash, so a re-published file is picked up too.

The SAPS web server sends only its own certificate, without the intermediate
certificate that links it to a trusted root. Browsers fetch the missing
intermediate themselves; Python does not, so verification fails. When that
happens we download the intermediate from the address the certificate names
(its "Authority Information Access" field) and verify against the usual
trusted roots plus that intermediate. Verification stays on throughout.
"""

from __future__ import annotations

import functools
import re
import ssl
import tempfile
import warnings
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import unquote, urljoin, urlsplit

import certifi
import requests
from cryptography import x509
from cryptography.hazmat.primitives.serialization import Encoding, pkcs7
from cryptography.x509.oid import AuthorityInformationAccessOID, ExtensionOID

PAGES = [
    "https://www.saps.gov.za/services/crimestats.php",
    "https://www.saps.gov.za/services/b_crimestats.php",
]
WORKBOOK = re.compile(r"(quarter|annual).*\.(xlsx|xlsm)$", re.IGNORECASE)
HEADERS = {"User-Agent": "za-stats-data-refresh (+https://github.com/gab-wyk/za-stats)"}
TIMEOUT = 120


class _Links(HTMLParser):
    def __init__(self) -> None:
        super().__init__()
        self.hrefs: list[str] = []

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        if tag == "a":
            for k, v in attrs:
                if k == "href" and v:
                    self.hrefs.append(v)


def workbook_links(html: str, base: str) -> list[str]:
    parser = _Links()
    parser.feed(html)
    urls = {urljoin(base, h.strip()) for h in parser.hrefs}
    return sorted(u for u in urls if WORKBOOK.search(unquote(u.split("?")[0])))


def _issuer_urls(cert: x509.Certificate) -> list[str]:
    try:
        aia = cert.extensions.get_extension_for_oid(ExtensionOID.AUTHORITY_INFORMATION_ACCESS).value
    except x509.ExtensionNotFound:
        return []
    return [
        d.access_location.value
        for d in aia
        if d.access_method == AuthorityInformationAccessOID.CA_ISSUERS
        and isinstance(d.access_location, x509.UniformResourceIdentifier)
    ]


def _load_certs(data: bytes) -> list[x509.Certificate]:
    """An issuer link serves one certificate (DER or PEM) or a PKCS#7 bundle (.p7c)."""
    if b"-----BEGIN CERTIFICATE-----" in data:
        return x509.load_pem_x509_certificates(data)
    try:
        return [x509.load_der_x509_certificate(data)]
    except ValueError:
        pass
    with warnings.catch_warnings():  # Sectigo's .p7c is BER, not strict DER; cryptography reads it with a warning
        warnings.simplefilter("ignore", UserWarning)
        return pkcs7.load_der_pkcs7_certificates(data)


def missing_intermediates(leaf: x509.Certificate, max_depth: int = 3) -> list[x509.Certificate]:
    """Follow the certificate's issuer links to collect the chain a server left out.

    Self-signed roots are never added: the chain must still end at a root the
    trusted bundle already holds.
    """
    chain: list[x509.Certificate] = []
    cert = leaf
    for _ in range(max_depth):
        urls = _issuer_urls(cert)
        if cert.issuer == cert.subject or not urls:
            break
        r = requests.get(urls[0], headers=HEADERS, timeout=TIMEOUT)
        r.raise_for_status()
        got = [c for c in _load_certs(r.content) if c.issuer != c.subject]
        chain += [c for c in got if c not in chain]
        issuer = next((c for c in got if c.subject == cert.issuer), None)
        if issuer is None:
            break
        cert = issuer
    return chain


@functools.cache
def _bundle_with_intermediates(host: str) -> str:
    leaf = x509.load_pem_x509_certificate(ssl.get_server_certificate((host, 443), timeout=TIMEOUT).encode())
    extra = missing_intermediates(leaf)
    if not extra:
        raise RuntimeError(f"{host}: certificate chain is incomplete and its issuer could not be fetched")
    roots = Path(certifi.where()).read_bytes()
    with tempfile.NamedTemporaryFile("wb", suffix=".pem", delete=False) as f:
        f.write(roots + b"\n" + b"".join(c.public_bytes(Encoding.PEM) for c in extra))
    print(f"note: {host} sends an incomplete certificate chain; added {len(extra)} intermediate(s)")
    return f.name


def _get(url: str) -> requests.Response:
    try:
        r = requests.get(url, headers=HEADERS, timeout=TIMEOUT)
    except requests.exceptions.SSLError:
        host = urlsplit(url).hostname or ""
        r = requests.get(url, headers=HEADERS, timeout=TIMEOUT, verify=_bundle_with_intermediates(host))
    r.raise_for_status()
    return r


def download_new(dest: Path, known: set[str | None]) -> list[Path]:
    dest.mkdir(parents=True, exist_ok=True)
    links: list[str] = []
    for page in PAGES:
        try:
            r = _get(page)
        except (requests.RequestException, OSError, RuntimeError) as exc:
            print(f"warning: could not read {page}: {exc}")
            continue
        links += workbook_links(r.text, page)
    if not links:
        raise RuntimeError("No SAPS workbook links found: the SAPS page layout may have changed.")

    saved: list[Path] = []
    for url in sorted(set(links)):
        name = Path(unquote(url.split("?")[0])).name
        if name in known or (dest / name).exists():
            continue
        r = _get(url)
        (dest / name).write_bytes(r.content)
        saved.append(dest / name)
    return saved

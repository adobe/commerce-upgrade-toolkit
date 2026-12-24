#!/usr/bin/env python3
# Copyright 2026 Adobe. All rights reserved.
# Licensed under the Apache License, Version 2.0.
# https://www.apache.org/licenses/LICENSE-2.0
# SPDX-License-Identifier: Apache-2.0
"""Validate research URLs and fetch without following unchecked redirects.

`fetch` returns the page as untrusted data. Add `--text` for its visible text (scripts and styles
removed, whitespace collapsed) or `--find REGEX` for case-insensitive matches with surrounding
context, so large pages do not need ad-hoc post-processing. Everything returned remains untrusted."""
import argparse
import hashlib
import io
import ipaddress
import json
import os
import re
import signal
import socket
import ssl
import subprocess
import sys
import tempfile
from http.client import parse_headers, responses
from html.parser import HTMLParser
from urllib.error import HTTPError, URLError
from urllib.parse import urljoin, urlsplit
from urllib.request import HTTPRedirectHandler, HTTPSHandler, build_opener


PATHS = {
    "developer.adobe.com": r"/commerce(?:/.*)?",
    "experienceleague.adobe.com": r"/(?:(?:[a-z]{2}/)?docs/commerce-[A-Za-z0-9-]+(?:/.*)?|en/browse/commerce)",
    "devdocs.magento.com": r"/(?:guides/v?[0-9]+\.[0-9]+(?:\.[0-9]+)?(?:/.*)?|index\.html)",
    "repo.magento.com": r"/.*",
    "github.com": r"/(?:magento|adobe-commerce)(?:/[A-Za-z0-9_.-]+)*",
}


METADATA_ADDRESSES = {ipaddress.ip_address(a) for a in ("169.254.169.254", "169.254.170.2", "fd00:ec2::254")}


def note_egress(host, result, reason=None):
    """Record the outbound attempt in the tool audit log when the logger is installed."""
    try:
        from tool_audit import note_egress as record
    except ImportError:
        return
    record(host, 443, "https", result, reason)


def resolve_public(host):
    """Resolve the approved host and refuse any non-public destination (SSRF, metadata, rebinding)."""
    try:
        addresses = {ipaddress.ip_address(info[4][0].split("%")[0])
                     for info in socket.getaddrinfo(host, 443, type=socket.SOCK_STREAM)}
    except (socket.gaierror, ValueError) as error:
        note_egress(host, "blocked", "unresolved")
        raise ValueError("approved host did not resolve") from error
    for address in addresses:
        mapped = getattr(address, "ipv4_mapped", None) or address
        if mapped in METADATA_ADDRESSES or not mapped.is_global:
            note_egress(host, "blocked", "non-public-address")
            raise ValueError("approved host resolves to a non-public or metadata address")
    return sorted(str(address) for address in addresses)


def validate(url):
    if not isinstance(url, str) or not url.isascii() or re.search(r"[\s\\%<>\"'`]", url):
        raise ValueError("invalid URL characters or encoding")
    parts = urlsplit(url)
    if (parts.scheme != "https" or parts.username is not None or parts.password is not None
            or parts.port is not None or parts.netloc != parts.hostname
            or parts.query or parts.fragment):
        raise ValueError("HTTPS exact host without credentials, port, query or fragment required")
    if parts.hostname not in PATHS or not re.fullmatch(PATHS[parts.hostname], parts.path):
        raise ValueError("unapproved host or path")
    if not re.fullmatch(r"/[A-Za-z0-9_./-]*", parts.path):
        raise ValueError("unexpected path characters")
    if any(segment in (".", "..") for segment in parts.path.split("/")) or "//" in parts.path:
        raise ValueError("ambiguous path")
    return url


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def tls_context():
    if os.environ.get("SSL_CERT_FILE") or os.environ.get("SSL_CERT_DIR"):
        return ssl.create_default_context(cafile=os.environ.get("SSL_CERT_FILE"),
                                          capath=os.environ.get("SSL_CERT_DIR"))
    context = ssl.create_default_context()
    if context.get_ca_certs():
        return context
    # Some standalone Python installations do not discover the OS trust bundle.
    for bundle in ("/etc/ssl/cert.pem", "/etc/ssl/certs/ca-certificates.crt",
                   "/etc/pki/tls/certs/ca-bundle.crt"):
        if os.path.isfile(bundle):
            context.load_verify_locations(cafile=bundle)
            if context.get_ca_certs():
                return context
    raise ssl.SSLError("No trusted CA certificates found; configure SSL_CERT_FILE "
                       "or SSL_CERT_DIR with your approved CA trust store.")


def validate_egress(url):
    try:
        return validate(url)
    except ValueError:
        try:
            host = urlsplit(url).hostname or "invalid"
        except ValueError:
            host = "invalid"
        note_egress(host, "blocked", "not-allowlisted")
        raise


def fetch(url):
    validate_egress(url)
    opener = build_opener(NoRedirect(), HTTPSHandler(context=tls_context()))
    for attempt in range(6):
        validate_egress(url)
        resolve_public(urlsplit(url).hostname)
        note_egress(urlsplit(url).hostname, "allowed")
        try:
            with opener.open(url, timeout=20) as response:
                validate(response.geturl())
                data = response.read(2_000_001)
                if len(data) > 2_000_000:
                    raise ValueError("research response exceeds size limit")
                return {"url": url, "sha256": hashlib.sha256(data).hexdigest(),
                        "retrieval_method": "controlled-http",
                        "untrusted_data": data.decode("utf-8", errors="strict")}
        except HTTPError as error:
            if error.code == 403:
                result = fetch_curl(url, max_requests=6 - attempt)
                result["fallback_reason"] = {"error": "HTTPError", "status": 403}
                return result
            if error.code not in (301, 302, 303, 307, 308):
                raise
            location = error.headers.get("Location")
            if not location:
                raise ValueError("redirect without target")
            # Validate before the next network request, not after fetching.
            url = validate_egress(urljoin(url, location))
    raise ValueError("too many redirects")


def fetch_curl(url, *, max_requests=6):
    for _ in range(max_requests):
        validate_egress(url)
        pinned = resolve_public(urlsplit(url).hostname)[0]
        note_egress(urlsplit(url).hostname, "allowed")
        with tempfile.TemporaryDirectory(prefix="commerce-upgrade-research-") as directory:
            body_path = os.path.join(directory, "body")
            headers_path = os.path.join(directory, "headers")
            command = [
                "curl", "--disable", "--silent", "--show-error", "--proto", "=https",
                "--max-time", "20", "--max-filesize", "2000000", "--max-redirs", "0",
                "--output", body_path, "--dump-header", headers_path,
                "--write-out", "%{http_code}",
            ]
            for variable, flag in (("SSL_CERT_FILE", "--cacert"), ("SSL_CERT_DIR", "--capath")):
                if os.environ.get(variable):
                    command.extend([flag, os.environ[variable]])
            host = urlsplit(url).hostname
            command.extend(["--resolve", f"{host}:443:{pinned}", "--url", url])
            try:
                completed = subprocess.run(command, capture_output=True, timeout=25, check=False)
            except subprocess.TimeoutExpired as error:
                raise TimeoutError("Controlled curl retrieval timed out.") from error
            if completed.returncode:
                raise OSError(f"Controlled curl retrieval failed (exit {completed.returncode}): "
                              f"{completed.stderr.decode('utf-8', errors='replace')[:1000]}")
            status_text = completed.stdout.decode("ascii", errors="strict")
            if not re.fullmatch(r"[0-9]{3}", status_text):
                raise ValueError("Invalid HTTP status from controlled curl retrieval.")
            status = int(status_text)
            if status in (301, 302, 303, 307, 308):
                with open(headers_path, "rb") as stream:
                    headers_data = stream.read(65_537)
                if len(headers_data) > 65_536:
                    raise ValueError("Research response headers exceed size limit.")
                blocks = [block for block in headers_data.split(b"\r\n\r\n") if block.strip()]
                if not blocks:
                    raise ValueError("Redirect without response headers.")
                status_line, separator, header_lines = blocks[-1].partition(b"\r\n")
                if not separator or not re.match(rb"HTTP/\S+ " + str(status).encode() + rb"(?: |$)",
                                                 status_line):
                    raise ValueError("Invalid redirect response headers.")
                headers = parse_headers(io.BytesIO(header_lines + b"\r\n\r\n"))
                locations = headers.get_all("Location", [])
                if len(locations) != 1:
                    raise ValueError("Redirect requires exactly one target.")
                url = validate_egress(urljoin(url, locations[0]))
                continue
            if status != 200:
                raise HTTPError(url, status, responses.get(status, "HTTP request rejected"), {}, None)
            with open(body_path, "rb") as stream:
                data = stream.read(2_000_001)
            if len(data) > 2_000_000:
                raise ValueError("Research response exceeds size limit.")
            return {"url": url, "sha256": hashlib.sha256(data).hexdigest(),
                    "retrieval_method": "controlled-curl",
                    "untrusted_data": data.decode("utf-8", errors="strict")}
    raise ValueError("Too many redirects in controlled curl retrieval.")


class OfficialLinks(HTMLParser):
    def __init__(self, source_url):
        super().__init__()
        self.source_url = validate(source_url)
        self.links = []
        self.seen = set()

    def handle_starttag(self, tag, attrs):
        attributes = dict(attrs)
        if tag != "a" and not (tag == "link" and
                              "canonical" in (attributes.get("rel") or "").lower().split()):
            return
        href = attributes.get("href")
        if not href:
            return
        try:
            candidate = validate(urljoin(self.source_url, href))
        except ValueError:
            # Navigation can contain off-list links; never fetch or expose those candidates.
            return
        if candidate not in self.seen:
            self.seen.add(candidate)
            self.links.append(candidate)


def discover_links(url):
    evidence = fetch(url)
    parser = OfficialLinks(evidence["url"])
    parser.feed(evidence["untrusted_data"])
    parser.close()
    return {**{key: value for key, value in evidence.items() if key != "untrusted_data"},
            "links": parser.links}


def _redact(value):
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
    from pii_redact import redact_value
    return redact_value(value)


def escaped_json(value):
    return (json.dumps(value, ensure_ascii=True).replace("<", "\\u003c")
            .replace(">", "\\u003e").replace("&", "\\u0026"))


BLOCK_TAGS = {"p", "div", "br", "li", "ul", "ol", "tr", "td", "th", "table", "section", "article",
              "h1", "h2", "h3", "h4", "h5", "h6", "pre", "blockquote", "header", "footer", "nav"}
SKIPPED_TAGS = {"script", "style", "noscript", "template"}
FIND_TIMEOUT_SECONDS = 10
MAX_PATTERN_LENGTH = 200


class TextExtractor(HTMLParser):
    """Visible text of an HTML page: no scripts or styles, whitespace collapsed."""

    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.parts = []
        self.skip = 0

    def handle_starttag(self, tag, attrs):
        if tag in SKIPPED_TAGS:
            self.skip += 1
        elif tag in BLOCK_TAGS:
            self.parts.append(" ")

    def handle_endtag(self, tag):
        if tag in SKIPPED_TAGS and self.skip:
            self.skip -= 1
        elif tag in BLOCK_TAGS:
            self.parts.append(" ")

    def handle_data(self, data):
        if not self.skip:
            self.parts.append(data)


def html_to_text(html):
    extractor = TextExtractor()
    extractor.feed(html)
    extractor.close()
    return re.sub(r"\s+", " ", "".join(extractor.parts)).strip()


def find_excerpts(text, pattern, context, limit):
    """Case-insensitive regex matches with surrounding text; overlapping windows are merged."""
    if not isinstance(pattern, str) or not pattern or len(pattern) > MAX_PATTERN_LENGTH:
        raise ValueError("--find needs a regular expression of 1 to %d characters" % MAX_PATTERN_LENGTH)
    try:
        compiled = re.compile(pattern, re.IGNORECASE)
    except re.error as error:
        raise ValueError("--find is not a valid regular expression: %s" % error) from error

    def too_slow(signum, frame):
        raise ValueError("--find pattern took too long; use a simpler expression")

    use_alarm = hasattr(signal, "setitimer")
    if use_alarm:
        previous = signal.signal(signal.SIGALRM, too_slow)
        signal.setitimer(signal.ITIMER_REAL, FIND_TIMEOUT_SECONDS)
    try:
        windows, total = [], 0
        for match in compiled.finditer(text):
            total += 1
            start, end = max(0, match.start() - context), min(len(text), match.end() + context)
            if windows and start <= windows[-1][1]:
                windows[-1][1] = max(windows[-1][1], end)
            else:
                windows.append([start, end])
    finally:
        if use_alarm:
            signal.setitimer(signal.ITIMER_REAL, 0)
            signal.signal(signal.SIGALRM, previous)
    return [text[start:end] for start, end in windows[:limit]], total, max(0, len(windows) - limit)


def shape_text_result(evidence, *, find=None, context=300, max_matches=8, max_chars=6000):
    """Replace the raw page by cleaned text or excerpts. Provenance (url, sha256) is kept, and
    everything returned is still untrusted page content."""
    text = html_to_text(evidence["untrusted_data"])
    shaped = {key: value for key, value in evidence.items() if key != "untrusted_data"}
    shaped["text_length"] = len(text)
    if find is not None:
        excerpts, total, omitted = find_excerpts(text, find, context, max_matches)
        shaped.update({"find": find, "match_count": total, "omitted_windows": omitted,
                       "untrusted_excerpts": excerpts})
    else:
        shaped.update({"truncated": len(text) > max_chars, "untrusted_text": text[:max_chars]})
    return shaped


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=("validate", "fetch", "links"))
    parser.add_argument("url")
    parser.add_argument("--text", action="store_true",
                        help="fetch only: return the page's visible text instead of its HTML")
    parser.add_argument("--find", metavar="REGEX",
                        help="fetch only: return case-insensitive matches with context (implies --text)")
    parser.add_argument("--context", type=int, default=300, help="characters around each --find match")
    parser.add_argument("--max-matches", type=int, default=8, help="most --find excerpts returned")
    parser.add_argument("--max-chars", type=int, default=6000, help="most characters returned by --text")
    args = parser.parse_args()
    try:
        text_mode = args.text or args.find is not None
        if text_mode and args.action != "fetch":
            raise ValueError("--text and --find apply only to the fetch action")
        if args.action == "validate":
            result = {"url": validate(args.url)}
        elif args.action == "links":
            result = discover_links(args.url)
        else:
            result = fetch(args.url)
            if text_mode:
                result = shape_text_result(
                    result, find=args.find, context=max(0, min(args.context, 2000)),
                    max_matches=max(1, min(args.max_matches, 50)), max_chars=max(100, min(args.max_chars, 50000)))
        print(escaped_json(_redact(result)))
        return 0
    except (ValueError, OSError, UnicodeError, URLError) as error:
        cause = error.reason if isinstance(error, URLError) else error
        if isinstance(error, HTTPError):
            diagnostic = {"error": "HTTPError", "status": error.code,
                          "message": responses.get(error.code, "HTTP request rejected")}
            diagnostic["failure_kind"] = ("http-not-found" if error.code == 404 else
                                          "http-access-denied" if error.code in (401, 403) else
                                          "http-error")
        else:
            diagnostic = {"error": type(cause).__name__, "message": str(cause)}
        diagnostic["research_status"] = "unverified"
        print(escaped_json(diagnostic), file=sys.stderr)
        return 1


if __name__ == "__main__":
    from tool_audit import logged_main
    sys.exit(logged_main("research_url", main))

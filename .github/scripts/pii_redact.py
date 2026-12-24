# Copyright 2026 Adobe. All rights reserved.
# Licensed under the Apache License, Version 2.0.
# https://www.apache.org/licenses/LICENSE-2.0
# SPDX-License-Identifier: Apache-2.0
"""Redact PII and credential-shaped values before text reaches model context.

This is a deterministic, pattern-based filter, not a data-classification system. It catches
common shapes (emails, tokens, private keys, URL credentials) and cannot
recognize free-form names or postal addresses; keep production customer data out of the
local database and checkout instead of relying on it.
"""
import re
import sys

sys.dont_write_bytecode = True

PATTERNS = (
    ("private-key", re.compile(r"-----BEGIN [A-Z ]*PRIVATE KEY-----.*?(?:-----END [A-Z ]*PRIVATE KEY-----|\Z)", re.S)),
    ("jwt", re.compile(r"\beyJ[\w-]{10,}\.[\w-]{10,}\.[\w-]+")),
    ("token", re.compile(r"\b(?:ghp|gho|ghs|ghu|github_pat|xox[abprs]|sk|AKIA)[-_A-Za-z0-9]{16,}")),
    ("bearer", re.compile(r"(?i)\bbearer\s+[A-Za-z0-9._~+/=-]{12,}")),
    ("url-credentials", re.compile(r"(?<=://)[^/\s:@]+:[^/\s@]+(?=@)")),
    ("secret", re.compile(
        r"(?i)(?P<k>(?:[\w.-]*(?:pass(?:word|wd)?|secret|(?<![\w.-])key(?=[\"']?\s*(?:=>|[:=])\s*[\"']?[A-Za-z0-9+/=_-]{16,})|api[_-]?key|access[_-]?key|private[_-]?key|token|crypt|authorization)"
        r"[\w.-]*)[\"']?\s*(?:=>|[:=])\s*)(?P<q>[\"']?)(?![{\[]redacted)(?![{])(?P<v>[^\s\"',;)\]}]{4,})(?P=q)")),
    ("email", re.compile(r"\b[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}\b")),
)


def redact_text(text):
    for label, pattern in PATTERNS:
        if label == "secret":
            text = pattern.sub(lambda m: "%s%s[redacted-secret]%s" % (m.group("k"), m.group("q"), m.group("q")), text)
        else:
            text = pattern.sub("[redacted-%s]" % label, text)
    return text


def redact_value(value):
    if isinstance(value, str):
        return redact_text(value)
    if isinstance(value, list):
        return [redact_value(item) for item in value]
    if isinstance(value, dict):
        return {key: redact_value(item) for key, item in value.items()}
    return value


if __name__ == "__main__":
    import sys
    sys.stdout.write(redact_text(sys.stdin.read()))

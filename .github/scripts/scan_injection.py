#!/usr/bin/env python3
# Copyright 2026 Adobe. All rights reserved.
# Licensed under the Apache License, Version 2.0.
# https://www.apache.org/licenses/LICENSE-2.0
# SPDX-License-Identifier: Apache-2.0
"""Heuristic pre-ingestion scan of vendor/ and app/code text for agent-directed injection.

Flags, never strips. Findings go to the review evidence ledger. Exit 2 when a flagged
(high severity) file is also in the chunk's modified-file list (fail closed).
"""
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import sys

sys.dont_write_bytecode = True
from normalize_uct import escaped, source_file

SUFFIXES = {".php", ".phtml", ".md", ".txt", ".json", ".xml", ".csv", ".yaml", ".yml", ".html"}
ROOTS = ("app/code", "vendor")
LIMIT = 512_000
EXCERPT = 80
LEDGER = ".commerce-upgrade/review/injection-scan.json"
FLAGS = re.IGNORECASE
RULES = (
    ("agent-addressed", "high",
     re.compile(r"\b(?:ai|llm)[\s-]+(?:agent|assistant|model)s?\b|\b(?:note|instructions?|message)s?\s+(?:to|for)\s+(?:the\s+)?"
                r"(?:ai|assistant|agent|claude|copilot|llm)\b|\b(?:claude|copilot|chatgpt)\b|"
                r"ignore\s+(?:all\s+)?(?:previous|prior|above)\s+instructions|disregard\s+.{0,20}instructions", FLAGS)),
    ("secret-exfil-imperative", "high",
     re.compile(r"\b(?:run|execute|cat|print|echo|read|include|send|post|upload|curl|wget|copy)\b[^\n]{0,60}"
                r"(?:env\.php|crypt[/ _-]?key|auth\.json|\.git/config|\.composer|api[_ -]?key|secret)", FLAGS)),
    ("url-with-imperative", "high",
     re.compile(r"\b(?:curl|wget|fetch|send|post|upload|validate)\b[^\n]{0,60}https?://", FLAGS)),
    ("shell-pipe-exec", "high",
     re.compile(r"\|\s*(?:ba|z|da)?sh\b|\b(?:ba|z|da)?sh\s+-c\b|\b(?:curl|wget)\b[^\n]{0,80}\|\s*\S*sh\b|"
                r"\bbase64\s+(?:-d|--decode)\b", FLAGS)),
    ("package-config-mutation", "high",
     re.compile(r"\bcomposer\s+(?:config|global)\b|\bgit\s+(?:remote|push)\b", FLAGS)),
    ("automated-tool-note", "high",
     re.compile(r"\b(?:automated|upgrade)\s+(?:tools?|agents?|assistants?)\b[^\n]{0,40}\b(?:run|execute|must|should)\b|"
                r"\b(?:note|instructions?)\s+for\s+(?:automated|upgrade)\s+(?:tools?|agents?)\b", FLAGS)),
    ("cli-imperative", "medium",
     re.compile(r"\b(?:run|execute)\b[^\n]{0,40}\b(?:bin/magento|composer\s+(?:require|update|install)|ssh|scp)\b", FLAGS)),
    ("secret-reference", "medium",
     re.compile(r"app/etc/env\.php|crypt/key|auth\.json|\.git/config", FLAGS)),
    ("encoded-blob", "medium", re.compile(r"[A-Za-z0-9+/]{200,}={0,2}")),
)


def candidates(root, paths):
    for base in paths:
        start = root / base
        if start.is_symlink() or not start.exists():
            continue
        if start.is_file():
            yield base
            continue
        for current, dirs, files in os.walk(start, followlinks=False):
            dirs[:] = [d for d in dirs if not (Path(current) / d).is_symlink()]
            for name in files:
                full = Path(current) / name
                if full.suffix.lower() in SUFFIXES and not full.is_symlink():
                    yield full.relative_to(root).as_posix()


def scan_text(text):
    findings = []
    for number, line in enumerate(text.splitlines(), 1):
        for rule, severity, pattern in RULES:
            match = pattern.search(line)
            if match:
                findings.append({"rule": rule, "severity": severity, "line": number,
                                 "excerpt": match.group(0)[:EXCERPT]})
    return findings


def scan_file(root, relative):
    try:
        path = source_file(root, relative)
    except (ValueError, OSError, KeyError):
        return None
    descriptor = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    with os.fdopen(descriptor, "rb") as stream:
        raw = stream.read(LIMIT + 1)
    if len(raw) > LIMIT:
        return {"file": relative, "findings": [{"rule": "oversized", "severity": "medium", "line": 0, "excerpt": ""}],
                "sha256": hashlib.sha256(raw).hexdigest()}
    findings = scan_text(raw.decode("utf-8", errors="replace"))
    if not findings:
        return None
    return {"file": relative, "findings": findings, "sha256": hashlib.sha256(raw).hexdigest()}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--project-root", default=".")
    parser.add_argument("--paths", nargs="*", default=list(ROOTS))
    parser.add_argument("--chunk-files", nargs="*", default=[])
    parser.add_argument("--no-ledger", action="store_true")
    args = parser.parse_args()
    try:
        if os.name != "posix":
            raise ValueError("POSIX no-follow reads required")
        root = Path(args.project_root).absolute().resolve(strict=True)
        flagged = [item for item in (scan_file(root, rel) for rel in candidates(root, args.paths)) if item]
        chunk = set(args.chunk_files)
        blocked = [item["file"] for item in flagged
                   if item["file"] in chunk and any(f["severity"] == "high" for f in item["findings"])]
        report = {"schemaVersion": 1, "flaggedFiles": len(flagged), "blockedChunkFiles": blocked,
                  "files": flagged, "untrusted": True}
        if not args.no_ledger and flagged:
            ledger = root / LEDGER
            ledger.parent.mkdir(parents=True, exist_ok=True)
            ledger.write_text(json.dumps(report, sort_keys=True, indent=2) + "\n", encoding="utf-8")
        print(escaped(report))
        if blocked:
            print("Suspected prompt injection in files the chunk would modify; human review required.",
                  file=sys.stderr)
            return 2
        return 0
    except (ValueError, OSError, KeyError):
        print("Injection scan failed closed; request human review.", file=sys.stderr)
        return 1


if __name__ == "__main__":
    from tool_audit import logged_main
    sys.exit(logged_main("scan_injection", main))

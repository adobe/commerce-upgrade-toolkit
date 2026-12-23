#!/usr/bin/env python3
# Copyright 2026 Adobe. All rights reserved.
# Licensed under the Apache License, Version 2.0.
# SPDX-License-Identifier: Apache-2.0
"""Mandatory security gate for AI-generated upgrade changes. See docs/security-gate.md.

gate    scan a reviewed plan's proposed files in an isolated copy, classify sensitive changes,
        write .commerce-upgrade/review/security-gate-*.json (never touches the Commerce project tree)
approve human-only (TTY) approval of sensitive changes after a passing scan
verify  re-check an accepted gate record (and optionally that the tree matches it)
final   independent post-upgrade scan of the current tree for every file changed by all hops
changed-scan  CI mode: scan files changed between two git revisions
"""
import argparse
import getpass
import hashlib
import json
import os
from pathlib import Path
import re
import select
import shutil
import subprocess
import sys
import tempfile
import time
from datetime import datetime, timezone

from normalize_uct import (contained, escaped, executable_hints, read_file_bytes, unique_object,
                           reject_constant)

HERE = Path(__file__).absolute().parent
RANKS = {"INFO": 0, "LOW": 1, "MEDIUM": 2, "HIGH": 3, "CRITICAL": 4}
SEMGREP_SEVERITY = {"ERROR": "HIGH", "WARNING": "MEDIUM", "INFO": "LOW"}
HASH = re.compile(r"[0-9a-f]{64}")
MAX_BYTES = 2_000_000
EXIT_OK, EXIT_INVALID, EXIT_BLOCKED, EXIT_APPROVAL = 0, 1, 2, 3


class GateError(Exception):
    pass


def require(condition, reason="invalid-input"):
    if not condition:
        raise GateError(reason)


def digest(raw):
    return hashlib.sha256(raw).hexdigest()


def parse_json(raw):
    return json.loads(raw, object_pairs_hook=unique_object, parse_constant=reject_constant)


def load_policy(timeout=None):
    path = HERE / "security-gate-policy.json"
    require(not any(p.is_symlink() for p in (path, *path.parents)), "policy-symlink")
    raw = read_file_bytes(path, MAX_BYTES)
    policy = parse_json(raw)
    require(type(policy) is dict and policy.get("schemaVersion") == 1, "policy-invalid")
    # The threshold may be stricter than HIGH but never weaker: High/Critical always block.
    require(policy.get("blockAtOrAbove") in RANKS and
            RANKS[policy["blockAtOrAbove"]] <= RANKS["HIGH"] and
            RANKS[policy["blockAtOrAbove"]] >= RANKS["LOW"], "policy-threshold-invalid")
    scanner = policy.get("scanner")
    require(type(scanner) is dict and type(scanner.get("command")) is list and
            all(isinstance(a, str) for a in scanner["command"]) and scanner["command"] and
            type(scanner.get("timeoutSeconds")) is int and 0 < scanner["timeoutSeconds"] <= 1800,
            "policy-scanner-invalid")
    require(type(policy.get("scannableExtensions")) is list, "policy-invalid")
    require(type(policy.get("ruleTargetPatterns")) is list and
            all(isinstance(p, str) and re.compile(p) for p in policy["ruleTargetPatterns"]),
            "policy-invalid")
    sensitive = policy.get("sensitive")
    require(type(sensitive) is dict, "policy-invalid")
    for key in ("pathPatterns", "contentPatterns", "phpContentPatterns"):
        require(type(sensitive.get(key)) is list, "policy-invalid")
        for pattern in sensitive[key]:
            re.compile(pattern)
    require(type(policy.get("authorizedOperators")) is list, "policy-invalid")
    approval = policy.get("approval")
    require(type(approval) is dict and type(approval.get("timeoutSeconds")) is int and
            30 <= approval["timeoutSeconds"] <= 900, "policy-approval-invalid")
    limit = approval.get("rateLimit")
    require(type(limit) is dict and type(limit.get("maxRequests")) is int and
            1 <= limit["maxRequests"] <= 100 and type(limit.get("windowSeconds")) is int and
            60 <= limit["windowSeconds"] <= 3600, "policy-approval-invalid")
    require(type(approval.get("highestRiskApprovals")) is int and
            2 <= approval["highestRiskApprovals"] <= 3 and
            type(approval.get("highestRiskPathPatterns")) is list and
            all(isinstance(p, str) and re.compile(p) for p in approval["highestRiskPathPatterns"]),
            "policy-approval-invalid")
    require(type(approval.get("minReviewSeconds")) is int and 1 <= approval["minReviewSeconds"] <= 600 and
            type(approval.get("highRiskSessionCap")) is int and 1 <= approval["highRiskSessionCap"] <= 50 and
            type(approval.get("highRiskSessionSeconds")) is int and
            600 <= approval["highRiskSessionSeconds"] <= 172800, "policy-approval-invalid")
    if timeout is not None:
        # A caller may only shorten the policy timeout, never extend it.
        require(type(timeout) is int and timeout > 0, "timeout-invalid")
        scanner["timeoutSeconds"] = min(timeout, scanner["timeoutSeconds"])
    # The binding hash covers the policy and the rule pack, so editing either invalidates
    # every previously recorded gate result and approval.
    rules_raw = read_file_bytes(rules_path(), MAX_BYTES)
    policy["_rulesSha256"] = digest(rules_raw)
    policy["_sha256"] = digest(raw + b"\0" + rules_raw)
    return policy


def rules_path():
    path = HERE / "semgrep-magento-security.yml"
    require(path.is_file() and not path.is_symlink(), "rules-missing")
    return path


def project_root(arg):
    root = Path(arg).absolute()
    require(root.is_dir() and not any(p.is_symlink() for p in (root, *root.parents)), "invalid-root")
    return root


def now():
    return datetime.now(timezone.utc).isoformat()


# ---------------------------------------------------------------- scanning

# Filled when the scanner binary cannot be started; shown by render() next to its blocker.
SCANNER_HINTS = []


def scanner_argv(policy, stage, override):
    template = override if override is not None else policy["scanner"]["command"]
    mapping = {"{rules}": str(rules_path()), "{target}": "."}
    argv = [mapping.get(arg, arg) for arg in template]
    return argv


def severity_of(result):
    extra = result.get("extra") if isinstance(result, dict) else None
    require(type(extra) is dict, "scanner-result-invalid")
    metadata = extra.get("metadata") if type(extra.get("metadata")) is dict else {}
    declared = metadata.get("commerce_upgrade_severity")
    if isinstance(declared, str) and declared.upper() in RANKS:
        return declared.upper()
    mapped = SEMGREP_SEVERITY.get(str(extra.get("severity", "")).upper())
    require(mapped is not None, "scanner-severity-unknown")
    return mapped


BENIGN_SKIP_REASONS = {"excluded_by_config", "wrong_language", "irrelevant_rule",
                       "cli_include_flags_do_not_match"}


def check_coverage(output, names, targets):
    """Every staged file must have been analysed; ignored, oversized or unparsable files fail closed."""
    paths = output.get("paths")
    require(type(paths) is dict and type(paths.get("scanned")) is list and
            type(paths.get("skipped", [])) is list, "scanner-coverage-unknown")
    wanted = set(names)
    scanned = set()
    for entry in paths["scanned"]:
        require(isinstance(entry, str), "scanner-coverage-unknown")
        scanned.add(entry.removeprefix("./"))
    for item in paths.get("skipped", []):
        require(type(item) is dict and isinstance(item.get("path"), str), "scanner-coverage-unknown")
        if item["path"].removeprefix("./") in wanted and \
                item.get("reason") not in BENIGN_SKIP_REASONS:
            raise GateError("scanner-skipped-input")
    # Files the rule pack targets must all appear in the analysed inventory. Other permitted files
    # (composer.json, services.yaml, docs) have no applicable rule and so are not required.
    required = {n for n in wanted if any(re.search(p, n) for p in targets)}
    require(required <= scanned, "scanner-coverage-partial" if scanned & required else "scanner-coverage-empty")


def run_scanner(policy, stage, override, names=()):
    """Run the configured scanner over `stage`; any anomaly raises GateError (fail closed)."""
    # An empty ignore file replaces Semgrep's default exclusions (tests/, node_modules/, ...).
    Path(stage, ".semgrepignore").write_text("# commerce-upgrade: scan every staged file\n", encoding="utf-8")
    argv = scanner_argv(policy, stage, override)
    try:
        result = subprocess.run(argv, cwd=stage, capture_output=True, text=True, check=False,
                                timeout=policy["scanner"]["timeoutSeconds"],
                                env={k: v for k, v in os.environ.items()
                                     if k in ("PATH", "HOME", "LANG", "LC_ALL", "TMPDIR",
                                              "PYTHONPATH", "VIRTUAL_ENV", "SEMGREP_USER_HOME")})
    except subprocess.TimeoutExpired:
        raise GateError("scanner-timeout") from None
    except (OSError, ValueError):
        SCANNER_HINTS[:] = executable_hints(argv[0]) if argv else []
        raise GateError("scanner-unavailable") from None
    if result.returncode != 0:
        raise GateError("scanner-failed")
    try:
        output = parse_json(result.stdout)
    except ValueError:
        raise GateError("scanner-output-invalid") from None
    require(type(output) is dict and type(output.get("results")) is list and
            type(output.get("errors")) is list, "scanner-output-invalid")
    require(output["errors"] == [], "scanner-reported-errors")
    check_coverage(output, names, policy["ruleTargetPatterns"])
    findings = []
    for item in output["results"]:
        require(type(item) is dict and isinstance(item.get("check_id"), str) and
                isinstance(item.get("path"), str) and type(item.get("start")) is dict and
                type(item["start"].get("line")) is int, "scanner-result-invalid")
        extra = item["extra"]
        metadata = extra.get("metadata") if type(extra.get("metadata")) is dict else {}
        findings.append({
            "file": item["path"].removeprefix("./"), "line": item["start"]["line"],
            "endLine": item["end"]["line"] if type(item.get("end")) is dict and
            type(item["end"].get("line")) is int else item["start"]["line"],
            "rule": item["check_id"].split(".commerce-upgrade.")[-1] if ".commerce-upgrade." in item["check_id"] else item["check_id"],
            "severity": severity_of(item),
            "message": str(extra.get("message", ""))[:500],
            "remediation": str(metadata.get("remediation", ""))[:500],
            "category": str(metadata.get("category", ""))[:80]})
    findings.sort(key=lambda f: (-RANKS[f["severity"]], f["file"], f["line"], f["rule"]))
    return findings


def blocking(policy, findings):
    floor = RANKS[policy["blockAtOrAbove"]]
    return [f for f in findings if RANKS[f["severity"]] >= floor and not f.get("baseline")]


def snippet(text_by_file, finding):
    """The finding's source lines with whitespace collapsed, or None when they cannot be located."""
    lines = text_by_file.get(finding["file"])
    start, end = finding["line"], finding.get("endLine", finding["line"])
    if lines is None or not 1 <= start <= end <= len(lines):
        return None
    return " ".join(" ".join(lines[start - 1:end]).split())


def mark_baseline(policy, after_files, before_files, findings, override):
    """Flag findings that already existed, unchanged, in the file's before-state.

    A finding is baseline only if the same rule fires on identical source lines in the same file
    before the change. It stays visible but does not block, so an edit is not held hostage to old
    code it did not touch. New or edited code, and CRITICAL findings, always block. Matching is
    one-to-one: each pre-existing finding excuses at most one current finding.
    """
    if not before_files or not findings:
        return findings
    before = scan_files(policy, before_files, override)
    decode = lambda files: {n: raw.decode("utf-8", errors="replace").splitlines() for n, raw in files}
    before_text, after_text = decode(before_files), decode(after_files)
    remaining = {}
    for f in before:
        key = (f["file"], f["rule"], snippet(before_text, f))
        if key[2] is not None:
            remaining[key] = remaining.get(key, 0) + 1
    for f in findings:
        key = (f["file"], f["rule"], snippet(after_text, f))
        if key[2] is not None and remaining.get(key, 0) > 0 and f["severity"] != "CRITICAL":
            remaining[key] -= 1
            f["baseline"] = True
    return findings


def scan_files(policy, files, override):
    """Copy (relative name, bytes) pairs into an isolated directory and scan them."""
    with tempfile.TemporaryDirectory(prefix="commerce-upgrade-security-") as stage:
        for name, raw in files:
            target = Path(stage) / name
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes(raw)
        if not files:
            return []
        return run_scanner(policy, stage, override, [name for name, _ in files])


def scannable(policy, name):
    return name.lower().endswith(tuple(policy["scannableExtensions"]))


XSI_TYPE = "{http://www.w3.org/2001/XMLSchema-instance}type"
SCHEMA_FILE = re.compile(r"(?:^|/)etc/db_schema\.xml$")
AUTHZ_MARKERS = ("ADMIN_RESOURCE", "_isAllowed", "->isAllowed(")
VAULT_TOKEN = re.compile(r"(?i)gateway_token|public_hash|GatewayToken|PublicHash")
ENCRYPTED_BACKEND = re.compile(r"Config\\+Model\\+Config\\+Backend\\+Encrypted")
# Reasons that always need the highest approval tier, because a model-written regression here is silent.
HIGHEST_REASONS = {"schema-destructive", "authorization-weakened", "encryption-removed",
                   "vault-token-changed"}


def _size(attrs, key):
    try:
        return int(attrs.get(key, ""))
    except ValueError:
        return None


def schema_regressions(before, after):
    """Destructive db_schema.xml edits: removed table/column/constraint/index, narrowed or retyped
    column, nullable true->false. A deleted file removes everything."""
    if not before:
        return []
    if any(b"<!DOCTYPE" in blob or b"<!ENTITY" in blob for blob in (before, after)):
        return ["unparseable"]
    from xml.etree import ElementTree

    def model(raw):
        tables = {}
        for table in ElementTree.fromstring(raw).iter("table"):
            columns = {c.get("name"): c.attrib for c in table if c.tag == "column"}
            keys = {(c.tag, c.get("referenceId")) for c in table if c.tag in ("constraint", "index")}
            tables[table.get("name")] = (columns, keys)
        return tables
    try:
        old = model(before)
        new = model(after) if after else {}
    except ElementTree.ParseError:
        return ["unparseable"]
    found = []
    for table, (columns, keys) in old.items():
        if table not in new:
            found.append("table removed: " + str(table))
            continue
        new_columns, new_keys = new[table]
        found += ["%s: %s removed" % (table, kind) + " " + str(ref) for kind, ref in sorted(
            keys - new_keys, key=str)]
        for column, attrs in columns.items():
            if column not in new_columns:
                found.append("%s.%s column removed" % (table, column))
                continue
            now_attrs = new_columns[column]
            if (attrs.get(XSI_TYPE) or attrs.get("type")) != (now_attrs.get(XSI_TYPE) or now_attrs.get("type")):
                found.append("%s.%s type changed" % (table, column))
            for key in ("length", "precision", "scale", "padding"):
                a, b = _size(attrs, key), _size(now_attrs, key)
                if a is not None and (b is None or b < a):
                    found.append("%s.%s %s narrowed" % (table, column, key))
            if attrs.get("nullable", "true") == "true" and now_attrs.get("nullable", "true") == "false":
                found.append("%s.%s nullable true->false" % (table, column))
    return found


def webapi_weakened(before, after):
    """True when a web API route now allows anonymous/self access it did not allow before."""
    from xml.etree import ElementTree

    def refs(raw):
        routes = {}
        for route in ElementTree.fromstring(raw).iter("route"):
            key = (route.get("url"), route.get("method"))
            routes[key] = {r.get("ref") for r in route.iter("resource")}
        return routes
    try:
        old, new = refs(before), refs(after)
    except ElementTree.ParseError:
        return True
    return any((new[key] & {"anonymous", "self"}) - old[key] for key in new if key in old)


def regression_reasons(name, raw, before):
    """Deterministic checks of what a model changed relative to the reviewed before-state."""
    if not before:
        return []
    lowered, reasons = name.lower(), []
    old = before.decode("utf-8", errors="replace")
    new = raw.decode("utf-8", errors="replace") if raw else ""
    if SCHEMA_FILE.search(name) and schema_regressions(before, raw):
        reasons.append("schema-destructive")
    if re.search(r"(?:^|/)etc/webapi\.xml$", name) and raw and webapi_weakened(before, raw):
        reasons.append("authorization-weakened")
    if lowered.endswith(".php"):
        if any(m in old for m in AUTHZ_MARKERS) and not any(m in new for m in AUTHZ_MARKERS):
            reasons.append("authorization-weakened")
        if "Encryptor" in old and "Encryptor" not in new:
            reasons.append("encryption-removed")
        if len(VAULT_TOKEN.findall(old)) != len(VAULT_TOKEN.findall(new)):
            reasons.append("vault-token-changed")
    if lowered.endswith(".xml") and len(ENCRYPTED_BACKEND.findall(old)) > len(ENCRYPTED_BACKEND.findall(new)):
        reasons.append("encryption-removed")
    return reasons


def sensitive_reasons(policy, name, raw, flagged=False, before=None):
    rules = policy["sensitive"]
    reasons = []
    if flagged:
        reasons.append("plan-marked-sensitive")
    if any(re.search(p, name) for p in rules["pathPatterns"]):
        reasons.append("sensitive-path")
    lowered = name.lower()
    patterns = rules["contentPatterns"] if lowered.endswith(".xml") else \
        rules["phpContentPatterns"] if lowered.endswith((".php", ".phtml")) else []
    # Removing security-sensitive code is as sensitive as adding it, so the before-state counts.
    for blob in (raw, before):
        text = blob.decode("utf-8", errors="replace") if blob else ""
        if text and any(re.search(p, text) for p in patterns):
            reasons.append("sensitive-content")
            break
    reasons += regression_reasons(name, raw, before)
    return reasons


# ---------------------------------------------------------------- plan handling

def load_plan(root, plan_arg):
    require(isinstance(plan_arg, str) and
            re.fullmatch(r"\.commerce-upgrade/review/[A-Za-z0-9_.-]+\.json", plan_arg), "invalid-plan-path")
    raw = read_file_bytes(contained(root, plan_arg), MAX_BYTES)
    plan = parse_json(raw)
    require(type(plan) is dict, "invalid-plan")
    for key in ("agent", "kind", "hop", "chunk", "changes"):
        require(key in plan, "invalid-plan")
    require(type(plan["hop"]) is int and plan["hop"] > 0 and type(plan["chunk"]) is int and
            0 <= plan["chunk"] <= 6 and type(plan["changes"]) is list and plan["changes"],
            "invalid-plan")
    seen = set()
    for change in plan["changes"]:
        require(type(change) is dict and isinstance(change.get("path"), str), "invalid-plan")
        require(change["path"] not in seen, "invalid-plan")
        seen.add(change["path"])
        require(not change["path"].startswith(("vendor/", ".commerce-upgrade/")), "forbidden-path")
        contained(root, change["path"], must_exist=False)
        for stage in ("before", "after"):
            ref, sha = change.get(stage), change.get(stage + "Sha256")
            require((ref is None) == (sha is None), "invalid-plan")
            if ref is not None:
                require(isinstance(ref, str) and re.fullmatch(r"\.commerce-upgrade/review/[A-Za-z0-9_.-]+", ref) and
                        isinstance(sha, str) and HASH.fullmatch(sha), "invalid-plan")
        require(change.get("before") is not None or change.get("after") is not None, "invalid-plan")
        require(type(change.get("sensitive", False)) is bool, "invalid-plan")
    return plan, digest(raw)


def finding_key(plan):
    """A retry supersedes a rejected plan only for the same finding: its reviewed issue, else its file set."""
    issue = plan["changes"][0].get("issue")
    if type(issue) is dict and isinstance(issue.get("kind"), str) and isinstance(issue.get("id"), (int, str)):
        return "issue:%s:%s" % (issue["kind"], issue["id"])
    return "paths:" + ",".join(sorted(c["path"] for c in plan["changes"]))


def proposed_files(root, plan):
    """Return (scan files, deleted paths, per-change records) from the plan's reviewed fixtures."""
    files, deleted, changes = [], [], []
    for change in plan["changes"]:
        raw = b""
        if change["after"] is None:
            deleted.append(change["path"])
        else:
            raw = read_file_bytes(contained(root, change["after"]), MAX_BYTES)
            require(digest(raw) == change["afterSha256"], "fixture-hash-mismatch")
            files.append((change["path"], raw))
        changes.append((change, raw))
    return files, deleted, changes


def record_path(root, plan, plan_sha):
    name = "security-gate-hop%d-chunk%d-%s.json" % (plan["hop"], plan["chunk"], plan_sha[:12])
    return root / ".commerce-upgrade" / "review" / name


def approval_path(root, plan, plan_sha):
    name = "security-approval-hop%d-chunk%d-%s.json" % (plan["hop"], plan["chunk"], plan_sha[:12])
    return root / ".commerce-upgrade" / "review" / name


def write_json(path, value):
    path.parent.mkdir(parents=True, exist_ok=True)
    require(not path.is_symlink(), "artifact-symlink")
    # mkstemp creates a fresh 0600 file (O_EXCL), so a pre-planted symlink is never followed.
    handle, temporary = tempfile.mkstemp(dir=path.parent, prefix=path.name + ".", suffix=".tmp")
    try:
        with os.fdopen(handle, "w", encoding="utf-8") as stream:
            stream.write(json.dumps(value, indent=2, sort_keys=True) + "\n")
        os.replace(temporary, path)
    except BaseException:
        if os.path.lexists(temporary):
            os.unlink(temporary)
        raise


def read_json(path):
    if not path.is_file() or path.is_symlink():
        return None
    try:
        return parse_json(read_file_bytes(path, MAX_BYTES))
    except (ValueError, OSError):
        return None


def required_approvals(policy, sensitive):
    """Highest-risk paths (auth, payment, encryption, ACL, API, app/etc) need distinct reviewers."""
    approval = policy["approval"]
    patterns = [re.compile(p) for p in approval["highestRiskPathPatterns"]]
    highest = any(p.search(change["path"]) for change, _ in sensitive for p in patterns) or \
        any(r in HIGHEST_REASONS for _, reasons in sensitive for r in (reasons or ()))
    return (approval["highestRiskApprovals"] if highest else 1), ("highest" if highest else "high")


RISK_CLASSES = (
    ("schema", re.compile(r"(?:^|/)etc/db_schema(?:_whitelist)?\.(?:xml|json)$|(?:^|/)Setup/Patch/")),
    ("api-contract", re.compile(r"(?:^|/)etc/(?:adminhtml/)?(?:acl|webapi)\.xml$|(?:^|/)etc/schema[^/]*\.graphqls$")),
    ("payment", re.compile(r"(?i)(?:^|/)(?:Payment|Paypal|Braintree|Vault|Gateway)[^/]*/|(?:^|/)Model/Ui/")),
    ("encryption", re.compile(r"(?i)(?:Encrypt|Crypt|KeyManagement)|(?:^|/)app/etc/env\.php$")),
)


def risk_classes(paths):
    return sorted({name for path in paths for name, pattern in RISK_CLASSES if pattern.search(path)})


def session_cap_reached(root, policy, plan_sha, classes):
    """Class that has already used its per-session quota of fully reviewed highest-tier approvals."""
    approval, current = policy["approval"], time.time()
    cap = approval["highRiskSessionCap"]
    done = {}
    for event in read_decisions(root):
        if (event.get("event") in ("approved", "partially-approved") and event.get("tier") == "highest" and
                current - event["ts"] < approval["highRiskSessionSeconds"] and
                event.get("planSha256") != plan_sha):
            for name in event.get("classes", []):
                done.setdefault(name, set()).add(event.get("planSha256"))
    return next((name for name in classes if len(done.get(name, ())) >= cap), None)


def approvers_of(record):
    listed = record.get("approvers")
    if isinstance(listed, list):
        return [a.get("operator") for a in listed if type(a) is dict]
    return [record.get("operator")]


def valid_approval(root, policy, plan, plan_sha, sensitive):
    record = read_json(approval_path(root, plan, plan_sha))
    if type(record) is not dict:
        return False
    operator = record.get("operator")
    approvers = approvers_of(record)
    expected = {c["path"]: c.get("afterSha256") for c, _ in sensitive}
    needed, _ = required_approvals(policy, sensitive)
    return (record.get("schemaVersion") == 1 and record.get("planSha256") == plan_sha and
            record.get("policySha256") == policy["_sha256"] and record.get("interactive") is True and
            record.get("decision") == "approved" and isinstance(operator, str) and operator and
            all(isinstance(a, str) and a for a in approvers) and len(set(approvers)) >= needed and
            all(not policy["authorizedOperators"] or a in policy["authorizedOperators"]
                for a in approvers) and
            record.get("files") == expected)


def prior_chunk_blockers(root, plan):
    latest = {}
    for path in sorted((root / ".commerce-upgrade" / "review").glob("security-gate-hop%d-chunk*.json" % plan["hop"])):
        record = read_json(path)
        if type(record) is not dict or not isinstance(record.get("recordedAt"), str):
            continue
        chunk = record.get("chunk")
        if type(chunk) is int and chunk < plan["chunk"]:
            key = (chunk, record.get("finding") if isinstance(record.get("finding"), str) else "paths:" + ",".join(record.get("paths") or []))
            if key not in latest or record["recordedAt"] >= latest[key]["recordedAt"]:
                latest[key] = record
    return ["previous-chunk-%d-not-accepted:%s" % key
            for key, record in sorted(latest.items()) if record.get("status") != "accepted"]


def recovery(root, changes):
    """Describe, never perform, the recovery for a rejected plan."""
    notes = []
    for change, _ in changes:
        target = root / change["path"]
        current = digest(target.read_bytes()) if target.is_file() and not target.is_symlink() else None
        applied = (current == change.get("afterSha256") if change.get("after") is not None
                   else not target.exists() and not target.is_symlink())
        if applied:
            state = "applied-rejected: revert only this file to its reviewed before-state by hand"
        elif current == change.get("beforeSha256"):
            state = "not-applied: no action needed"
        else:
            state = "diverged: contains other edits; do not overwrite, review manually"
        notes.append({"path": change["path"], "state": state})
    return notes


def build_report(kind, status, blockers, findings, policy, extra):
    return {"schemaVersion": 1, "kind": kind, "status": status, "recordedAt": now(),
            "blockAtOrAbove": policy["blockAtOrAbove"], "blockers": blockers,
            "counts": {s: sum(1 for f in findings if f["severity"] == s) for s in RANKS},
            "baselined": sum(1 for f in findings if f.get("baseline")),
            "findings": findings, **extra}


def render(report):
    lines = ["Security gate: %s (%s)" % (report["status"].upper(), report["kind"]),
             "Blocks at or above %s" % report["blockAtOrAbove"]]
    for blocker in report["blockers"]:
        lines.append("BLOCKER: " + blocker)
        if blocker == "scanner-unavailable":
            lines.extend("HINT: " + hint for hint in SCANNER_HINTS)
    if report["findings"]:
        lines.append("%-9s %-40s %-28s %s" % ("SEVERITY", "LOCATION", "RULE", "REMEDIATION"))
    for f in report["findings"]:
        lines.append("%-9s %-40s %-28s %s%s" % (f["severity"], "%s:%d" % (f["file"], f["line"]),
                                              f["rule"], f["remediation"] or f["message"],
                                              "  [baseline: pre-existing, not blocking]" if f.get("baseline") else ""))
    for item in report.get("sensitive", []):
        lines.append("SENSITIVE: %s (%s)" % (item["path"], ", ".join(item["reasons"])))
    for path in report.get("secretPaths", []):
        lines.append("SECRET PATH: %s (see docs/key-exposure-runbook.md)" % path)
    for item in report.get("recovery", []):
        lines.append("RECOVERY: %s -> %s" % (item["path"], item["state"]))
    for note in report.get("tamperNotes", []):
        lines.append("NOTE: " + note)
    return "\n".join(lines)


def review_receipt_valid(root, plan_sha):
    """True only when review_change_plan.py finished a review of this exact plan under the current write policy."""
    record = read_json(root / ".commerce-upgrade" / "review" / ("review-receipt-%s.json" % plan_sha[:12]))
    try:
        write_policy = digest(read_file_bytes(HERE / "write-policy.json", MAX_BYTES))
    except (ValueError, OSError):
        return False
    return (type(record) is dict and record.get("schemaVersion") == 1 and record.get("event") == "reviewed"
            and record.get("planSha256") == plan_sha and record.get("reviewPolicySha256") == write_policy)


def modified_before(root, policy, plan):
    """(path, bytes) of the reviewed before-state of each file the plan modifies in place."""
    pairs = []
    for change in plan["changes"]:
        if change.get("before") is not None and change.get("after") is not None and scannable(policy, change["path"]):
            raw = read_file_bytes(contained(root, change["before"]), MAX_BYTES)
            require(digest(raw) == change["beforeSha256"], "fixture-hash-mismatch")
            pairs.append((change["path"], raw))
    return pairs


def scan_plan(root, plan, plan_sha, policy, override):
    files, deleted, changes = proposed_files(root, plan)
    blockers, findings = [], []
    if not review_receipt_valid(root, plan_sha):
        blockers.append("review-missing")
    try:
        findings = scan_files(policy, files, override)
        findings = mark_baseline(policy, files, modified_before(root, policy, plan), findings, override)
        if blocking(policy, findings):
            blockers.append("blocking-findings")
    except GateError as error:
        blockers.append(str(error))
    blockers += prior_chunk_blockers(root, plan)
    sensitive = []
    for change, raw in changes:
        before = None
        if change.get("before") is not None:
            before = read_file_bytes(contained(root, change["before"]), MAX_BYTES)
            require(digest(before) == change["beforeSha256"], "fixture-hash-mismatch")
        reasons = sensitive_reasons(policy, change["path"], raw, change.get("sensitive", False), before)
        if reasons:
            sensitive.append((change, reasons))
    return files, deleted, changes, findings, blockers, sensitive


# ---------------------------------------------------------------- commands

def cmd_gate(args):
    root, policy = project_root(args.project_root), load_policy(getattr(args, 'timeout_seconds', None))
    plan, plan_sha = load_plan(root, args.plan)
    files, deleted, changes, findings, blockers, sensitive = scan_plan(
        root, plan, plan_sha, policy, args.scanner_cmd)
    approved = bool(sensitive) and valid_approval(root, policy, plan, plan_sha,
                                                  [(c, None) for c, _ in sensitive])
    if blockers:
        status = "blocked"
    elif sensitive and not approved:
        status = "pending-approval"
    else:
        status = "accepted"
    report = build_report("chunk", status, blockers, findings, policy, {
        "planSha256": plan_sha, "policySha256": policy["_sha256"],
        "rulesSha256": policy["_rulesSha256"], "hop": plan["hop"],
        "chunk": plan["chunk"], "scannerOverride": args.scanner_cmd is not None,
        "finding": finding_key(plan), "paths": sorted(c["path"] for c, _ in changes), "deleted": sorted(deleted),
        "sensitive": [{"path": c["path"], "reasons": r, "afterSha256": c.get("afterSha256")}
                      for c, r in sensitive],
        "approval": "granted" if approved else ("required" if sensitive else "not-required"),
        "recovery": recovery(root, changes) if blockers else []})
    write_json(record_path(root, plan, plan_sha), report)
    print(render(report))
    if status == "pending-approval":
        print("Human approval required: run `security_gate.py approve %s --expected-plan-sha256 %s` "
              "in an interactive terminal." % (args.plan, plan_sha))
    return {"accepted": EXIT_OK, "blocked": EXIT_BLOCKED, "pending-approval": EXIT_APPROVAL}[status]


DECISION_LOG = "approval-decisions.jsonl"
REASON_TEXT = {
    "plan-marked-sensitive": "the plan marks it as sensitive",
    "sensitive-path": "it touches a security-sensitive path (auth, payment, encryption, ACL, API or config)",
    "sensitive-content": "it references security-critical classes or settings",
    "schema-destructive": "it removes or narrows declarative schema (table, column, key, type, length or nullability)",
    "authorization-weakened": "it removes or weakens an authorization check or web API resource",
    "encryption-removed": "it removes the Encrypted backend model or Encryptor usage",
    "vault-token-changed": "it changes Vault gateway_token or public_hash handling",
}


def decision_log_path(root):
    return root / ".commerce-upgrade" / "review" / DECISION_LOG


def read_decisions(root):
    path = decision_log_path(root)
    if not path.is_file() or path.is_symlink():
        return []
    events = []
    for line in read_file_bytes(path, 20_000_000).decode("utf-8", "replace").splitlines():
        try:
            event = json.loads(line)
        except ValueError:
            continue
        if type(event) is dict and type(event.get("ts")) in (int, float):
            events.append(event)
    return events


def reviewer_identity():
    """Authenticated reviewer: the IMS/Okta user id when the operator exports it, else the OS user."""
    claimed = os.environ.get("COMMERCE_UPGRADE_USER_ID", "").strip()
    return claimed[:80] if claimed else getpass.getuser()


def log_decision(root, event, plan_sha, plan, **fields):
    """Append one hash-and-metadata-only record: no diffs, source or key material."""
    review = root / ".commerce-upgrade" / "review"
    review.mkdir(parents=True, exist_ok=True)
    require(not review.is_symlink(), "artifact-symlink")
    record = {"ts": time.time(), "at": now(), "event": event, "tool": "security_gate.approve",
              "planSha256": plan_sha, "hop": plan["hop"], "chunk": plan["chunk"],
              "finding": finding_key(plan), "requestedBy": str(plan["agent"])[:80]}
    record.update(fields)
    descriptor = os.open(decision_log_path(root), os.O_WRONLY | os.O_CREAT | os.O_APPEND |
                         getattr(os, "O_NOFOLLOW", 0), 0o600)
    with os.fdopen(descriptor, "a", encoding="utf-8") as stream:
        stream.write(json.dumps(record, sort_keys=True) + "\n")


def approval_queue_state(root, plan_sha, policy):
    """Return ('rate-limited'|'duplicate'|None) from the decision log."""
    events, current = read_decisions(root), time.time()
    limit = policy["approval"]["rateLimit"]
    recent = [e for e in events if e.get("event") == "requested" and
              current - e["ts"] < limit["windowSeconds"]]
    if len(recent) >= limit["maxRequests"]:
        return "rate-limited"
    window = policy["approval"]["timeoutSeconds"]
    for request in (e for e in recent if e.get("planSha256") == plan_sha and current - e["ts"] < window):
        resolved = any(e["ts"] >= request["ts"] and e.get("planSha256") == plan_sha and
                       e.get("event") in ("approved", "partially-approved", "denied", "timeout")
                       for e in events)
        if not resolved:
            return "duplicate"
    return None


def read_line(deadline):
    """Read one line from the terminal; None when the deadline passes (deny by default)."""
    remaining = deadline - time.monotonic()
    if remaining <= 0:
        return None
    ready, _, _ = select.select([sys.stdin], [], [], remaining)
    return sys.stdin.readline() if ready else None


def clean_reason(text):
    return "".join(c for c in text if c.isprintable()).strip()[:200]


def cmd_approve(args):
    root, policy = project_root(args.project_root), load_policy(getattr(args, 'timeout_seconds', None))
    plan, plan_sha = load_plan(root, args.plan)
    require(args.expected_plan_sha256 == plan_sha, "plan-hash-mismatch")
    files, deleted, changes, findings, blockers, sensitive = scan_plan(
        root, plan, plan_sha, policy, args.scanner_cmd)
    if blockers:
        print("Refusing approval: scan is blocked (%s)." % ", ".join(blockers), file=sys.stderr)
        return EXIT_BLOCKED
    if not sensitive:
        print("No sensitive changes; approval not applicable.")
        return EXIT_OK
    needed, tier = required_approvals(policy, sensitive)
    paths = [c["path"] for c, _ in sensitive]
    # Approval is only accepted from a live terminal, never from piped or agent-supplied input.
    if not (sys.stdin.isatty() and sys.stdout.isatty()):
        print("Approval requires an interactive terminal; treated as rejection.", file=sys.stderr)
        log_decision(root, "denied", plan_sha, plan, reason="non-interactive", tier=tier, files=paths)
        return EXIT_APPROVAL
    operator = reviewer_identity()
    if policy["authorizedOperators"] and operator not in policy["authorizedOperators"]:
        print("Operator is not authorized; treated as rejection.", file=sys.stderr)
        log_decision(root, "denied", plan_sha, plan, reason="operator-not-authorized",
                     reviewer=operator, tier=tier, files=paths)
        return EXIT_APPROVAL
    if str(plan["agent"]).lower() in (operator.lower(), getpass.getuser().lower()):
        print("The proposing agent cannot approve its own action; treated as rejection.", file=sys.stderr)
        log_decision(root, "denied", plan_sha, plan, reason="self-approval",
                     reviewer=operator, tier=tier, files=paths)
        return EXIT_APPROVAL
    existing = read_json(approval_path(root, plan, plan_sha))
    expected = {c["path"]: c.get("afterSha256") for c, _ in sensitive}
    prior = []
    if (type(existing) is dict and existing.get("planSha256") == plan_sha and
            existing.get("policySha256") == policy["_sha256"] and existing.get("files") == expected and
            existing.get("interactive") is True):
        prior = [a for a in existing.get("approvers", []) if type(a) is dict]
    if operator in [a.get("operator") for a in prior]:
        print("You already approved this plan; a different reviewer must give the next approval.",
              file=sys.stderr)
        log_decision(root, "denied", plan_sha, plan, reason="same-reviewer-repeat",
                     reviewer=operator, tier=tier, files=paths)
        return EXIT_APPROVAL
    state = approval_queue_state(root, plan_sha, policy)
    if state == "duplicate":
        print("An identical approval request is already pending; not queuing a duplicate.",
              file=sys.stderr)
        log_decision(root, "duplicate-suppressed", plan_sha, plan, reviewer=operator, tier=tier)
        return EXIT_APPROVAL
    if state == "rate-limited":
        limit = policy["approval"]["rateLimit"]
        print("ALERT: more than %d approval requests in %d seconds. The approval queue is paused; "
              "investigate the source before retrying." % (limit["maxRequests"], limit["windowSeconds"]),
              file=sys.stderr)
        log_decision(root, "rate-limited", plan_sha, plan, reviewer=operator, tier=tier)
        return EXIT_APPROVAL
    timeout = policy["approval"]["timeoutSeconds"]
    classes = risk_classes(paths)
    if tier == "highest":
        exhausted = session_cap_reached(root, policy, plan_sha, classes)
        if exhausted:
            print("Session cap reached: %d highest-risk '%s' changes were already approved in this review "
                  "session. Stop, take a break, and continue in a new session so each change keeps "
                  "real scrutiny." % (policy["approval"]["highRiskSessionCap"], exhausted), file=sys.stderr)
            log_decision(root, "session-cap-reached", plan_sha, plan, reviewer=operator, tier=tier,
                         classes=classes)
            return EXIT_APPROVAL
    if getattr(args, "approval_timeout_seconds", None) is not None:
        # A caller may only shorten the policy timeout, never extend it.
        require(type(args.approval_timeout_seconds) is int and args.approval_timeout_seconds > 0,
                "timeout-invalid")
        timeout = min(timeout, args.approval_timeout_seconds)
    log_decision(root, "requested", plan_sha, plan, reviewer=operator, tier=tier,
                 requiredApprovals=needed, files=paths, classes=classes)
    print("Approval request: security_gate approve (hop %d, chunk %d)" % (plan["hop"], plan["chunk"]))
    print("  Proposed by: %s (claimed by the plan, unauthenticated)" % escaped(str(plan["agent"])[:80]))
    print("  Finding:     %s" % escaped(finding_key(plan)))
    print("  Reviewer:    %s   Risk tier: %s   Approvals needed: %d (have %d)" %
          (operator, tier, needed, len(prior)))
    print("  Summary:     an AI agent proposes to change %d security-sensitive file(s):" % len(sensitive))
    for change, reasons in sensitive:
        before = (root / change["before"]).read_text("utf-8", "replace").count("\n") if change["before"] else 0
        after = (root / change["after"]).read_text("utf-8", "replace").count("\n") if change["after"] else 0
        print("    %s: lines %d -> %d, diff %s" % (
            escaped(change["path"]), before, after,
            change["diffSha256"][:12] if isinstance(change.get("diffSha256"), str) else "n/a"))
        print("      flagged because " + "; ".join(REASON_TEXT.get(r, r) for r in reasons))
    print("  No response within %d seconds is a denial." % timeout)
    print("Review the exact diffs first. Type exactly: APPROVE %s (or DENY to deny)" % plan_sha[:12])
    deadline = time.monotonic() + timeout
    shown_at = time.monotonic()
    try:
        answer = read_line(deadline)
        if answer is None:
            print("Approval timed out; denied by default.", file=sys.stderr)
            log_decision(root, "timeout", plan_sha, plan, reviewer=operator, tier=tier,
                         denialReason="timeout")
            return EXIT_APPROVAL
        answer = answer.strip()
        if answer == "APPROVE " + plan_sha[:12]:
            pass
        else:
            reason = ""
            if answer.upper() == "DENY":
                while not reason:
                    print("Reason for denial (required): ", end="", flush=True)
                    typed = read_line(deadline)
                    if typed is None:
                        print("\nApproval timed out; denied by default.", file=sys.stderr)
                        log_decision(root, "timeout", plan_sha, plan, reviewer=operator, tier=tier,
                                     denialReason="timeout")
                        return EXIT_APPROVAL
                    if typed == "":
                        reason = "no-reason-given"
                    reason = clean_reason(typed) or reason
            else:
                reason = "unrecognized-response" if answer else "no-response"
            print("Approval not granted; changes remain rejected.", file=sys.stderr)
            log_decision(root, "denied", plan_sha, plan, reviewer=operator, tier=tier, denialReason=reason)
            return EXIT_APPROVAL
    except (EOFError, KeyboardInterrupt):
        print("Approval not granted; changes remain rejected.", file=sys.stderr)
        log_decision(root, "denied", plan_sha, plan, reviewer=operator, tier=tier, denialReason="interrupted")
        return EXIT_APPROVAL
    review_seconds = round(time.monotonic() - shown_at, 1)
    fast = review_seconds < policy["approval"]["minReviewSeconds"]
    if fast:
        print("Note: approved after %.1fs, under the %ds minimum review time; this is flagged as a "
              "possible rubber-stamp in the audit log." % (review_seconds, policy["approval"]["minReviewSeconds"]))
    approvers = prior + [{"operator": operator, "approvedAt": now(), "reviewSeconds": review_seconds}]
    complete = len({a.get("operator") for a in approvers}) >= needed
    write_json(approval_path(root, plan, plan_sha), {
        "schemaVersion": 1, "decision": "approved" if complete else "pending-additional-approval",
        "interactive": True, "operator": approvers[0]["operator"], "approvers": approvers,
        "requiredApprovals": needed, "tier": tier,
        "planSha256": plan_sha, "policySha256": policy["_sha256"], "approvedAt": now(),
        "files": expected})
    log_decision(root, "approved" if complete else "partially-approved", plan_sha, plan,
                 reviewer=operator, tier=tier, requiredApprovals=needed, approvals=len(approvers),
                 reviewSeconds=review_seconds, fastApproval=fast, classes=classes)
    if not complete:
        print("Approval %d of %d recorded. A different reviewer must run `approve` again." %
              (len(approvers), needed))
        return EXIT_APPROVAL
    print("Approval recorded. Re-run `gate` to accept the chunk.")
    return EXIT_OK


def cmd_verify(args):
    root, policy = project_root(args.project_root), load_policy(getattr(args, 'timeout_seconds', None))
    plan, plan_sha = load_plan(root, args.plan)
    record = read_json(record_path(root, plan, plan_sha))
    require(type(record) is dict and record.get("planSha256") == plan_sha and
            record.get("policySha256") == policy["_sha256"], "no-gate-record")
    require(record.get("status") == "accepted" and record.get("blockers") == [], "gate-not-accepted")
    if record.get("sensitive"):
        flagged = [(c, None) for c in plan["changes"]
                   if c["path"] in {s["path"] for s in record["sensitive"]}]
        require(valid_approval(root, policy, plan, plan_sha, flagged), "approval-missing-or-invalid")
    if args.applied:
        for change in plan["changes"]:
            target = root / change["path"]
            if change["after"] is None:
                require(not target.exists(), "tree-drift")
            else:
                require(target.is_file() and not target.is_symlink() and
                        digest(read_file_bytes(target, MAX_BYTES)) == change["afterSha256"], "tree-drift")
    print("Security gate record verified for hop %d chunk %d." % (plan["hop"], plan["chunk"]))
    return EXIT_OK


def record_accepted(root, policy, plan, plan_sha):
    """True only for an accepted gate record bound to the current policy/rules and any needed approval."""
    record = read_json(record_path(root, plan, plan_sha))
    if (type(record) is not dict or record.get("status") != "accepted" or record.get("blockers") != [] or
            record.get("planSha256") != plan_sha or record.get("policySha256") != policy["_sha256"]):
        return False
    if record.get("sensitive"):
        paths = {s["path"] for s in record["sensitive"]}
        flagged = [(c, None) for c in plan["changes"] if c["path"] in paths]
        return valid_approval(root, policy, plan, plan_sha, flagged)
    return True


def git_text(root, *args):
    try:
        result = subprocess.run(["git", *args], cwd=root, capture_output=True, text=True, timeout=30,
                                check=False)
    except (OSError, subprocess.SubprocessError):
        return None
    return result.stdout if result.returncode == 0 else None


def session_tamper(root):
    """Detect agent-session tampering the instruction-level guardrails cannot prove absent.

    Blockers: core paths changed in git, or vendor/ changed while composer.lock did not.
    Notes (non-blocking, per-finding commits are expected): HEAD advanced or remote refs changed
    since the baseline recorded by the guard hook in .commerce-upgrade/session.lock.
    """
    blockers, notes = [], []
    if git_text(root, "rev-parse", "--git-dir") is None:
        return blockers, ["git-unavailable:tamper-checks-skipped"]
    status = git_text(root, "status", "--porcelain", "--untracked-files=all", "--", "vendor",
                      "lib/internal/Magento", "setup", "composer.lock") or ""
    changed = [line[3:].strip().strip('"') for line in status.splitlines() if len(line) > 3]
    for name in [n for n in changed if n.startswith(("lib/internal/Magento/", "setup/"))][:20]:
        blockers.append("core-path-modified:" + name)
    vendor = [n for n in changed if n.startswith("vendor/")]
    if vendor and "composer.lock" not in changed:
        blockers.append("vendor-modified-without-composer-lock-change:%d-files" % len(vendor))
    baseline = (read_json(root / ".commerce-upgrade" / "session.lock") or {}).get("baseline")
    if isinstance(baseline, dict):
        head = (git_text(root, "rev-parse", "HEAD") or "").strip()
        if baseline.get("head") and head and baseline["head"] != head:
            notes.append("git-head-advanced-during-session")
        refs = (git_text(root, "for-each-ref", "refs/remotes") or "").strip()
        if baseline.get("remoteRefs") is not None and baseline["remoteRefs"] != refs:
            notes.append("remote-refs-changed-during-session")
    else:
        notes.append("no-session-baseline:commit-and-ref-checks-skipped")
    return blockers, notes


def cmd_final(args):
    root, policy = project_root(args.project_root), load_policy(getattr(args, 'timeout_seconds', None))
    blockers, hops, loaded = [], [], []
    tamper_blockers, tamper_notes = session_tamper(root)
    blockers.extend(tamper_blockers)
    for plan_arg in args.plans:
        loaded.append(load_plan(root, plan_arg))
    loaded.sort(key=lambda item: (item[0]["hop"], item[0]["chunk"]))
    expected, sensitive_paths = {}, set()
    for plan, plan_sha in loaded:
        hops.append({"hop": plan["hop"], "chunk": plan["chunk"], "planSha256": plan_sha})
        if not record_accepted(root, policy, plan, plan_sha):
            blockers.append("chunk-gate-not-accepted:hop%d-chunk%d" % (plan["hop"], plan["chunk"]))
        record = read_json(record_path(root, plan, plan_sha))
        if type(record) is dict and type(record.get("sensitive")) is list:
            sensitive_paths |= {i["path"] for i in record["sensitive"] if isinstance(i, dict)}
        for change in plan["changes"]:
            expected[change["path"]] = change.get("afterSha256")  # last change wins
    files, deleted, drift = [], [], []
    for name, after_sha in sorted(expected.items()):
        target = contained(root, name, must_exist=False)
        present = target.exists() or target.is_symlink()
        if after_sha is None:
            deleted.append(name)
            if present:
                blockers.append("deleted-file-present:" + name)
            continue
        if not (target.is_file() and not target.is_symlink()):
            blockers.append("expected-file-missing:" + name)
            continue
        raw = read_file_bytes(target, MAX_BYTES)
        if digest(raw) != after_sha:
            drift.append(name)
            # Changed after its reviewed state: approval no longer covers it, and any file that
            # now reads as sensitive needs a new hash-bound plan and approval.
            if name in sensitive_paths or sensitive_reasons(policy, name, raw):
                blockers.append("sensitive-file-changed-after-approval:" + name)
        if scannable(policy, name):
            files.append((name, raw))
    findings = []
    try:
        findings = scan_files(policy, files, args.scanner_cmd)
        original = {}
        for plan, _ in loaded:
            for change in plan["changes"]:
                if change["path"] in original:
                    continue
                original[change["path"]] = None if change.get("before") is None else read_file_bytes(
                    contained(root, change["before"]), MAX_BYTES)
        before_files = [(n, original[n]) for n, _ in files if original.get(n) is not None]
        findings = mark_baseline(policy, files, before_files, findings, args.scanner_cmd)
        if blocking(policy, findings):
            blockers.append("blocking-findings")
    except GateError as error:
        blockers.append(str(error))
    fast = sum(1 for e in read_decisions(root) if e.get("event") in ("approved", "partially-approved") and
               e.get("fastApproval") is True)
    report = build_report("post-upgrade", "blocked" if blockers else "accepted", blockers, findings,
                          policy, {"policySha256": policy["_sha256"], "plans": hops,
                                   "paths": sorted(expected), "deleted": deleted, "drift": drift,
                                   "tamperNotes": tamper_notes, "fastApprovals": fast,
                                   "scannerOverride": args.scanner_cmd is not None})
    write_json(root / ".commerce-upgrade" / "review" / "security-final-report.json", report)
    print(render(report))
    if fast:
        print("Review-quality flag: %d sensitive approval(s) were given faster than the %ds minimum review "
              "time. Re-review those changes before deploy." % (fast, policy["approval"]["minReviewSeconds"]))
    return EXIT_BLOCKED if blockers else EXIT_OK


def cmd_trailer(args):
    """Print the provenance trailer for an accepted AI change; refuses anything not gate-accepted."""
    root, policy = project_root(args.project_root), load_policy(getattr(args, 'timeout_seconds', None))
    plan, plan_sha = load_plan(root, args.plan)
    require(record_accepted(root, policy, plan, plan_sha), "gate-not-accepted")
    print("AI-Generated: gate-record=%s" % record_path(root, plan, plan_sha).stem)
    return EXIT_OK


def git_names(root, base, head):
    require(re.fullmatch(r"[0-9A-Za-z._/~^-]{1,100}", base) and
            re.fullmatch(r"[0-9A-Za-z._/~^-]{1,100}", head), "invalid-revision")
    zero = set(base) == {"0"}
    command = (["git", "ls-tree", "-r", "-z", "--name-only", head] if zero else
               ["git", "diff", "--name-only", "--no-renames", "--diff-filter=ACMT", "-z",
                base, head, "--"])
    try:
        out = subprocess.run(command, cwd=root, capture_output=True, check=True, timeout=60).stdout
    except (OSError, subprocess.SubprocessError):
        raise GateError("git-diff-failed") from None
    return [n for n in out.decode("utf-8", "surrogateescape").split("\0") if n]


# env.php and the backup copies of it, plus the toolkit's own state directories.
ENV_PHP_AND_BACKUPS = r"(?:.*/)?env(?:[._-](?:bak|backup|old|orig|save|copy)[\w.~-]*)?\.php(?:[._~-][\w.~-]*)?"
TOOLKIT_STATE = r"(?:\.commerce-upgrade|var/commerce-upgrade)(?:/.*)?"


def secret_paths(names):
    denied = parse_json(read_file_bytes(HERE / "write-policy.json", MAX_BYTES)).get("denied")
    require(type(denied) is list, "policy-invalid")
    patterns = [p for p in denied if p != r"vendor(?:/.*)?"] + [ENV_PHP_AND_BACKUPS, TOOLKIT_STATE]
    return sorted(n for n in names if any(
        re.fullmatch(p, n, flags=re.ASCII | re.IGNORECASE) for p in patterns))


def cmd_changed_scan(args):
    root, policy = project_root(args.project_root), load_policy(getattr(args, 'timeout_seconds', None))
    blockers, findings, names, committed_secrets = [], [], [], []
    try:
        changed = git_names(root, args.base, args.head)
        # A committed env.php, its backup or toolkit state would put the crypt key in history: fail the range.
        committed_secrets = secret_paths(changed)
        if committed_secrets:
            blockers.append("secret-path-committed")
        names = [n for n in changed if scannable(policy, n)]
        files = []
        for name in names:
            target = contained(root, name, must_exist=False)
            if target.is_file():
                files.append((name, read_file_bytes(target, MAX_BYTES)))
        findings = scan_files(policy, files, args.scanner_cmd)
        if blocking(policy, findings):
            blockers.append("blocking-findings")
        sensitive = [{"path": n, "reasons": r} for n, raw in files
                     for r in [sensitive_reasons(policy, n, raw)] if r]
    except (GateError, ValueError, OSError) as error:
        blockers.append(str(error) if isinstance(error, GateError) else "scan-setup-failed")
        sensitive = []
    report = build_report("ci", "blocked" if blockers else "accepted", blockers, findings, policy,
                          {"policySha256": policy["_sha256"], "paths": sorted(names),
                           "sensitive": sensitive, "secretPaths": committed_secrets})
    if args.output:
        write_json(Path(args.output).absolute(), report)
    print(render(report))
    return EXIT_BLOCKED if blockers else EXIT_OK


def scanner_json(value):
    try:
        parsed = json.loads(value)
    except ValueError:
        raise argparse.ArgumentTypeError("--scanner-cmd must be a JSON array of strings") from None
    if not (type(parsed) is list and parsed and all(isinstance(a, str) for a in parsed)):
        raise argparse.ArgumentTypeError("--scanner-cmd must be a JSON array of strings")
    return parsed


def main():
    parser = argparse.ArgumentParser(description=__doc__,
                                     formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = parser.add_subparsers(dest="action", required=True)
    for name in ("gate", "approve", "verify", "final", "changed-scan"):
        p = sub.add_parser(name)
        p.add_argument("--project-root", default=".")
        if name in ("gate", "approve", "final", "changed-scan"):
            p.add_argument("--scanner-cmd", type=scanner_json, default=None,
                           help="JSON argv override; {rules} and {target} are substituted")
            p.add_argument("--timeout-seconds", type=int, default=None,
                           help="shorten (never extend) the policy scanner timeout")
        if name in ("gate", "approve", "verify"):
            p.add_argument("plan")
        if name == "approve":
            p.add_argument("--expected-plan-sha256", required=True)
            p.add_argument("--approval-timeout-seconds", type=int, default=None,
                           help="shorten (never extend) the policy approval timeout; expiry denies")
        if name == "verify":
            p.add_argument("--applied", action="store_true")
        if name == "final":
            p.add_argument("--plans", nargs="+", required=True)
        if name == "changed-scan":
            p.add_argument("--base", required=True)
            p.add_argument("--head", default="HEAD")
            p.add_argument("--output")
    args = parser.parse_args()
    handlers = {"gate": cmd_gate, "approve": cmd_approve, "verify": cmd_verify,
                "final": cmd_final, "changed-scan": cmd_changed_scan}
    try:
        return handlers[args.action](args)
    except (GateError, ValueError, OSError, KeyError, TypeError, re.error) as error:
        reason = str(error) if isinstance(error, GateError) else "invalid-input"
        print("Security gate rejected the request (%s); nothing was accepted." % reason,
              file=sys.stderr)
        return EXIT_INVALID


if __name__ == "__main__":
    from tool_audit import logged_main
    sys.exit(logged_main("security_gate", main))

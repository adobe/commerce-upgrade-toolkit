#!/usr/bin/env python3
"""Structured, tamper-evident tool-invocation audit log (MCP-05).

Library use: helper scripts wrap their entry point with `logged_main(tool, main)`.
CLI use (read-only analysis of the log):

  tool_audit.py verify  --project-root .   check the hash chain
  tool_audit.py alerts  --project-root .   evaluate monitoring rules (exit 2 when any fire)
  tool_audit.py summary --project-root .   counts for dashboards
  tool_audit.py export  --project-root .   Splunk HEC-style NDJSON on stdout

Entries are JSON lines in .commerce-upgrade/tool-audit.jsonl, each carrying the SHA-256 of the
previous entry. Values are redacted by key name and value shape; raw output, source, diffs and
secrets are never recorded. Logging failures never change a tool's result. This is a local
evidence trail: central forwarding, retention and immutability are configured where the log
is collected (see docs/tool-audit-logging.md).
"""
import argparse
import getpass
import hashlib
import json
import os
import re
import sys
import time
import uuid
from collections import Counter, defaultdict
from datetime import datetime, timezone
from pathlib import Path

sys.dont_write_bytecode = True

try:
    import fcntl
except ImportError:  # pragma: no cover - non-POSIX
    fcntl = None

SCRIPT_DIR = Path(__file__).resolve().parent
LOG_NAME = "tool-audit.jsonl"
DECISIONS = Path("review") / "approval-decisions.jsonl"
GENESIS = "0" * 64
TAIL_BYTES = 65536


def load_policy():
    with open(SCRIPT_DIR / "tool-audit-policy.json", encoding="utf-8") as stream:
        return json.load(stream)


def canonical(entry):
    return json.dumps(entry, sort_keys=True, separators=(",", ":"), ensure_ascii=True)


def escape(text):
    return text.replace("<", "\\u003c").replace(">", "\\u003e").replace("&", "\\u0026")


def iso(epoch):
    return datetime.fromtimestamp(epoch, timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.%f")[:-3] + "Z"


class Redactor:
    def __init__(self, policy):
        rules = policy["redaction"]
        self.key = re.compile(rules["sensitiveKeyPattern"])
        self.values = [re.compile(p) for p in rules["sensitiveValuePatterns"]]
        self.max_length = rules["maxStringLength"]
        self.max_items = rules["maxItems"]
        self.max_depth = rules["maxDepth"]

    def kind(self, value):
        if isinstance(value, bool):
            return "bool"
        if isinstance(value, int):
            return "int"
        if isinstance(value, float):
            return "float"
        if isinstance(value, (list, tuple)):
            return "list"
        if isinstance(value, dict):
            return "object"
        return "str" if isinstance(value, str) else type(value).__name__

    def value(self, name, value, depth=0):
        if name and self.key.search(str(name)):
            return "<redacted:%s>" % self.kind(value)
        if isinstance(value, str):
            if any(p.search(value) for p in self.values):
                return "<redacted:str>"
            return escape(value if len(value) <= self.max_length else value[:self.max_length] + "...")
        if isinstance(value, (bool, int, float)) or value is None:
            return value
        if depth >= self.max_depth:
            return "<truncated:%s>" % self.kind(value)
        if isinstance(value, dict):
            return {escape(str(k)): self.value(k, v, depth + 1)
                    for k, v in list(value.items())[:self.max_items]}
        if isinstance(value, (list, tuple)):
            return [self.value(None, v, depth + 1) for v in value[:self.max_items]]
        return "<redacted:%s>" % self.kind(value)


EGRESS = []


def note_egress(host, port, protocol, result, reason=None):
    """Record one outbound network attempt (allowed or blocked) for the current invocation."""
    if len(EGRESS) < 50:
        EGRESS.append({"host": str(host)[:253], "port": port, "protocol": protocol,
                       "result": result, "reason": reason})


REGISTRY_EVENTS = []


def note_registry(event, tool, reasons):
    """Record one tool-registry rejection or integrity violation for the current invocation."""
    if len(REGISTRY_EVENTS) < 50:
        REGISTRY_EVENTS.append({"event": str(event)[:40], "tool": str(tool)[:80],
                                "reasons": [str(r)[:120] for r in list(reasons)[:20]]})


def parse_parameters(argv, redactor):
    """Flag names and types are kept; sensitive values are masked. Positionals are numbered."""
    params, positional, index = {}, 0, 0
    while index < len(argv):
        token = str(argv[index])
        if token.startswith("--"):
            name, equals, inline = token[2:].partition("=")
            if equals:
                params[name] = redactor.value(name, inline)
            elif index + 1 < len(argv) and not str(argv[index + 1]).startswith("--"):
                index += 1
                params[name] = redactor.value(name, str(argv[index]))
            else:
                params[name] = True
        else:
            params["arg%d" % positional] = redactor.value(None, token)
            positional += 1
        index += 1
    return params


def project_root(argv):
    for position, token in enumerate(argv):
        if token == "--project-root" and position + 1 < len(argv):
            return Path(argv[position + 1])
        if str(token).startswith("--project-root="):
            return Path(str(token).split("=", 1)[1])
    return Path(".")


def log_path(root):
    return Path(root) / ".commerce-upgrade" / LOG_NAME


def read_tail(descriptor):
    size = os.fstat(descriptor).st_size
    if not size:
        return None
    chunk = os.pread(descriptor, min(size, TAIL_BYTES), max(0, size - TAIL_BYTES))
    lines = [line for line in chunk.decode("utf-8", "replace").splitlines() if line.strip()]
    if not lines:
        return None
    try:
        return json.loads(lines[-1])
    except ValueError:
        return {"hash": hashlib.sha256(lines[-1].encode("utf-8")).hexdigest(), "corrupt": True}


def append(root, entry, policy):
    """Chain and append one entry under an exclusive lock. Never follows a symlink."""
    directory = Path(root) / ".commerce-upgrade"
    directory.mkdir(parents=True, exist_ok=True)
    if directory.is_symlink():
        raise OSError("audit-directory-symlink")
    flags = os.O_RDWR | os.O_CREAT | os.O_APPEND | getattr(os, "O_NOFOLLOW", 0)
    descriptor = os.open(directory / LOG_NAME, flags, 0o600)
    try:
        if fcntl:
            fcntl.flock(descriptor, fcntl.LOCK_EX)
        tail = read_tail(descriptor)
        entry["prevHash"] = tail["hash"] if tail and "hash" in tail else GENESIS
        idle = policy["sessionIdleSeconds"]
        if not entry.get("traceId"):
            reuse = tail and tail.get("traceId") and entry["epoch"] - tail.get("epoch", 0) <= idle
            entry["traceId"] = tail["traceId"] if reuse else uuid.uuid4().hex
        entry["hash"] = hashlib.sha256(canonical(entry).encode("utf-8")).hexdigest()
        os.write(descriptor, (canonical(entry) + "\n").encode("utf-8"))
        os.fsync(descriptor)
    finally:
        os.close(descriptor)


def latest_approval(root, since):
    """Link to the MCP-04 decision log: the newest decision written during this invocation."""
    path = Path(root) / ".commerce-upgrade" / DECISIONS
    try:
        with open(path, "rb") as stream:
            stream.seek(max(0, os.fstat(stream.fileno()).st_size - TAIL_BYTES))
            lines = stream.read().decode("utf-8", "replace").splitlines()
        for line in reversed(lines):
            record = json.loads(line)
            if record.get("ts", 0) >= since:
                return {"status": record.get("event"), "approver": record.get("reviewer"),
                        "tier": record.get("tier"), "planSha256": record.get("planSha256")}
            break
    except (OSError, ValueError):
        pass
    return None


def outcome(tool, code, policy):
    if code in (0, None):
        return "success", None
    if code is True or isinstance(code, str):
        return "failure", "exit-message"
    status = policy.get("exitStatus", {}).get(tool, {}).get(str(code))
    return ("blocked" if status in ("blocked", "pending-approval") else "failure"), status or "exit-%s" % code


def build_entry(tool, argv, code, started, error, policy, root, extra):
    redactor = Redactor(policy)
    arguments = [str(a) for a in argv]
    subcommand = None
    if tool in policy.get("subcommandTools", []) and arguments and not arguments[0].startswith("-"):
        subcommand = redactor.value(None, arguments[0])
    status, error_type = outcome(tool, code, policy)
    if error:
        status, error_type = "error", type(error).__name__
    allowed = tool in policy["allowedTools"]
    arguments_invalid = isinstance(code, int) and (
        code in policy.get("invalidExitCodes", {}).get(tool, []) or
        (code == 2 and tool not in policy.get("exitStatus", {})))  # argparse usage error
    approval = latest_approval(root, started) if tool == "security_gate" else None
    if approval is None and tool == "security_gate" and code == 3:
        approval = {"status": "pending-approval"}
    entry = {
        "schemaVersion": policy["schemaVersion"],
        "timestamp": iso(started),
        "epoch": round(started, 3),
        "durationMs": int((time.time() - started) * 1000),
        "traceId": os.environ.get("COMMERCE_UPGRADE_TRACE_ID", "")[:64] or None,
        "user": {"id": os.environ.get("COMMERCE_UPGRADE_USER_ID", "")[:80] or getpass.getuser(),
                 "source": "env" if os.environ.get("COMMERCE_UPGRADE_USER_ID") else "os-user"},
        "agent": {"service": "commerce-upgrade-toolkit", "script": tool,
                  "claimed": os.environ.get("COMMERCE_UPGRADE_AGENT", "")[:80] or None},
        "tool": tool,
        "subcommand": subcommand,
        "parameters": parse_parameters(arguments, redactor),
        "status": status,
        "errorType": error_type,
        "exitCode": code if isinstance(code, int) else None,
        "responseSummary": "exit=%s" % (code if code is not None else 0),
        "validation": {"allowlist": "passed" if allowed else "failed",
                       "arguments": "failed" if arguments_invalid or status == "blocked" else "passed"},
        "approval": approval or {"status": "not-applicable"},
        "egress": list(EGRESS),
    }
    if REGISTRY_EVENTS:
        entry["registry"] = list(REGISTRY_EVENTS)
    entry.update(extra or {})
    return entry


def record_invocation(tool, argv, code, started, error=None, extra=None):
    try:
        policy = load_policy()
        root = project_root(argv)
        entry = build_entry(tool, argv, code, started, error, policy, root, extra)
        append(root, entry, policy)
    except Exception:  # logging must never change a tool's result
        sys.stderr.write("tool-audit: could not write the audit entry\n")


def logged_main(tool, main, argv=None):
    """Run `main()` and record the invocation. Exit status and exceptions are preserved."""
    argv = list(sys.argv[1:] if argv is None else argv)
    started = time.time()
    try:
        code = main()
    except SystemExit as exit_request:
        record_invocation(tool, argv, exit_request.code, started)
        raise
    except BaseException as error:
        record_invocation(tool, argv, 1, started, error)
        raise
    record_invocation(tool, argv, code, started)
    return code


# ---- analysis -------------------------------------------------------------------------

def read_entries(root):
    path = log_path(root)
    entries = []
    if path.exists():
        with open(path, encoding="utf-8") as stream:
            for number, line in enumerate(stream, 1):
                if line.strip():
                    try:
                        entries.append(json.loads(line))
                    except ValueError:
                        entries.append({"corrupt": True, "line": number})
    return entries


def verify_chain(entries):
    previous = GENESIS
    for number, entry in enumerate(entries, 1):
        if entry.get("corrupt") or entry.get("prevHash") != previous:
            return {"ok": False, "entries": len(entries), "brokenAt": number}
        body = {k: v for k, v in entry.items() if k != "hash"}
        if hashlib.sha256(canonical(body).encode("utf-8")).hexdigest() != entry.get("hash"):
            return {"ok": False, "entries": len(entries), "brokenAt": number}
        previous = entry["hash"]
    return {"ok": True, "entries": len(entries), "brokenAt": None}


def evaluate_alerts(entries, policy, now=None):
    rules, alerts = policy["alerts"], []
    entries = [e for e in entries if not e.get("corrupt")]

    def add(rule, severity, detail):
        alerts.append({"rule": rule, "severity": severity, **detail})

    by_user = defaultdict(list)
    for entry in entries:
        by_user[entry["user"]["id"]].append(entry["epoch"])
    for user, times in by_user.items():
        times.sort()
        start = 0
        for end, moment in enumerate(times):
            while moment - times[start] >= 60:
                start += 1
            if end - start + 1 > rules["volumePerMinute"]:
                add("volume-anomaly", "high", {"user": user, "count": end - start + 1})
                break

    streak, longest = 0, 0
    for entry in sorted(entries, key=lambda e: e["epoch"]):
        streak = streak + 1 if entry["status"] in ("failure", "error", "blocked") else 0
        longest = max(longest, streak)
    if longest > rules["consecutiveFailures"]:
        add("consecutive-failures", "medium", {"count": longest})

    for entry in entries:
        if entry["validation"]["allowlist"] == "failed":
            add("unexpected-tool", "high", {"tool": entry["tool"], "timestamp": entry["timestamp"]})

    window = rules["validationFailures"]
    failures = sorted(e["epoch"] for e in entries if e["validation"]["arguments"] == "failed")
    start = 0
    for end, moment in enumerate(failures):
        while moment - failures[start] > window["windowSeconds"]:
            start += 1
        if end - start + 1 >= window["count"]:
            add("validation-failure-cluster", "medium", {"count": end - start + 1})
            break

    denied = [e for e in entries if e["approval"].get("status") in ("denied", "timeout", "rate-limited")]
    if denied:
        add("approval-denials", "info", {"count": len(denied),
                                          "statuses": dict(Counter(e["approval"]["status"] for e in denied))})

    for entry in entries:
        for attempt in entry.get("egress", []):
            if attempt.get("result") != "allowed":
                add("egress-violation", "high", {"host": attempt.get("host"), "reason": attempt.get("reason"),
                                                  "timestamp": entry["timestamp"]})

    for entry in entries:
        for event in entry.get("registry", []):
            add("tool-registry-violation", "high", {"tool": event.get("tool"), "event": event.get("event"),
                                                     "reasons": event.get("reasons"),
                                                     "timestamp": entry["timestamp"]})

    for entry in entries:
        if entry["tool"] == "scan_injection" and entry["status"] == "blocked":
            add("injection-suspected", "high", {"timestamp": entry["timestamp"]})
        elif entry["tool"] == "read_source" and entry["status"] in ("failure", "error", "blocked"):
            add("secret-path-read-blocked", "medium", {"timestamp": entry["timestamp"]})

    base = rules["baseline"]
    if len(entries) >= base["minHistory"]:
        current = now or max(e["epoch"] for e in entries)
        span = max(e["epoch"] for e in entries) - min(e["epoch"] for e in entries) or 1
        buckets = max(1.0, span / base["windowSeconds"])
        recent = Counter(e["tool"] for e in entries if current - e["epoch"] <= base["windowSeconds"])
        total = Counter(e["tool"] for e in entries)
        for tool, count in recent.items():
            average = total[tool] / buckets
            if count > base["spikeFactor"] * average and count > 1:
                add("behavioral-deviation", "medium", {"tool": tool, "recent": count,
                                                         "baselinePerWindow": round(average, 2)})
    return alerts


def summarize(entries):
    entries = [e for e in entries if not e.get("corrupt")]
    day = lambda e: e["timestamp"][:10]
    return {
        "total": len(entries),
        "byToolUserDay": dict(Counter("%s|%s|%s" % (e["tool"], e["user"]["id"], day(e)) for e in entries)),
        "statusByTool": {t: dict(Counter(e["status"] for e in entries if e["tool"] == t))
                         for t in sorted({e["tool"] for e in entries})},
        "approvals": dict(Counter(e["approval"].get("status") for e in entries
                                  if e["approval"].get("status") != "not-applicable")),
        "validationFailures": dict(Counter(e["tool"] for e in entries
                                           if e["validation"]["arguments"] == "failed")),
        "topUsers": Counter(e["user"]["id"] for e in entries).most_common(10),
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("action", choices=["verify", "alerts", "summary", "export"])
    parser.add_argument("--project-root", default=".")
    args = parser.parse_args()
    policy, entries = load_policy(), read_entries(args.project_root)
    if args.action == "verify":
        result = verify_chain(entries)
        print(json.dumps(result))
        return 0 if result["ok"] else 2
    if args.action == "alerts":
        chain = verify_chain(entries)
        alerts = evaluate_alerts(entries, policy)
        if not chain["ok"]:
            alerts.append({"rule": "log-integrity", "severity": "critical", "brokenAt": chain["brokenAt"]})
        print(json.dumps({"alerts": alerts}, sort_keys=True))
        return 2 if alerts else 0
    if args.action == "summary":
        print(json.dumps(summarize(entries), sort_keys=True))
        return 0
    for entry in entries:
        if not entry.get("corrupt"):
            print(json.dumps({"time": entry["epoch"], "source": "commerce-upgrade-toolkit",
                              "sourcetype": "commerce_upgrade:tool_audit", "event": entry},
                             sort_keys=True, separators=(",", ":")))
    return 0


if __name__ == "__main__":
    sys.exit(main())

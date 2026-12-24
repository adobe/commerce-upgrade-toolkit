#!/usr/bin/env python3
# Copyright 2026 Adobe. All rights reserved.
# This file is licensed to you under the Apache License, Version 2.0 (the "License");
# you may not use this file except in compliance with the License. You may obtain a copy
# of the License at http://www.apache.org/licenses/LICENSE-2.0
#
# Unless required by applicable law or agreed to in writing, software distributed under
# the License is distributed on an "AS IS" BASIS, WITHOUT WARRANTIES OR REPRESENTATIONS
# OF ANY KIND, either express or implied. See the License for the specific language
# governing permissions and limitations under the License.
# SPDX-License-Identifier: Apache-2.0
"""Approved-tool registry: allowlist enforcement and integrity verification (MCP-01).

  tool_registry.py verify  [--strict-review]   registry vs. files on disk; exit 2 on any violation
  tool_registry.py check NAME [--role R] [--version V] [-- tool arguments]
                                               exact-name, version, integrity, role and argument check
  tool_registry.py report [--merged]           print the recomputed state, or the registry a refresh
                                               would write (read-only)
  tool_registry.py refresh [--reviewed]        re-hash and record approvals (interactive terminal only)

The registry (tool-registry.json, next to this script) lists every helper script, supporting file,
agent tool grant and instruction directory the toolkit approves, with SHA-256 digests taken at
approval time. `verify` recomputes them, so a modified, added or removed tool, an extra agent tool
grant, a changed permission allowlist or an unregistered MCP server is reported. `check` is the
per-invocation gate: names must match exactly (no wildcards, so typosquats fail), the role must be
allowed, and flags must be registered. Rejections are written to the tool audit log as
high-severity events. Exit codes: 0 ok, 1 invalid input or registry, 2 allowlist/integrity violation.
"""
import argparse
import getpass
import hashlib
import json
import os
import re
import sys
from datetime import date, datetime, timedelta
from pathlib import Path

HERE = Path(__file__).resolve().parent
BASE = HERE.parent
REGISTRY = HERE / "tool-registry.json"
FLAVOURS = (".claude", ".github")
DIGEST_DIRS = {".claude": ("skills", "commands", "guardrails", "hooks"),
               ".github": ("skills", "prompts", "instructions", "hooks")}
NAME = re.compile(r"^[A-Za-z0-9_.:-]{1,80}$")
RISK_TIERS = ("low", "medium", "high")
HELPER_FIELDS = ("version", "file", "source", "sha256", "riskTier", "requiresApproval", "allowedActions",
                 "parameters", "roles", "approvedBy", "approvedAt", "lastReviewed",
                 "threatForgeReview", "kodiakScan")
SHA = re.compile(r"^[0-9a-f]{64}$")


class Invalid(Exception):
    pass


try:
    from tool_audit import note_registry
except ImportError:  # the audit logger is optional for this tool
    def note_registry(event, tool, reasons):
        pass


def file_sha(path):
    if path.is_symlink() or not path.is_file():
        raise Invalid("not-a-regular-file:%s" % path.name)
    return hashlib.sha256(path.read_bytes()).hexdigest()


def dir_digest(directory):
    if directory.is_symlink() or not directory.is_dir():
        raise Invalid("not-a-directory:%s" % directory.name)
    lines = []
    for item in sorted(directory.rglob("*")):
        if item.is_symlink():
            raise Invalid("symlink:%s" % item.relative_to(directory).as_posix())
        if item.is_file():
            lines.append("%s\0%s\n" % (item.relative_to(directory).as_posix(), file_sha(item)))
    return hashlib.sha256("".join(lines).encode("utf-8")).hexdigest()


def declared_flags(path):
    text = path.read_text(encoding="utf-8")
    if path.suffix == ".py":
        found = re.findall(r"""add_argument\(\s*(?:["']-[A-Za-z]["']\s*,\s*)?["'](--[a-z][a-z0-9-]*)["']""", text)
    else:
        found = re.findall(r"""(?:===|==|case|(?:opt|indexOf|includes|has)\()\s*\(?['"](--[a-z][a-z0-9-]*)['"]""",
                           text)
    return sorted(set(found))


def load_registry():
    try:
        registry = json.loads(REGISTRY.read_text(encoding="utf-8"))
    except (OSError, ValueError) as error:
        raise Invalid("registry-unreadable:%s" % type(error).__name__)
    if not isinstance(registry, dict) or registry.get("schemaVersion") != 1:
        raise Invalid("registry-schema-version")
    for key in ("helpers", "supportFiles", "builtinTools", "flavours", "mcpServers", "toolAliases", "roles"):
        if not isinstance(registry.get(key), (dict, list)):
            raise Invalid("registry-missing:%s" % key)
    return registry


def normalize_tools(tools, registry):
    result = []
    for tool in tools:
        if tool in registry["builtinTools"]:
            result.append(tool)
        else:
            result.extend(registry["toolAliases"].get(tool.lower(), ["unknown:%s" % tool]))
    return sorted(set(result))


def agent_info(path):
    match = re.match(r"---\r?\n(.*?)\r?\n---", path.read_text(encoding="utf-8"), re.S)
    name, tools = None, None
    for line in (match.group(1).splitlines() if match else []):
        if line.startswith("name:"):
            name = line.split(":", 1)[1].strip().strip("\"'")
        elif line.startswith("tools:"):
            tools = [t.strip() for t in line.split(":", 1)[1].split(",") if t.strip()]
    return name, tools


def settings_digest(base):
    if base.name == ".claude":
        settings = base / "settings.json"
        if not settings.is_file():
            return None
        data = json.loads(settings.read_text(encoding="utf-8"))
        canonical = json.dumps({"permissions": data.get("permissions"), "hooks": data.get("hooks")},
                               sort_keys=True, separators=(",", ":"))
        return hashlib.sha256(canonical.encode("utf-8")).hexdigest()
    notes = base / "copilot-settings-notes.md"
    return file_sha(notes) if notes.is_file() else None


def flavour_state(base, registry):
    state = {"agents": {}, "digests": {}, "settingsSha256": settings_digest(base)}
    for path in sorted((base / "agents").glob("*.md")):
        name, tools = agent_info(path)
        if not name or tools is None:
            raise Invalid("agent-frontmatter:%s" % path.name)
        state["agents"][name] = {"file": path.name, "sha256": file_sha(path),
                                 "tools": normalize_tools(tools, registry)}
    for directory in DIGEST_DIRS[base.name]:
        if (base / directory).is_dir():
            state["digests"][directory] = dir_digest(base / directory)
    return state


def script_files():
    files = {}
    for path in sorted(HERE.iterdir()):
        if path.name == REGISTRY.name or path.name == "__pycache__" or path.name.startswith("."):
            continue
        files[path.name] = path
    return files


def mcp_servers(root, base):
    found, problems = [], []
    candidates = [root / ".mcp.json", root / ".vscode" / "mcp.json", base / "settings.json"]
    for path in candidates:
        if not path.exists():
            continue
        try:
            data = json.loads(path.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            problems.append("mcp-config-unreadable:%s" % path.name)
            continue
        servers = (data.get("mcpServers") or data.get("servers") or {}) if isinstance(data, dict) else {}
        if isinstance(servers, dict):
            found.extend((path.name, str(name)) for name in servers)
    return found, problems


def verify(registry, root, today, strict_review):
    violations, warnings = [], []

    def add(rule, item):
        violations.append({"rule": rule, "item": str(item)[:120]})

    for name, entry in registry["helpers"].items():
        missing = [f for f in HELPER_FIELDS if f not in entry]
        if missing or not SHA.match(str(entry.get("sha256", ""))):
            add("registry-schema", "%s:%s" % (name, ",".join(missing) or "sha256"))
            continue
        if entry["riskTier"] not in RISK_TIERS or not entry["allowedActions"] or not entry["roles"]:
            add("registry-schema", "%s:risk-actions-roles" % name)
        if entry["riskTier"] == "high" and entry["requiresApproval"] is not True:
            add("registry-schema", "%s:high-risk-requires-approval" % name)
        for role in entry["roles"]:
            if role not in registry["roles"]:
                add("registry-schema", "%s:unknown-role:%s" % (name, role))
    registered = {e.get("file"): ("helper", n, e) for n, e in registry["helpers"].items()}
    registered.update({f: ("support", f, e) for f, e in registry["supportFiles"].items()})
    actual = script_files()
    for file, path in actual.items():
        kind = registered.get(file)
        if not kind:
            add("unregistered-tool", file)
            continue
        try:
            if file_sha(path) != kind[2].get("sha256"):
                add("integrity-mismatch", file)
        except Invalid as error:
            add("integrity-mismatch", error)
    for file in registered:
        if file not in actual:
            add("missing-tool", file)

    base = BASE
    flavour = registry["flavours"].get(base.name)
    if flavour is None:
        add("flavour-not-registered", base.name)
    else:
        try:
            state = flavour_state(base, registry)
        except Invalid as error:
            add("integrity-mismatch", error)
            state = None
        if state:
            for name in sorted(set(state["agents"]) | set(flavour.get("agents", {}))):
                approved, current = flavour.get("agents", {}).get(name), state["agents"].get(name)
                if approved is None:
                    add("unregistered-agent", name)
                elif current is None:
                    add("missing-agent", name)
                else:
                    if current["sha256"] != approved.get("sha256"):
                        add("integrity-mismatch", "agent:%s" % name)
                    if current["tools"] != approved.get("tools"):
                        add("agent-tool-grant-changed", "%s:%s" % (name, ",".join(current["tools"])))
                    for tool in current["tools"]:
                        if tool not in registry["builtinTools"]:
                            add("unapproved-builtin-tool", "%s:%s" % (name, tool))
            for directory in sorted(set(state["digests"]) | set(flavour.get("digests", {}))):
                if state["digests"].get(directory) != flavour.get("digests", {}).get(directory):
                    add("integrity-mismatch", "%s/%s" % (base.name, directory))
            if state["settingsSha256"] != flavour.get("settingsSha256"):
                add("permission-allowlist-changed", "%s settings" % base.name)
        settings = base / "settings.json"
        if base.name == ".claude" and settings.is_file():
            try:
                allow = json.loads(settings.read_text(encoding="utf-8")).get("permissions", {}).get("allow", [])
            except ValueError:
                allow = []
            for rule in allow:
                match = re.match(r"^Bash\((?:python3|node) \.claude/scripts/([^ )]+)", str(rule))
                if match and match.group(1) not in registered:
                    add("allowlist-unregistered-tool", match.group(1))

    found, problems = mcp_servers(root, base)
    for problem in problems:
        add("mcp-config-unreadable", problem)
    for source, server in found:
        if server not in registry["mcpServers"]:
            add("unregistered-mcp-server", "%s:%s" % (source, server))

    interval = timedelta(days=int(registry.get("reviewIntervalDays", 90)))
    reviewed = [("registry", registry.get("lastReviewed"))] + [(n, e.get("lastReviewed"))
                                                               for n, e in registry["helpers"].items()]
    for name, stamp in reviewed:
        try:
            overdue = datetime.strptime(str(stamp), "%Y-%m-%d").date() + interval < today
        except ValueError:
            add("registry-schema", "%s:lastReviewed" % name)
            continue
        if overdue:
            (violations if strict_review else warnings).append({"rule": "review-overdue", "item": name})
    return violations, warnings


def check(registry, name, role, version, tool_args):
    reasons = []
    entry = None
    if not NAME.match(name):
        return ["invalid-name"], None
    if name.startswith("builtin:"):
        tool = name[len("builtin:"):]
        if tool not in registry["builtinTools"]:
            reasons.append("not-on-allowlist")
        elif role != "orchestrator":
            agents = registry["flavours"].get(BASE.name, {}).get("agents", {})
            if role not in agents:
                reasons.append("unknown-role")
            elif tool not in agents[role]["tools"]:
                reasons.append("tool-not-granted-to-role")
        return reasons, registry["builtinTools"].get(tool)
    entry = registry["helpers"].get(name)
    if entry is None:
        return ["not-on-allowlist"], None
    if version is not None and version != entry["version"]:
        reasons.append("version-mismatch")
    try:
        if file_sha(HERE / entry["file"]) != entry["sha256"]:
            reasons.append("integrity-mismatch")
    except Invalid:
        reasons.append("integrity-mismatch")
    if role not in entry["roles"]:
        reasons.append("role-not-allowed")
    flags = set(entry["parameters"]["flags"]) | {"--help", "-h"}
    for argument in tool_args:
        if argument.startswith("-") and not re.match(r"^-\d", argument):
            if argument.split("=", 1)[0] not in flags:
                reasons.append("unregistered-flag:%s" % argument.split("=", 1)[0][:40])
    return reasons, entry


def reviewer_identity():
    claimed = os.environ.get("COMMERCE_UPGRADE_USER_ID", "").strip()
    return claimed[:80] if claimed else getpass.getuser()


def computed_state(registry, root):
    state = {"helpers": {}, "supportFiles": {}, "flavours": {}}
    files = script_files()
    for name, entry in registry["helpers"].items():
        path = files.get(entry["file"])
        if path is not None:
            state["helpers"][name] = {"sha256": file_sha(path), "flags": declared_flags(path)}
    for file in registry["supportFiles"]:
        if file in files:
            state["supportFiles"][file] = {"sha256": file_sha(files[file])}
    for flavour in FLAVOURS:
        if (root / flavour / "agents").is_dir():
            state["flavours"][flavour] = flavour_state(root / flavour, registry)
    return state


def toolkit_version(root, fallback):
    try:
        return json.loads((root / "package.json").read_text(encoding="utf-8"))["version"]
    except (OSError, ValueError, KeyError):
        return fallback


def cmd_verify(args, registry):
    root = Path(args.project_root).resolve()
    violations, warnings = verify(registry, root, date.today(), args.strict_review)
    if violations:
        note_registry("registry-violation", "tool_registry", ["%s:%s" % (v["rule"], v["item"]) for v in violations])
    print(json.dumps({"ok": not violations, "violations": violations, "warnings": warnings}, sort_keys=True))
    return 2 if violations else 0


def cmd_check(args, registry):
    role = args.role or "orchestrator"
    reasons, entry = check(registry, args.tool, role, args.version, args.tool_args)
    allowed = not reasons
    if not allowed:
        note_registry("tool-rejected", args.tool, reasons)
    print(json.dumps({"allowed": allowed, "tool": args.tool[:80], "role": role[:80], "reasons": reasons,
                      "riskTier": (entry or {}).get("riskTier"),
                      "requiresApproval": bool((entry or {}).get("requiresApproval"))}, sort_keys=True))
    return 0 if allowed else 2


def cmd_report(args, registry):
    root = Path(args.project_root).resolve()
    if args.merged:
        updated, _ = build_updated(registry, root, reviewer_identity(), False)
        print(json.dumps(updated, indent=2, sort_keys=True))
    else:
        print(json.dumps(computed_state(root=root, registry=registry), indent=2, sort_keys=True))
    return 0


def build_updated(registry, root, reviewer, reviewed):
    state, today = computed_state(registry, root), date.today().isoformat()
    args = argparse.Namespace(reviewed=reviewed)
    updated, changes = json.loads(json.dumps(registry)), []
    updated["toolkitVersion"] = toolkit_version(root, registry.get("toolkitVersion"))
    for name, entry in updated["helpers"].items():
        current = state["helpers"].get(name)
        if current is None:
            continue
        flags_changed = current["flags"] != entry["parameters"]["flags"]
        if current["sha256"] != entry["sha256"] or flags_changed:
            changes.append("helper %s: %s" % (name, "new" if not entry["sha256"] else "changed"))
            entry.update(sha256=current["sha256"], version=updated["toolkitVersion"],
                         approvedBy=reviewer, approvedAt=today, lastReviewed=today)
            entry["parameters"]["flags"] = current["flags"]
        elif args.reviewed:
            entry["lastReviewed"] = today
    for file, current in state["supportFiles"].items():
        if updated["supportFiles"][file].get("sha256") != current["sha256"]:
            changes.append("support file %s: changed" % file)
            updated["supportFiles"][file]["sha256"] = current["sha256"]
    for flavour, current in state["flavours"].items():
        previous = registry["flavours"].get(flavour, {})
        for name, agent in current["agents"].items():
            old = previous.get("agents", {}).get(name)
            if old is None:
                changes.append("%s agent %s: new (tools %s)" % (flavour, name, ",".join(agent["tools"])))
            elif old.get("tools") != agent["tools"]:
                changes.append("%s agent %s: tools %s -> %s" % (flavour, name, ",".join(old.get("tools", [])),
                                                              ",".join(agent["tools"])))
            elif old.get("sha256") != agent["sha256"]:
                changes.append("%s agent %s: changed" % (flavour, name))
        for name in set(previous.get("agents", {})) - set(current["agents"]):
            changes.append("%s agent %s: removed" % (flavour, name))
        for key, value in {**current["digests"], "settings": current["settingsSha256"]}.items():
            old = previous.get("digests", {}).get(key) if key != "settings" else previous.get("settingsSha256")
            if old != value:
                changes.append("%s %s: changed" % (flavour, key))
        updated["flavours"][flavour] = current
    if args.reviewed:
        updated["lastReviewed"] = today
        changes.append("registry review date set to %s" % today)
    return updated, changes


def cmd_refresh(args, registry):
    if not (sys.stdin.isatty() and sys.stdout.isatty()):
        print("Refresh requires an interactive terminal; nothing was recorded.", file=sys.stderr)
        return 2
    reviewer = reviewer_identity()
    if os.environ.get("COMMERCE_UPGRADE_AGENT", "").strip().lower() in (reviewer.lower(), getpass.getuser().lower()):
        print("The proposing agent cannot approve registry changes.", file=sys.stderr)
        return 2
    updated, changes = build_updated(registry, Path(args.project_root).resolve(), reviewer, args.reviewed)
    if not changes:
        print("Registry is current; nothing to record.")
        return 0
    print("Proposed registry changes (reviewer: %s):" % reviewer)
    for change in changes:
        print("  - " + change)
    sys.stdout.write('Type "approve" to record them: ')
    sys.stdout.flush()
    if sys.stdin.readline().strip() != "approve":
        print("Not approved; nothing was recorded.", file=sys.stderr)
        return 2
    temporary = REGISTRY.with_name(REGISTRY.name + ".%d.tmp" % os.getpid())
    temporary.write_text(json.dumps(updated, indent=2, sort_keys=True) + "\n", encoding="utf-8")
    os.replace(temporary, REGISTRY)
    print("Registry updated: %d change(s)." % len(changes))
    return 0


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = parser.add_subparsers(dest="action", required=True)
    for action in ("verify", "report", "refresh"):
        item = sub.add_parser(action)
        item.add_argument("--project-root", default=str(BASE.parent))
        if action == "verify":
            item.add_argument("--strict-review", action="store_true")
        if action == "refresh":
            item.add_argument("--reviewed", action="store_true")
        if action == "report":
            item.add_argument("--merged", action="store_true")
    item = sub.add_parser("check")
    item.add_argument("tool")
    item.add_argument("--role")
    item.add_argument("--version")
    item.add_argument("--project-root", default=str(BASE.parent))
    item.add_argument("tool_args", nargs="*")
    args = parser.parse_args()
    try:
        registry = load_registry()
        return {"verify": cmd_verify, "check": cmd_check, "report": cmd_report,
                "refresh": cmd_refresh}[args.action](args, registry)
    except Invalid as error:
        print("Tool registry rejected: %s" % error, file=sys.stderr)
        return 1


if __name__ == "__main__":
    from tool_audit import logged_main
    sys.exit(logged_main("tool_registry", main))

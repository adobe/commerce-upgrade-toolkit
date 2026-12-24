#!/usr/bin/env python3
# Copyright 2026 Adobe. All rights reserved.
# Licensed under the Apache License, Version 2.0.
# SPDX-License-Identifier: Apache-2.0
"""Build a change plan, its evidence ledger and the hash-bound review fixtures in one step.

Produces exactly what review_change_plan.py and security_gate.py consume, so no hashes or diffs are
assembled by hand. It reuses the reviewer's scope and denial checks: a path that review would reject
(secrets, vendor, outside the role) is refused BEFORE it is read, and nothing outside
.commerce-upgrade/review/ is ever written. It grants no consent and applies no patch.

  build_plan.py --name fix-1 --agent commerce-developer --environment local --from-version 2.4.7 \\
      --to-version 2.4.8 --hop 1 --chunk 3 --issue source BC-reviewed \\
      --source BC-reviewed vendor/magento/module-x/etc/di.xml - \\
      --change app/code/Acme/Widget/etc/di.xml .commerce-upgrade/review/di.proposed.txt

Each --change PATH AFTER reads the current project file PATH as the before-state (absent means a new
file) and AFTER, a proposed-content file inside .commerce-upgrade/review/ (`-` deletes PATH).
"""
import argparse
import difflib
import json
import os
from pathlib import Path
import re
import sys
import tempfile

sys.dont_write_bytecode = True
from normalize_uct import contained, escaped, validate_policy, VERSION
import review_change_plan as review

NAME = re.compile(r"[A-Za-z0-9][A-Za-z0-9_.-]{0,60}")
SOURCE_ID = re.compile(r"BC-[A-Za-z0-9_.-]+")
HASH = re.compile(r"[0-9a-f]{64}")
REVIEW_DIR = ".commerce-upgrade/review"


class BuildError(ValueError):
    pass


def need(condition, message):
    if not condition:
        raise BuildError(message)


def write_artifact(root, name, data):
    """Atomically write one reviewed artifact; the target must be a fresh file or a plain file, never a link."""
    path = contained(root, REVIEW_DIR + "/" + name, must_exist=False)
    need(not path.is_symlink(), "artifact is a symlink: " + name)
    path.parent.mkdir(parents=True, exist_ok=True)
    handle, temporary = tempfile.mkstemp(dir=path.parent, prefix=path.name + ".", suffix=".tmp")
    try:
        with os.fdopen(handle, "wb") as stream:
            stream.write(data)
        os.replace(temporary, path)
    except BaseException:
        if os.path.lexists(temporary):
            os.unlink(temporary)
        raise
    return REVIEW_DIR + "/" + name


def text(raw, label):
    try:
        return raw.decode("utf-8")
    except UnicodeDecodeError:
        raise BuildError(label + " is not UTF-8 text") from None


def build(args):
    root = Path(args.project_root).absolute()
    need(root.is_dir() and not any(p.is_symlink() for p in (root, *root.parents)), "invalid project root")
    policy_raw = review.read_bytes(review.HERE / "write-policy.json")
    policy = validate_policy(review.parse_json(policy_raw))
    need(NAME.fullmatch(args.name) is not None, "invalid --name")
    for version in (args.from_version, args.to_version):
        need(VERSION.fullmatch(version) is not None, "invalid version: " + version)
    need(args.hop > 0 and 0 <= args.chunk <= 6, "invalid hop or chunk")
    need(args.kind in ("patch", "command-effects"), "invalid --kind")
    need(review.IDENT.fullmatch(args.environment) is not None, "invalid --environment")
    need(args.change, "at least one --change is required")

    # Evidence ledger: sources are vendor/magento files (hashed here) or https references (hash supplied).
    sources, source_ids = [], set()
    for ident, reference, given in args.source or []:
        need(SOURCE_ID.fullmatch(ident) is not None and ident not in source_ids, "invalid or duplicate source id")
        if reference.startswith("https://"):
            need(HASH.fullmatch(given) is not None, "an https source needs its sha256 (not '-')")
            sha = given
        else:
            need(reference.startswith("vendor/magento/"), "a source must be https:// or vendor/magento/")
            sha = review.digest(review.read_bytes(contained(root, reference)))
            need(given in ("-", sha), "supplied sha256 does not match " + reference)
        sources.append({"id": ident, "reference": reference, "sha256": sha})
        source_ids.add(ident)
    normalized = normalized_sha = None
    if args.normalized:
        normalized = args.normalized
        normalized_sha = review.digest(review.read_bytes(review.artifact(root, normalized, policy)))
    issue_kind, issue_id = args.issue
    if issue_kind == "source":
        need(issue_id in source_ids, "--issue source id must be one of the --source ids")
        issue = {"kind": "source", "id": issue_id}
    else:
        need(issue_kind == "uct" and issue_id.isdigit() and normalized is not None,
             "--issue uct <id> needs --normalized")
        issue = {"kind": "uct", "id": int(issue_id)}

    ledger = {"schemaVersion": 1, "fromVersion": args.from_version, "toVersion": args.to_version,
              "normalized": normalized, "normalizedSha256": normalized_sha, "sources": sources}
    changes, written, seen = [], [], set()
    for index, (path, after_name) in enumerate(args.change, 1):
        need(path not in seen, "duplicate --change path: " + path)
        seen.add(path)
        # Same checks as the reviewer, applied before any read: denied, restricted-role and traversal paths stop here.
        target = review.scope(root, policy, args.agent, args.kind, path)
        before_raw = review.read_bytes(target) if target.exists() else None
        if after_name == "-":
            after_raw = None
        else:
            need(re.fullmatch(re.escape(REVIEW_DIR) + r"/[A-Za-z0-9_.-]+", after_name) is not None,
                 "AFTER must be a file directly inside " + REVIEW_DIR)
            after_raw = review.read_bytes(review.artifact(root, after_name, policy))
        need(before_raw is not None or after_raw is not None, "nothing to change for " + path)
        need(before_raw != after_raw, "no change for " + path)
        before = text(before_raw, "before-state of " + path) if before_raw is not None else ""
        after = text(after_raw, "AFTER for " + path) if after_raw is not None else ""
        diff = "".join(difflib.unified_diff(before.splitlines(keepends=True), after.splitlines(keepends=True),
                                            fromfile="a/" + path, tofile="b/" + path))
        entry = {"path": path, "issue": issue, "before": None, "after": None, "beforeSha256": None,
                 "afterSha256": None, "diffSha256": review.digest(diff.encode()),
                 "sensitive": path in (args.sensitive or [])}
        for stage, raw in (("before", before_raw), ("after", after_raw)):
            if raw is not None:
                entry[stage] = write_artifact(root, "%s-%d.%s" % (args.name, index, stage), raw)
                entry[stage + "Sha256"] = review.digest(raw)
                written.append(entry[stage])
        changes.append(entry)
    for path in args.sensitive or []:
        need(path in seen, "--sensitive path is not one of the --change paths: " + path)

    ledger_raw = (json.dumps(ledger, indent=2, sort_keys=True) + "\n").encode()
    ledger_path = write_artifact(root, args.name + "-sources.json", ledger_raw)
    plan = {"schemaVersion": 1, "agent": args.agent, "kind": args.kind, "environment": args.environment,
            "fromVersion": args.from_version, "toVersion": args.to_version, "hop": args.hop, "chunk": args.chunk,
            "evidence": ledger_path, "evidenceSha256": review.digest(ledger_raw), "changes": changes}
    plan_raw = (json.dumps(plan, indent=2, sort_keys=True) + "\n").encode()
    plan_path = write_artifact(root, args.name + ".json", plan_raw)
    return {"plan": plan_path, "planSha256": review.digest(plan_raw), "evidence": ledger_path,
            "evidenceSha256": plan["evidenceSha256"], "fixtures": written,
            "changes": [{"path": c["path"], "diffSha256": c["diffSha256"]} for c in changes],
            "next": "python3 .claude/scripts/review_change_plan.py review %s --project-root ." % plan_path,
            "consent": "not-recorded"}


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--project-root", default=".")
    parser.add_argument("--name", required=True)
    parser.add_argument("--agent", required=True)
    parser.add_argument("--kind", default="patch")
    parser.add_argument("--environment", required=True)
    parser.add_argument("--from-version", required=True)
    parser.add_argument("--to-version", required=True)
    parser.add_argument("--hop", type=int, required=True)
    parser.add_argument("--chunk", type=int, required=True)
    parser.add_argument("--issue", nargs=2, metavar=("KIND", "ID"), required=True)
    parser.add_argument("--source", nargs=3, action="append", metavar=("ID", "REFERENCE", "SHA256|-"))
    parser.add_argument("--normalized", help="normalized UCT report under .commerce-upgrade/review/ (for --issue uct)")
    parser.add_argument("--change", nargs=2, action="append", metavar=("PATH", "AFTER|-"), required=True)
    parser.add_argument("--sensitive", action="append", metavar="PATH")
    args = parser.parse_args()
    try:
        print(escaped(build(args)))
        return 0
    except (BuildError, ValueError, OSError) as error:
        safe = ("never-write-path", "outside-role-scope", "unknown-agent")
        message = str(error) if isinstance(error, BuildError) or str(error) in safe else "invalid input"
        print("Plan not built: " + message, file=sys.stderr)
        return 1


if __name__ == "__main__":
    from tool_audit import logged_main
    sys.exit(logged_main("build_plan", main))

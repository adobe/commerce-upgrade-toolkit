#!/usr/bin/env python3
# Copyright 2026 Adobe. All rights reserved.
# Licensed under the Apache License, Version 2.0.
# SPDX-License-Identifier: Apache-2.0
"""Read-only encryption key rotation evidence validator. See docs/key-rotation-runbook.md.

This helper never connects to a database, never reads app/etc/env.php, auth.json or any key material, and never
decrypts anything. A human runs the printed counts-only SQL on the target environment and supplies the resulting
non-secret numbers as a JSON file. The helper validates that evidence and writes review evidence the gate and CI
can consume under .commerce-upgrade/review/.

Subcommands:
  sql [--column TABLE.COLUMN ...]   print the counts-only SQL a human runs (core tables plus declared columns)
  precheck --input FILE             backup-pair consistency evidence before any rotation (blocked | passed)
  audit --input FILE                key-version residue evidence after rotation (UNVERIFIED | INCOMPLETE | REMEDIATED)

Exit codes: 0 = precheck passed / audit REMEDIATED, 2 = blocked / UNVERIFIED / INCOMPLETE, 1 = invalid input.
Passing is not permission to rotate: the rotation itself stays a human-run operation.
"""
import argparse
import json
import os
import re
import sys

IDENT = re.compile(r"^[A-Za-z0-9_]{1,64}$")
ENV_LABEL = re.compile(r"^[a-z0-9][a-z0-9._-]{0,63}$")
REF_SCHEME = re.compile(r"^(?:(?:https?|s3|gs|az|sftp|ssh)://\S+|(?:vault|ticket|ref):\S+)$", re.I)
SECRET_FILE_NAME = re.compile(r"(?:^|/)(?:env(?:\.[\w.~-]+)?\.php|auth\.json|\.env[\w.-]*)$", re.I)
EVIDENCE_DIR = os.path.join(".commerce-upgrade", "review")
MAX_INPUT_BYTES = 1024 * 1024
PREFIX = "^[0-9]+:[0-9]+:"

# table -> (column, human description). core_config_data is counted by ciphertext prefix only: its encrypted rows
# are identified by the Encrypted backend model, not by a column.
CORE_COLUMNS = [
    ("core_config_data", "value"),
    ("vault_payment_token", "gateway_token"),
    ("sales_order_payment", "cc_number_enc"),
    ("oauth_consumer", "secret"),
    ("oauth_token", "secret"),
]
SAMPLE_CHECKS = ("core_config_data", "vault_payment_token", "integration_secrets")
REVOCATIONS = ("webApiTokens", "oauthIntegrationTokens", "pspCredentials")
CVE = "CVE-2024-34102"


class InputError(Exception):
    pass


def fail(message):
    print(json.dumps({"status": "invalid", "error": message}), file=sys.stderr)
    sys.exit(1)


def ident(value, what):
    if not isinstance(value, str) or not IDENT.match(value):
        raise InputError("%s must be a plain SQL identifier (letters, digits, underscore)" % what)
    return value


def nonneg_int(value, what):
    if isinstance(value, bool) or not isinstance(value, int) or value < 0 or value > 10**12:
        raise InputError("%s must be a non-negative integer count" % what)
    return value


def load_input(path):
    if SECRET_FILE_NAME.search(path.replace("\\", "/")):
        raise InputError("refusing to read a credential or configuration file; supply the non-secret evidence JSON")
    try:
        if os.path.islink(path) or not os.path.isfile(path):
            raise InputError("the input must be a regular, non-symlink file")
        if os.path.getsize(path) > MAX_INPUT_BYTES:
            raise InputError("the input file is too large")
        with open(path, "r", encoding="utf-8") as handle:
            data = json.load(handle)
    except (OSError, ValueError) as exc:
        raise InputError("unable to read the evidence JSON: %s" % type(exc).__name__)
    if not isinstance(data, dict):
        raise InputError("the evidence must be a JSON object")
    if data.get("schemaVersion") != 1:
        raise InputError("schemaVersion must be 1")
    return data


def only_keys(obj, allowed, what):
    if not isinstance(obj, dict):
        raise InputError("%s must be an object" % what)
    extra = sorted(set(obj) - set(allowed))
    if extra:
        raise InputError("%s has unexpected fields (%s); only non-secret counts and references are accepted" % (what, ", ".join(ident_safe(k) for k in extra)))


def ident_safe(key):
    return key if isinstance(key, str) and IDENT.match(key) else "<invalid>"


def validate_ref(ref, project_root, what):
    value = ref.strip() if isinstance(ref, str) else ""
    if not value:
        raise InputError("%s: no reference recorded" % what)
    if re.search(r"[\x00-\x1f]", value):
        raise InputError("%s: the reference contains control characters" % what)
    if REF_SCHEME.match(value):
        if re.search(r"//[^/@\s]+:[^/@\s]*@", value) or re.search(r"[?&](?:token|key|secret|password|sig|signature)=", value, re.I):
            raise InputError("%s: the reference embeds credentials; record a plain location or a vault/ticket id" % what)
        return value
    if not os.path.isabs(value):
        raise InputError("%s: use an absolute path outside this project, or a URI/vault/ticket reference" % what)
    root = os.path.realpath(project_root)
    rel = os.path.relpath(os.path.realpath(value), root)
    if rel == "." or not (rel == ".." or rel.startswith(".." + os.sep)):
        raise InputError("%s: the path is inside the project; keep backups outside the repository" % what)
    return value


def environment_label(value):
    if not isinstance(value, str) or not ENV_LABEL.match(value):
        raise InputError("environment must be a short lowercase label such as staging or production")
    return value


def precheck(data, project_root):
    only_keys(data, {"schemaVersion", "environment", "target", "backupPair"}, "evidence")
    environment = environment_label(data.get("environment"))
    target = data.get("target")
    only_keys(target, {"environment", "localCopy"}, "target")
    target_env = environment_label(target.get("environment"))
    pair = data.get("backupPair")
    only_keys(pair, {"environment", "dbDumpRef", "envBackupRef", "takenTogether", "sampleDecrypt"}, "backupPair")
    pair_env = environment_label(pair.get("environment"))
    db_ref = validate_ref(pair.get("dbDumpRef"), project_root, "dbDumpRef")
    env_ref = validate_ref(pair.get("envBackupRef"), project_root, "envBackupRef")
    samples = pair.get("sampleDecrypt")
    only_keys(samples, set(SAMPLE_CHECKS), "sampleDecrypt")
    blockers = []
    if not (environment == target_env == pair_env):
        blockers.append("environment-mismatch: the rotation target, the DB dump and the env.php backup must name the same environment")
    if target.get("localCopy") is not False:
        blockers.append("local-copy: rotate on the target environment itself, never on a local or Docker copy restored from another snapshot")
    if pair.get("takenTogether") is not True:
        blockers.append("pair-not-taken-together: take a fresh DB dump and env.php backup together")
    for check in SAMPLE_CHECKS:
        if samples.get(check) is not True:
            blockers.append("sample-decrypt-not-confirmed:%s" % check)
    return {
        "schemaVersion": 1,
        "kind": "key-rotation-precheck",
        "environment": environment,
        "status": "blocked" if blockers else "passed",
        "blockers": blockers,
        "references": {"dbDumpRef": db_ref, "envBackupRef": env_ref},
        "note": "Evidence only. Passing is not permission to rotate; rotation remains a human-run, human-approved operation.",
    }


def audit(data):
    only_keys(data, {"schemaVersion", "environment", "activeKeyVersion", "cryptKeyCount", "tables", "thirdPartyColumns", "compromisedKeyVersions", "revocations"}, "evidence")
    environment = environment_label(data.get("environment"))
    key_count = nonneg_int(data.get("cryptKeyCount"), "cryptKeyCount")
    active = nonneg_int(data.get("activeKeyVersion"), "activeKeyVersion")
    declared = []
    for index, item in enumerate(data.get("thirdPartyColumns") or []):
        only_keys(item, {"table", "column"}, "thirdPartyColumns[%d]" % index)
        declared.append((ident(item.get("table"), "thirdPartyColumns table"), ident(item.get("column"), "thirdPartyColumns column")))
    compromised = [nonneg_int(v, "compromisedKeyVersions entry") for v in (data.get("compromisedKeyVersions") or [])]
    revocations = data.get("revocations") or {}
    only_keys(revocations, set(REVOCATIONS), "revocations")

    rows = {}
    for index, item in enumerate(data.get("tables") or []):
        only_keys(item, {"table", "column", "byKeyVersion"}, "tables[%d]" % index)
        name = (ident(item.get("table"), "table"), ident(item.get("column"), "column"))
        counts = item.get("byKeyVersion")
        if not isinstance(counts, dict):
            raise InputError("byKeyVersion must be an object of key version to row count")
        clean = {}
        for version, count in counts.items():
            if version != "unversioned" and not (isinstance(version, str) and re.fullmatch(r"[0-9]{1,6}", version)):
                raise InputError("byKeyVersion keys must be numeric key versions or 'unversioned'")
            clean[version] = nonneg_int(count, "row count")
        rows[name] = clean

    required = [(t, c) for t, c in CORE_COLUMNS] + declared
    missing = [("%s.%s" % pair) for pair in required if pair not in rows]

    by_table = []
    residue_total = 0
    for (table, column), counts in sorted(rows.items()):
        old = sum(v for k, v in counts.items() if k != str(active))
        residue_total += old
        by_table.append({"table": table, "column": column, "rowsOnActiveKey": counts.get(str(active), 0), "rowsOnOldOrUnversioned": old, "byKeyVersion": counts})

    new_key_active = key_count >= 2 and active == key_count - 1
    old_keys_remain = key_count > 1
    revoked = all(revocations.get(name) is True for name in REVOCATIONS)
    reasons = []
    if key_count < 1 or active > max(key_count - 1, 0):
        reasons.append("inconsistent-key-evidence: activeKeyVersion must be an index inside the crypt/key list")
    if missing:
        reasons.append("coverage-gap: no counts supplied for " + ", ".join(missing))
    if not new_key_active:
        reasons.append("new-key-not-active: the crypt/key list has no newer key than the one used by the data")
    if residue_total > 0:
        reasons.append("residual-ciphertext: %d encrypted rows are still under an old or unversioned key" % residue_total)
    if old_keys_remain:
        reasons.append("old-keys-in-crypt-key: retired keys remain in crypt/key; remove them only after human sign-off")
    if not revoked:
        reasons.append("credentials-not-revoked: web API/JWT tokens, OAuth/integration tokens and PSP credentials are not all confirmed rotated")
    if compromised and active in compromised:
        reasons.append("active-key-listed-as-compromised")

    if missing or any(r.startswith("inconsistent-key-evidence") for r in reasons):
        status = "UNVERIFIED"
    elif reasons:
        status = "INCOMPLETE"
    else:
        status = "REMEDIATED"
    return {
        "schemaVersion": 1,
        "kind": "key-version-audit",
        "environment": environment,
        "status": status,
        "cosmicSting": {
            "cve": CVE,
            "remediation": "REMEDIATED" if status == "REMEDIATED" else "INCOMPLETE",
            "guidance": "Follow docs/key-rotation-runbook.md (key retirement) and the security fire-drill / incident-response guidance."
            if status != "REMEDIATED" else "Complete.",
        },
        "report": {
            "newKeyActive": new_key_active,
            "residualRowsByTable": [{"table": t["table"], "column": t["column"], "rows": t["rowsOnOldOrUnversioned"]} for t in by_table],
            "residualRowsTotal": residue_total,
            "oldKeysRemainInCryptKey": old_keys_remain,
            "cryptKeyCount": key_count,
            "credentialsRevoked": revoked,
        },
        "tables": by_table,
        "reasons": reasons,
        "note": "Evidence only; a new key being appended is never reported as remediation. No ciphertext or key material is read or stored.",
    }


def sql(columns):
    pairs = list(CORE_COLUMNS)
    for spec in columns:
        table, _, column = spec.partition(".")
        pairs.append((ident(table, "--column table"), ident(column, "--column column")))
    lines = [
        "-- Read-only counts. Run on the TARGET environment by a human; add your table prefix if one is configured.",
        "-- Output is row counts per key-version prefix only. Do not paste row values anywhere.",
    ]
    selects = []
    for table, column in pairs:
        if table == "core_config_data":
            where = "WHERE `%s` REGEXP '%s'" % (column, PREFIX)
            version = "SUBSTRING_INDEX(`%s`, ':', 1)" % column
        else:
            where = "WHERE `%s` IS NOT NULL AND `%s` <> ''" % (column, column)
            version = "CASE WHEN `%s` REGEXP '%s' THEN SUBSTRING_INDEX(`%s`, ':', 1) ELSE 'unversioned' END" % (column, PREFIX, column)
        selects.append("SELECT '%s' AS tbl, '%s' AS col, %s AS key_version, COUNT(*) AS row_count FROM `%s` %s GROUP BY key_version" % (table, column, version, table, where))
    lines.append("\nUNION ALL\n".join(selects) + ";")
    lines.append("-- Also record: the number of keys in the crypt/key list (a number, never the keys) and the active key version (count - 1).")
    return "\n".join(lines)


def write_evidence(project_root, name, payload):
    directory = os.path.join(project_root, EVIDENCE_DIR)
    if os.path.islink(os.path.join(project_root, ".commerce-upgrade")) or os.path.islink(directory):
        raise InputError("the evidence directory must not be a symlink")
    os.makedirs(directory, exist_ok=True)
    target = os.path.join(directory, name)
    if os.path.islink(target):
        raise InputError("the evidence file must not be a symlink")
    with open(target, "w", encoding="utf-8") as handle:
        json.dump(payload, handle, indent=2, sort_keys=True)
        handle.write("\n")
    return os.path.join(EVIDENCE_DIR, name)


def main(argv):
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    sub = parser.add_subparsers(dest="command", required=True)
    sql_parser = sub.add_parser("sql")
    sql_parser.add_argument("--column", action="append", default=[], metavar="TABLE.COLUMN")
    for name in ("precheck", "audit"):
        p = sub.add_parser(name)
        p.add_argument("--input", required=True)
        p.add_argument("--project-root", default=os.getcwd())
    args = parser.parse_args(argv)
    try:
        if args.command == "sql":
            print(sql(args.column))
            return 0
        data = load_input(args.input)
        if args.command == "precheck":
            result = precheck(data, args.project_root)
            result["evidencePath"] = write_evidence(args.project_root, "key-rotation-precheck.json", result)
            print(json.dumps(result, indent=2, sort_keys=True))
            return 0 if result["status"] == "passed" else 2
        result = audit(data)
        result["evidencePath"] = write_evidence(args.project_root, "key-version-audit.json", result)
        print(json.dumps(result, indent=2, sort_keys=True))
        return 0 if result["status"] == "REMEDIATED" else 2
    except InputError as exc:
        fail(str(exc))
    return 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))

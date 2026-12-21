# Tool invocation audit logging (MCP-05)

Every run of a toolkit helper script is recorded as one structured JSON line in
`.commerce-upgrade/tool-audit.jsonl`. Entries are hash-chained (each carries the SHA-256 of
the previous entry), so edits, deletions and reordering are detectable. This complements
`.commerce-upgrade/audit-log.jsonl` (change hashes) and
`.commerce-upgrade/review/approval-decisions.jsonl` (human approval decisions, see
[high-impact-actions.md](high-impact-actions.md)).

## Scope

| Covered (local, in this repository) | Deployment side (not done by this repository) |
|---|---|
| `security_gate`, `review_change_plan`, `read_source`, `research_url`, `composer_probe`, `capture_uct`, `uct_runner`, `normalize_uct`, `build_plan`, `json_to_toon` | Forwarding the log to Splunk |
| Redaction, trace correlation, tamper evidence, alert evaluation, Splunk-format export | Splunk index retention and write-once access control |
| | Splunk dashboard and scheduled alerts |
| | `assess_tools.mjs` and host-agent tool calls (the AI host's own file/shell/MCP tools) |

Host-agent tool calls are logged by the AI host or MCP gateway, not by this toolkit.

## Fields

| Field | Meaning |
|---|---|
| `timestamp`, `epoch` | UTC ISO 8601 time of invocation |
| `traceId` | Correlates calls in one working session. `COMMERCE_UPGRADE_TRACE_ID` sets it; otherwise it is reused while calls are less than `sessionIdleSeconds` (1800) apart |
| `user` | `COMMERCE_UPGRADE_USER_ID` (set to the IMS/Okta identity) or the OS user, with `source` |
| `agent` | `service`, `script`, and the self-reported `COMMERCE_UPGRADE_AGENT` (claimed, not authenticated) |
| `tool`, `subcommand` | Script and its subcommand |
| `parameters` | Flag names with values; sensitive values become `<redacted:type>` |
| `status`, `errorType`, `exitCode` | `success`, `failure`, `blocked` or `error` |
| `responseSummary` | Exit status only. Output is never logged |
| `validation` | `allowlist` (tool in `tool-audit-policy.json`) and `arguments` (usage or gate rejection) |
| `approval` | Linked decision (`approved`, `denied`, `timeout`, `pending-approval`...) with approver and plan hash for `security_gate` |
| `prevHash`, `hash` | Chain |

Redaction masks values whose flag name looks sensitive (password, token, key, secret, email,
card, crypt...) and values shaped like tokens, JWTs, private keys, URLs with credentials or
email addresses. Strings are truncated at 120 characters. Rules live in
`tool-audit-policy.json`. Logging failures never change a tool's result.

## Commands

```bash
python3 .claude/scripts/tool_audit.py verify  --project-root .   # chain integrity, exit 2 if broken
python3 .claude/scripts/tool_audit.py alerts  --project-root .   # exit 2 when a rule fires
python3 .claude/scripts/tool_audit.py summary --project-root .   # dashboard counts
python3 .claude/scripts/tool_audit.py export  --project-root .   # Splunk HEC NDJSON
```

Alert rules (thresholds in policy): more than 100 invocations per minute per user, more than
5 consecutive failures, any tool outside the allowlist, 5 argument-validation failures within
5 minutes, approval denials/timeouts, and a tool's recent volume above 3 times its baseline.
A broken chain raises a `log-integrity` alert. A rejected tool call or failed registry check
(`tool_registry.py`, see `docs/tool-registry.md`) raises a high-severity `tool-registry-violation` alert.
A blocked `scan_injection.py` run raises a high-severity `injection-suspected` alert, and a blocked
`read_source.py` read (for example an attempt to reach `env.php`) raises a medium
`secret-path-read-blocked` alert; see `docs/injection-ir-runbook.md`.

## Splunk set-up (deployment side)

1. Forward `tool-audit.jsonl` (or the `export` output) to an index such as `commerce_upgrade_audit`
   with sourcetype `commerce_upgrade:tool_audit` (JSON, timestamp from `timestamp`).
2. Give the index retention per policy and no delete/edit rights to the generating service.
3. Schedule the alert rules above as Splunk alerts, and run `tool_audit.py verify` periodically.
4. Dashboard panels: invocations by tool/user/day; success/failure rate by tool; approval
   volume and approve/deny rate; validation failures by tool; top users. Review weekly.

The hash chain detects tampering after the fact; it is not signed, so protect the file in
central storage as described in step 2.

## Test matrix

`test/tool-audit.test.mjs` covers log completeness, multi-call correlation, redaction, tamper
detection, the failure/validation/unexpected-tool/volume alerts and export format.

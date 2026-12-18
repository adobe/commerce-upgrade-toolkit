# High-impact action list and approval gates (MCP-04)

Scope: tool calls and commands that the AI agent can propose while running the upgrade
workflow. The model proposes; a human decides. Review this list whenever a tool, command or
helper script is added.

A call is **high-impact** if it: changes or deletes hard-to-recover data; communicates outside
the session; moves money; changes access or security configuration; changes production or
deployment configuration; touches Confidential/Restricted data; or has legal or regulatory
effect. Every call on this list needs an approval gate. Calls not on this list run only after
allowlist and argument validation.

## Tiers

| Tier | Meaning | Approval |
|---|---|---|
| 1 | Highest risk | Human-operated only. The agent prepares a runbook and never executes. |
| 2 | High risk | Live human approval bound to the exact files, diff or command, and environment. |
| 3 | Routine / medium | Non-blocking run notice in the local/dev profile; no per-call prompt. Sensitive reads use the helper containment checks. |

## High-impact actions

| # | Action | Tier | Gate (where enforced) |
|---|---|---|---|
| 1 | Encryption key rotation or deletion, password-hash migration | 1 | `encryption-safety` guardrail; human-operated only; `commerce-security-reviewer` review |
| 2 | Reading or writing `env.php`, `auth.json`, `.env*`, secrets, crypt keys | 1 | `write-scope` and `untrusted-data` guardrails; `check-encryption-changes.mjs` flags `env.php` changes |
| 3 | Production or staging actions: `magento-cloud` / `ece-tools` CLIs, redeploy, sync, deploy, maintenance mode | 1 | `write-scope`: profile withdrawn on a production signal; human-run runbook only |
| 4 | Database schema or data mutation, sample-data install | 1 | `write-scope` ("Never automate…"); human-run runbook |
| 5 | Application, config or test file edits | 2 | Exact diff, files and environment approval; `review_change_plan.py review`; `security_gate.py gate` |
| 6 | Changes to auth, payment/vault, ACL, `webapi.xml`, GraphQL authorization, security-class DI preferences/plugins | 2 | `security_gate.py approve` (interactive TTY, `APPROVE <plan hash prefix>`), plus `commerce-security-reviewer` before write |
| 7 | `composer install/update/require/remove`, `composer config/auth`, resulting vendor or `config.php` effects | 2 | Separate `command-effects` exact-action approval |
| 8 | `composer_probe.py --op resolve|fetch` (scratch resolution) | 2 | Exact command, cwd, container and effects approved first |
| 9 | Cache flush, reindex, deploy-mode changes | 2 | Separate exact-action approval |
| 10 | Git mutations (commit, push, merge) | 2 | Separate exact-action approval; only the top-level session commits |
| 11 | Any command not in the reviewed routine scope, or with changed arguments or effects | 2 | Separate exact-command approval |
| 12 | Reading source, which may be Confidential | 3 | `read_source.py` containment and secret-path denies; secret-free snapshot |
| 13 | Controlled documentation fetch | 3 | `research_url.py` allowlist and redirect validation |
| 14 | UCT scan, PHPCS, PHPUnit, DI compile on already-approved code | 3 | Run notice naming instance, commands and effects; `verify` before execution |
| 15 | Metadata and report writes (`context/*`, `output/*`, `.github/reports/*`) | 3 | Fixed metadata allowlist in `write-policy.json` |

The agent must not approve its own actions. Approval of a sensitive change is recorded only by
a human through `security_gate.py approve` in an interactive terminal.

## Mapping to the MCP-04 Definition of Done

| Definition of Done | Status | Evidence / limitation |
|---|---|---|
| Documented high-impact action list | Met | This document |
| Gate pauses and waits for explicit approve/deny | Met | `write-scope` mandatory sequence; `docs/security-gate.md` (Human approval of sensitive changes) |
| Authenticated reviewer who is not the model | Partial | TTY requirement, optional `authorizedOperators`, and the proposing agent is refused. The reviewer is an OS user, not an authenticated identity (see Known limitations in `docs/security-gate.md`). |
| Decisions logged (tool call, reviewer, decision, timestamp) | Met for `security_gate.py approve` | `.commerce-upgrade/review/approval-decisions.jsonl`. Chat-level exact-diff approvals are not logged by the toolkit. |
| Timeout defaults to deny | Met | `approval.timeoutSeconds`, event `timeout` |
| Rate limiting, deduplication | Met | `approval.rateLimit`; events `rate-limited`, `duplicate-suppressed` |
| Risk-tiered routing | Met | Tier 1 human-only; `highest` paths need two distinct reviewers; `high` needs one |
| Approval UI context | Met | Proposer, finding, tier, approvals needed, per-file summary and reason, timeout |
| Offline reviewer | Partial | Unapproved plans stay blocked; no automatic Slack/email notification |
| Gate, denial, timeout, overload tests | Met | `test/security-gate.test.mjs` |
| Context-quality test with a colleague | Open | Manual: have someone who did not build it read the prompt and decide within 30 seconds |

## References

- https://developer.adobe.com/commerce/php/development/security/data-encryption
- `docs/security-gate.md`, `docs/security-migration.md`
- `.claude/guardrails/write-scope.md`, `secure-code-generation.md`, `encryption-safety.md`

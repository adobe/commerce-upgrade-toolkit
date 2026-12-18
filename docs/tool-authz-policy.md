# Tool authentication and authorization (MCP-02)

Stance: **zero trust, least privilege**. No tool runs on implicit trust, shared credentials or
inherited permissions. Agent identity is never authenticated by its own claim, and an agent never
holds more permission than the human operator who started the session.

## Layers

| Layer | Authentication | Authorization (enforced outside the model) |
|---|---|---|
| Operator → toolkit | The operator's local session, optionally bound to an IMS/Okta user id (`COMMERCE_UPGRADE_USER_ID`) | Standing local/dev profile; withdrawn on production signals ([write-scope guardrail](../.claude/guardrails/write-scope.md)) |
| Agent → helper script | Not authenticated: agent names are claims, recorded as `claimed` in the audit log | Per-role write allowlist (`write-policy.json`), `settings.json` allow/ask/deny lists, host permission prompts |
| Approval of sensitive changes | Live TTY, reviewer identity, `authorizedOperators` allowlist | Self-approval refused; dual approval for highest-risk paths; timeout denies ([high-impact-actions.md](high-impact-actions.md)) |
| Helper → network | n/a (no inbound endpoints) | Host allowlist and public-address checks ([egress-policy.md](egress-policy.md)) |
| Helper → Composer registries | Composer's own credentials inside the project container, used implicitly and never read by agents | Fixed read-only command set in `composer_probe.py` |

The toolkit exposes no MCP server, HTTP endpoint, token or session. JWT, audience, scope, mTLS and
session-binding controls therefore belong to the environment that hosts an AI feature or MCP
server; see "Deployment requirements".

## Reviewer identity

`security_gate.py approve` uses `COMMERCE_UPGRADE_USER_ID` (the reviewer's IMS or Okta id) when it is
set, otherwise the OS user. That value is checked against `authorizedOperators` in
`security-gate-policy.json`, written to the approval decision log and the tool audit log, and
compared with the proposing agent so nobody approves their own change. Populate
`authorizedOperators` in production use; an empty list accepts any interactive operator.

## Role and tool matrix

Authority comes from `write-policy.json`; this table must list every role in it (checked by test).

| Role | May write | May execute |
|---|---|---|
| `commerce-upgrade-researcher`, `commerce-architect`, `commerce-frontend-developer`, `commerce-security-reviewer` | Nothing (read-only proposals) | No |
| `commerce-upgrade-analyst`, `orchestrator` | Context/state, reports, `.commerce-upgrade/review/` evidence | Routine scope only, after the run notice |
| `commerce-developer` | `app/code/*/*/` application files, not `Test/` | Routine scope after an approved exact diff |
| `commerce-qa-engineer` | `app/code/*/*/Test/`, `dev/tests/` | Same as developer |
| `commerce-devops-engineer` | Listed cloud manifests and CI pipeline YAML | Same as developer |
| `commerce-documentation-engineer` | Report and docs Markdown/HTML only | No |

Always denied to every role: `vendor/`, `app/etc/env.php`, `auth.json`, `.env*`, keys and
certificates. Commands outside the routine scope (Composer changes, `setup:upgrade`, cache flush,
reindex, deployments, git mutations) need separate exact-action approval.

## Credentials

| Credential | Where it lives | Handling |
|---|---|---|
| Composer registry keys (`repo.magento.com`, vendors) | Developer's Composer home, mounted into the container by the local stack | Used only by `composer_probe.py` inside the container; never read, listed, printed or copied by an agent; rotated by the key owner |
| SSH keys / agent socket | Developer's host or stack volume | Never used by agent-run commands |
| Commerce crypt key, `env.php` | The Commerce instance | Human-operated only; see [encryption-safety](../.claude/guardrails/encryption-safety.md) |
| Deployment secrets (IMS/Okta client secrets, API keys for any hosted AI feature or MCP server) | Adobe Vault (CES+SS) | Referenced by vault path, never literal; rotate on a defined schedule; never in source, config, tool definitions or environment dumps |

`test/tool-authz.test.mjs` fails if shipped toolkit files contain a literal private key, token or
credentialed URL. The tool audit log redacts values with those shapes, and flag names such as
`token`, `password` and `key` ([tool-audit-logging.md](tool-audit-logging.md)).

## Deployment requirements (for the host running an AI feature or MCP server)

Not enforceable from this repository. The host must:

1. Authenticate every request with OAuth 2.0 (IMS or Okta), one client credential per MCP client,
   short-lived JWTs, and verify signature, expiry, issuer, audience and scopes on each request.
2. Reject tokens whose `aud` is not this server (token passthrough), and use mTLS between services
   where supported.
3. Enforce scoped tokens (for example `read:data`, `write:data`, `admin:cluster`) and per-tool RBAC
   server-side, never in the client.
4. Propagate the user's identity to downstream tools so the user's permissions, not a broad
   service account's, bound every action.
5. Not use sessions for authentication; use secure random session ids bound as
   `<user_id>:<session_id>`. Register IMS redirect URIs with the fewest exact origins and no
   wildcards.
6. Keep credentials in Adobe Vault, rotate them, scan source and images for hardcoded secrets, and
   log every authorized and unauthorized access attempt.

## Verification (run in the hosting environment)

| Test | Expected |
|---|---|
| Call a tool with no token | 401 |
| Call a tool with an expired JWT | Rejected |
| Call a tool with a valid JWT issued for another audience | Rejected |
| Use a `read:data` token for a write | 403 |
| Invoke a tool as a user lacking access to a resource | The user's boundary is enforced, not the service account's |
| Use user A's session id as user B | Rejected |

Record the date and result of each test in the ticket.

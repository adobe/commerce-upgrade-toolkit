# Tool registry and allowlist (MCP-01)

The toolkit keeps one version-controlled registry of every tool an agent may use:
`.claude/scripts/tool-registry.json` (mirrored to `.github/scripts/tool-registry.json`).
`tool_registry.py` verifies it. Related controls: `docs/high-impact-actions.md` (MCP-04),
`docs/tool-authz-policy.md` (MCP-02) and `docs/tool-audit-logging.md` (MCP-05).

## What is registered

| Section | Content |
|---|---|
| `helpers` | Each script in `scripts/`: exact name, version, source, SHA-256, allowed actions, accepted flags, risk tier, `requiresApproval`, permitted roles, approver, review date, `threatForgeReview`, `kodiakScan` |
| `builtinTools` | Read, Grep, Glob, WebSearch, WebFetch, Agent, Write, Edit, Bash with risk tier (Write, Edit, Bash are high and need approval) |
| `supportFiles` | Libraries and policies the helpers load (hashed) |
| `flavours` | Per flavour (`.claude`, `.github`): each agent file hash and its exact tool grant, digests of skills, commands/prompts, guardrails/instructions and hooks, and the hash of the settings permission block |
| `mcpServers` | Approved MCP servers. Empty: the toolkit ships none |
| `roles`, `toolAliases` | Role names and the mapping from Copilot tool names to Claude tool names |

## Runtime checks

```bash
python3 .claude/scripts/tool_registry.py verify [--strict-review]
python3 .claude/scripts/tool_registry.py check --role <role> <tool> [-- <flags>]
python3 .claude/scripts/tool_registry.py report
```

- `check` requires an exact name match (no wildcards, case-sensitive; `builtin:<Tool>` for built-ins), the approved version, an unchanged file hash, a registered role and only registered flags. Exit 2 means rejected.
- `verify` fails on an unregistered or missing script, hash mismatch, widened agent tool grant, changed skill/guardrail/hook digest, changed settings permissions, `settings.json` allow entries pointing at unregistered scripts, and any MCP server in `.mcp.json`, `.vscode/mcp.json` or `settings.json` that is not registered. A review older than `reviewIntervalDays` (90) is a warning, or a failure with `--strict-review`.
- Every rejection is written to the tool audit log and raises a high-severity `tool-registry-violation` alert.
- Dynamic discovery: no MCP server is registered, agents cannot write `.mcp.json`, and an unlisted server fails `verify`.

## Changing the registry

The registry is a security control: agents cannot edit it (deny rules) and `refresh` is human-only
(needs a terminal, the reviewer identity from `COMMERCE_UPGRADE_USER_ID`, a typed `approve`, and refuses
when the reviewer matches the proposing agent).

1. Edit the `.claude` files (script, agent, skill, setting).
2. `npm run generate:github`.
3. A human runs `python3 .claude/scripts/tool_registry.py refresh` and reviews the shown changes.
4. `npm run generate:github` again so the registry mirror matches.
5. Open a PR with security review.

Treat any update as a new tool: version and hash change, security review and approval are repeated.

- **Adding a tool:** requires a ThreatForge threat-model review, a Kodiak scan, approval by the feature owner and a security reviewer, then registration with every field. Set the new entry's `threatForgeReview`/`kodiakScan` accordingly.
- **Removing a tool:** remove the entry and confirm no code path or `settings.json` entry still references it (`verify` reports leftovers).
- **Adding an MCP server:** vet it with Security first, register it under `mcpServers` with pinned version and source, and add its approval record. Unvetted servers are rejected.

## Quarterly review checklist

- [ ] `verify --strict-review` passes.
- [ ] Each tool is still needed, at the approved version, and its hash matches.
- [ ] Risk tiers and `requiresApproval` still match `docs/high-impact-actions.md`.
- [ ] ThreatForge review and Kodiak scan status current; update `lastReviewed` through `refresh`.
- [ ] No unexpected `tool-registry-violation` alerts in the audit log.

## Not covered here (deployment side)

- Runtime allowlist enforcement in the host that runs the agents (this repo verifies and checks; it cannot intercept host tool calls).
- Recording ThreatForge approvals and Kodiak scan results (`pending` until recorded) and signed attestations of endpoint metadata.
- Registry review scheduling and Splunk alert routing.

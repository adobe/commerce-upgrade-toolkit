# Local channel inventory: listeners, bridges and who can call them

Threat: a local helper service that any process on the developer machine, or a web page the
developer visits (cross-origin requests, DNS rebinding), could call to start toolkit downloads,
environment setup, UCT runs or agent execution against a Commerce project that holds `env.php`
secrets. Architecture write-ups describe a "local bridge coordinating environment setup, toolkit
downloads and agent execution". This document records what this repository actually ships, so the
authentication model is explicit and a regression is caught in CI.

## Result

**This package ships no network listener and no bridge.** Searched: TCP and UDP servers, HTTP and
WebSocket servers, Unix domain sockets, named pipes, MCP servers and VS Code extension code in
`src/`, `scripts/`, `.claude/` and `setup.sh`. The only channel is a child process the developer
starts from their own terminal, with inherited stdio. A browser page or another local process has no
endpoint to reach, so cross-origin and DNS-rebinding attacks have nothing to target here.

This conclusion covers `@adobe/commerce-upgrade-toolkit` only. A component that is installed
separately (the `aio` CLI itself, an editor extension, or an agent host such as Claude Code or
GitHub Copilot) owns its own channel and must be inventoried by its owners; see "Outside this
repository".

## Inventory

| Entry point | Channel | Bind address | Request authentication | Actions it can trigger | Human gate |
|---|---|---|---|---|---|
| `aio commerce upgrade tools-setup` (`src/commands/commerce/upgrade/tools-setup.js`) | `spawn` of `npm` and `node`, `stdio: inherit` | none (no listener) | none needed: only the invoking terminal user can run it | downloads the toolkit package from the `@adobe` registry scope, then runs `setup-project.mjs` | the developer runs the command; the download must resolve at an exact version, from the expected registry path, with a sha512 integrity hash and verified `npm audit signatures`, otherwise it fails closed |
| `aio commerce-upgrade setup`, `update`, `agent select` (`src/commands/commerce-upgrade/`) | `spawn(process.execPath, [script])`, `stdio: inherit` | none | none needed | copy toolkit files into the chosen project, write ignore entries | the developer runs the command |
| `setup.sh`, `scripts/*.mjs` | direct execution from a terminal | none | none needed | same as above | the developer runs the command |
| Agent helpers in `.claude/scripts/` (`composer_probe.py`, `uct_runner.py`, `read_source.py`, `research_url.py`, `security_gate.py`) | invoked by the agent's own shell tool, argv only | none | none: they are CLI programs, not servers | see the action table below | `settings.json` permission rules, the `guard-tool-use` hook, session taint, separate exact-action approval |
| UCT container (`uct_runner.py`) | `docker run --rm --network none` | none: no network, no published ports | n/a | static analysis of mounted source | routine scope plus approval for container launch |
| MCP servers | none registered; `.mcp.json` is write-denied to agents and `tool_registry.py verify` reports unregistered servers | none | n/a | n/a | registry `refresh` is human-only (TTY) |

Not present, and the reason each matters: no HTTP route, WebSocket, Unix socket or named pipe; no
token, session or cookie; no CORS or `Origin` handling (nothing answers a browser); no state kept
between invocations beyond files under `.commerce-upgrade/`.

## High-impact actions and how each is gated

None of these can be requested over a network. Each is reachable only by the developer's own terminal
or by the agent's approval-gated shell tool.

| Action | Where | Gate |
|---|---|---|
| Toolkit download or update | `tools-setup`, `update` | Developer-run command; integrity and signature verification (see above); the release workflow publishes with provenance ([release-security-runbook.md](release-security-runbook.md)) |
| Composer `resolve` / `fetch` | `composer_probe.py` | Outside routine scope: exact command, cwd and container shown, separate approval; scratch directory only ([security-migration.md](security-migration.md)) |
| UCT container launch | `uct_runner.py` | Fixed `docker run --rm --network none --cap-drop ALL`; approved routine scope |
| `bin/magento`, tests, DI compile | agent shell | Allowlist, deny rules and taint in the `guard-tool-use` hook ([guardrail-enforcement.md](guardrail-enforcement.md)) |
| Encryption key operations | none by agent | Denied by hook and `settings.json`; human runbook ([key-rotation-runbook.md](key-rotation-runbook.md)) |
| Credentials (`aio` IMS tokens, Composer `auth.json`) | none | The toolkit never reads or forwards them: no source file handles IMS tokens, and Composer credentials are used implicitly by fixed metadata commands only |

## Release blockers

A release must not ship if any of these is true. `npm run check:listeners` enforces the first four
in CI.

1. A listener binds `0.0.0.0`, `::` or any non-loopback address.
2. A listener exists in code without the `local-channel-policy: reviewed` marker and the controls
   below.
3. Any response carries `Access-Control-Allow-Origin` (permissive CORS).
4. A remote (non-loopback) MCP endpoint is registered in a shipped `mcp.json`.
5. A request is accepted without a per-session secret.
6. An error response reveals the port, the project path, `env.php` content, or IMS organisation or
   project identifiers.

## Required controls for any future local listener

Prefer a channel only the intended client can open: stdio (JSON-RPC) with a child process, or a Unix
domain socket in a `0700` directory with a peer-credential UID check. A browser cannot reach either,
which removes the whole cross-origin and DNS-rebinding class. Use TCP loopback only when neither is
possible. `check-local-listener-policy.mjs` checks that a file marked `local-channel-policy: reviewed`
contains evidence of each control (it is a source heuristic, so the control still needs its own
behavioral test):

| Control | Requirement |
|---|---|
| Bind | `127.0.0.1` or `::1` only, on an ephemeral port (`0`), never a fixed port, or a `0700` Unix socket |
| Session secret | 256 bits from a CSPRNG (`crypto.randomBytes(32)`), per session |
| Secret delivery | `0600` file under `.commerce-upgrade/` (git-ignored) or an inherited environment variable or stdio; never a URL, log or project file |
| Secret comparison | constant time (`crypto.timingSafeEqual`) |
| `Host` header | accept only `127.0.0.1:<port>`, `localhost:<port>`, `[::1]:<port>` (defeats DNS rebinding) |
| `Origin` header | reject any present `Origin` not on an explicit allowlist |
| CORS | send no `Access-Control-Allow-Origin`; do not answer preflight for state-changing routes |
| Request shape | `POST` only, `Content-Type: application/json`, plus a custom `X-...` header, so simple cross-site requests fail |
| Failure handling | rate-limit repeated failures and log bad token, `Host` or `Origin` rejections to `.commerce-upgrade/` with no secrets and no internal identifiers |
| Error bodies | generic text; no port, path, organisation or project identifiers |
| High-impact actions | a valid request alone never authorizes them: they still need live TTY approval as above |

A listener that is added must also ship regression tests for: missing and wrong token, foreign
`Host`, foreign `Origin`, simple-request content types, non-loopback reachability, and failure rate
limiting. The reviewer of the pull request owns the `local-channel-policy: reviewed` marker; it is
a prompt for human review, not an approval.

## How to re-verify

- `npm run check:listeners` (also part of the CI job "Test and security").
- On a developer machine during an upgrade session, `lsof -nP -iTCP -sTCP:LISTEN` shows no listener
  owned by `node`, `python3` or the agent from this toolkit.

## Outside this repository

Needed from the owners of the components that are not in this package. Until the answers are
recorded, treat the "local bridge" as unverified:

- `aio commerce upgrade` plugin and any VS Code extension or agent host: list every listener (TCP
  port, Unix socket, named pipe, extension host), its bind address, how it authenticates requests and
  which actions it can trigger; apply the controls above; report any `0.0.0.0` bind or
  unauthenticated route as a release blocker.
- Architecture wiki: correct the description of the bridge to match this inventory.
- Incident response: see "IR scenario: local helper or bridge compromise" in
  [injection-ir-runbook.md](injection-ir-runbook.md).

## Safe use until a listener ships anywhere

- Stop any local helper or agent session when no upgrade is active.
- Do not browse untrusted sites in a session that is logged in through `aio login` or has Composer
  credentials mounted (for example Warden's `~/.composer`).
- Run the toolkit inside the project's Linux development container where possible.

See also [security-migration.md](security-migration.md), [tool-authz-policy.md](tool-authz-policy.md)
and [security-linux-publication.md](security-linux-publication.md).

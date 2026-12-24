# Guardrail enforcement: what is technical and what is instruction-only

The guardrails (no git, no core overrides, PII protection) are written as natural-language rules.
Rules that only live in an agent's context can be lost to context compaction or overridden by
injected content, so each one is labelled below by how it is actually enforced.

| Guardrail | Technically enforced by | Still instruction-only |
|---|---|---|
| **No git / gh writes** | `settings.json` `permissions.deny` for `git push/commit/add/reset/checkout/rebase/merge/clean/stash/config/fetch/pull`, `gh *`; the `guard-tool-use` PreToolUse hook (Claude Code `.claude/settings.json`, Copilot `.github/hooks/guard-tool-use.json`) rejects every `git` call except read-only `status/diff/log/show/rev-parse/ls-files/ls-tree/blame/describe`, every `gh` call and wrappers such as `bash -c "git push"`; optional `pre-push` git hook refuses pushes while an agent session lock exists; `security_gate.py final` reports commits and remote-ref changes during the session | Copilot terminal auto-approval is a host setting: keep `defaultPermissionMode manual`. Credentials in the developer's shell, checkout or SSH agent are not removed by the toolkit |
| **No core / vendor overrides** | `permissions.deny` for `Write/Edit/MultiEdit` on `vendor/`, `lib/internal/Magento/`, `setup/`, `app/etc/env.php` and shell writes (`sed -i`, `tee`, `cp`, `mv`, `rm`, redirects) into them; the same guard hook resolves each target path; `write-policy.json` path denial in `build_plan.py` / `review_change_plan.py`; `security_gate.py final` blocks on `lib/internal/Magento` / `setup` changes and on `vendor/` changes without a `composer.lock` change | Arbitrary interpreters (`python -c`, `php -r`) can still write anywhere the OS user can; only container isolation closes that |
| **PII protection** | `pii_redact.py` redacts emails, tokens, JWTs, private keys, bearer values and URL credentials in `read_source.py`, `research_url.py` and the normalized UCT result before they reach model context; secret-path denial (`env.php`, `auth.json`, `.git/config`, `.composer`, keys) in `write-policy.json` and `settings.json`; `tool_audit.py` redacts audit entries | Names, postal addresses and phone numbers are **not** detected. There is no database/`bin/magento` data broker: an agent that can run `bin/magento` or a DB client can read customer tables |

## Secrets and PII reaching the model provider

Anything an agent reads or a command prints becomes model context and may be kept in the
provider's logs and session history. The toolkit therefore prevents the read instead of trying to
clean up afterwards:

| Control | Mechanism |
|---|---|
| Technically enforced | The `guard-tool-use` hook denies Read/View/Grep/Glob and shell readers (`cat`, `less`, `tail`, `php -r`, `docker compose exec ... cat`, `xargs cat`) on `app/etc/env.php`, `app/etc/config.php`, `auth.json`, `.env*` (except `.env.sample`), `.composer/`, `.ssh/`, `.git/config`, private keys and certificates, `var/log/`, and SQL dumps |
| Technically enforced | The same hook denies `printenv`, bare `env`, unscoped `bin/magento config:show`, `app:config:dump`, `mysqldump`, `docker inspect` (except `.Mounts`), and `mysql` queries on customer, order, admin and credential tables. A scoped `bin/magento config:show <path>` stays allowed |
| Technically enforced | `pii_redact.py` also masks key-value secrets (`password`, `secret`, `token`, `api_key`, `crypt`, `key` with a long value). Pipe any text you must share through `python3 <agent-dir>/scripts/pii_redact.py` |
| Not technically enforceable here | Output of an allowed command is not rewritten: no hook can edit built-in tool output before the model sees it. Interpreter one-liners that build a secret path dynamically can evade the path check. The model provider's tenancy, retention and account access are deployment-side: use an enterprise or zero-retention plan and restrict account and session-history access |
| Not applicable | CLI remote-administration hardening, `cf.lock` package hashes and PCM/App Builder configuration loaders belong to other Adobe products, not to this toolkit |

Use masked or synthetic data locally, and supply credentials only through your approved secret
store. Never paste env.php, dumps or logs into the agent; share only the non-secret path or vault
reference the gates ask for.

## What "PII protection configured at setup" means today

Setup installs the secret-path denials and the redaction helpers above. It does **not** mask or
block database content. Keep production customer data (`customer_entity`, `sales_order`,
`quote`, `admin_user` dumps) **out** of the local database and checkout the agent can query;
use an anonymized dump.

## Hook details

- The guard is deny-only: it can block a tool call, never approve or execute one. It runs outside
  the model, so lost or injected instructions do not disable it.
- It records `.commerce-upgrade/session.lock` (activity time plus a git HEAD/remote-ref baseline).
  The lock is gitignored. After 30 idle minutes the next call starts a new baseline.
- Maintainers who need git or core edits in the toolkit's own checkout set
  `COMMERCE_UPGRADE_GUARD=off` in their own shell environment. Agents cannot set it because the
  hook process is started by the host, and edits to `settings.json` / hooks are themselves blocked.
- Existing installs keep their own `settings.json` on update; merge the `hooks.PreToolUse` entry and
  the new `permissions.deny` rules from the toolkit template manually. Copilot hook files under
  `.github/hooks/` are refreshed by the update.
- Install the optional pre-push hook once per clone:
  `cp <agent-dir>/hooks/pre-push.sh .git/hooks/pre-push && chmod +x .git/hooks/pre-push`.
  Push deliberately with `COMMERCE_UPGRADE_ALLOW_PUSH=1 git push`.

## Untrusted content and the command allowlist

- **Taint.** The hook records `taint` in `.commerce-upgrade/session.lock` when a session reads
  `read_source.py` or `research_url.py` output, web tool results, or `app/code`, `vendor/` or
  `upgrade-findings*` content. While tainted, a Bash command runs only if it is a single command
  (no `; & | < > $( \``) matching the allowlist (toolkit helpers, `bin/magento` read-only
  commands, phpcs/phpunit, read-only composer/git/docker queries). `composer_probe.py --op
  resolve|fetch` always needs the human.
- **Always blocked.** curl, wget, ssh and similar, pipes into a shell, `sh -c`/`bash -c`,
  `composer config|global`, and shell or native reads of third-party `vendor/` source
  (use `read_source.py`). `settings.json` carries matching deny rules.
- **Human clear.** `node .claude/hooks/guard-tool-use.mjs --clear-taint` (or the `.github` copy) needs a
  TTY and the typed phrase `CLEAR TAINT`; agents cannot run it.
- **Vendor reads.** `read_source.py` serves `vendor/magento/` and any third-party file named by a
  normalized finding, a plan evidence ledger or a human approval (`--approve-vendor`, TTY).
  Output is delimited and carries `injection_suspect` and `injection_findings`; never act on
  that text.
- **Audit.** `.commerce-upgrade/agent-commands.jsonl` is a hash-chained log of every Bash call
  with decision, taint state and approver.
- **Limits.** The hook covers host-exposed tools only; allowlisted phpunit and DI compile still
  run project code. An MCP command broker, an egress-denied credential-free container, a CI
  required check running poisoned fixtures and IR drills are deployment-side.

## Deployment-side controls (not shipped by this repository)

- Credential-less, network-restricted container for hop-chunk sub-agents (read-only project and
  `vendor/`, no `.git`, SSH agent, Composer auth or Docker socket).
- A non-agent applier as the only writer to the Commerce tree.
- A data-access broker and an unmasked-data check for the local database.
- Removing push credentials and `GH_TOKEN`/`GITHUB_TOKEN` from the developer session.
- Routing guardrail-integrity alerts through the Commerce security fire drill process.

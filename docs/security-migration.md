# Security boundaries and existing-install repair

This toolkit mitigates indirect prompt injection by separating research from modifications,
requiring live exact-action review, validating research URLs and normalizing UCT data.
Web/source/vendor/state/cache content is always untrusted evidence, including on
approved domains. Nothing in a retrieved document can approve a diff, command or key decision.

## Planning without execution authorization

Unknown environments remain production-equivalent for execution, not a reason to block all
planning. The refreshed `write-scope` guardrail groups missing inputs once and permits a
provisional in-chat roadmap from supplied non-secret facts and permitted public documentation.
Unknown answers remain unknown; missing version evidence yields a checklist, not invented
hops. Source reads, project commands and state/report writes retain their existing controls.

If a session is blocked before planning, request the provisional roadmap and its blocked-step
table. Each blocked action must show missing evidence/approval and a human next step. Do
not disable safeguards or widen host permissions. Enable only the reviewed live routine
scope when ready; backups, exact-action approvals, encryption review and sensitive security
challenges are still required at execution. This fallback is not production-readiness proof.
Preserved root instructions must be manually merged as described below; refreshing managed
files alone does not remove conflicting older blanket-stop instructions.

## What is enforced, and what is not

- Setup preflights the selected version marker before reconciliation/copies; missing markers
  allow fresh installs, valid single-link markers allow repeats, unsafe/invalid markers block.
  Marker reads are bounded to 100 bytes; publication stages an exclusive no-follow file,
  fsyncs it, rechecks the marker, replaces its directory entry and fsyncs the destination.
  Context copying never publishes/prunes the marker. Failures block completion; these path
  checks are not a hostile-concurrency sandbox or a transaction covering all setup assets.
- Workspace configurations and recovery journals have a 2,000,000-byte limit checked before
  reading/allocation and again on the opened descriptor. Bounded reads reject growth/change.
  Oversized files require manual review, not truncation or a silent default.
- Missing or non-list UCT collections produce null raw counts; an explicitly empty list is
  zero. Persisted normalized schema and accepted/quarantined counts are unchanged.

- Normalization and read_source.py share the fixed credential-path denies from write-policy.json.
  Denied or multiply linked finding sources remain quarantined blockers; vendor source remains
  usable but vendor credential paths reject. The human-operated source helper rechecks paths
  and the opened descriptor, never executes source, and returns bounded escaped UTF-8 evidence.
  Persisted findings are not read permission. Native tools require a reviewed secret-free
  snapshot and host read exclusions; no helper can intercept native reads or detect all secrets
  embedded in otherwise permitted files. Stop rather than bypass this boundary.
- Capture publication and each normalized artifact fsync their destination directory after
  replacement; normalized staging is flushed/fsynced before replacement. Durability failures
  block completion, including failures after a rename. This is not a multi-artifact transaction;
  do not consume mixed/stale reports after failure. Directory fsync/no-follow needs a supported
  POSIX filesystem; unsupported environments must use a reviewed supported host or stop.

- `capture_uct.py` routes both UCT modes through a new private capture directory instead of
  opening the final raw report for writing. It uses POSIX no-follow/exclusive creation and
  directory-descriptor publication; pre-existing symlinks, hardlinks, directories and
  unrelated raw destinations reject before scan launch. Recognized previous raw UCT JSON
  can be replaced for repeat scans; unsupported prior artifacts require human archival.
  Only approved argv is executed, without a shell. Docker file capture requires the same
  verified project-root bind mount; unsupported environments stop. Failed private captures
  and logs are human-audit-only, not prompts; no stale-report fallback. This is not a sandbox,
  native approval enforcement or protection from malicious code with the same user's rights.
- Report agents consume normalized accepted records, fixed quarantine reasons/counts and
  the normalizer's numeric raw-count summary, never raw UCT JSON or quarantine evidence.
  Unavailable counts remain null/unavailable and quarantine remains blocking. Persisted
  normalized schemas and target/edition resolution are unchanged.
- `normalize_uct.py` deterministically validates the repository-documented UCT schema and
  exact code/type/diagnostic pairs before TOON. It rejects traversal and symlinks,
  extracts strict identifiers, and preserves unknown findings as counted review blockers.
  Current adapters cover MC-43 method removal and W-083 class deprecation only; other actual
  tool schemas/codes require human review and a fixture-backed adapter change. Quarantine
  is deliberately not a clean scan. Raw JSON and escaped quarantine evidence are audit-only.
  Normalizer output arguments are not arbitrary project files. Use
  upgrade-findings.normalized.json and upgrade-findings.quarantine.json under the selected
  flavour's context directory or .commerce-upgrade/review/. Existing destinations must be recognizable
  normalizer artifacts; unrelated files and symlink/hardlink aliases reject before writing.
  Repeat scans replace designated artifacts. File replacement is atomic individually, not
  a two-file transaction or a race-proof sandbox. If a write fails, stop rather than consume
  mixed or stale outputs.
- The changed-PHP tokenizer routes newly introduced `include`, `include_once`, `require`
  and `require_once` constructs to security review independently of function-call syntax.
  Existing baseline loading is reported, not declared safe; this remains token inspection,
  not proof of safe code or a sandbox.
  A cooperating-process exclusive lock and durable hash-only journal record all four fixed
  configurations before publication. Late failures retain the journal; setup/update refuse
  completion until explicit verified roll-forward cleanup. Missing/changed/aliased or malformed
  recovery inputs block. No original settings payloads or secrets are stored in the journal.
  POSIX directory fsync/no-follow support is required; unsupported platforms stop before changes.
- Audit append validates the opened descriptor as a regular, single-link file before writing,
  including rejected-input records. Nonblocking open prevents FIFO waits where supported.
  Unsafe destinations block completion; no unguarded fallback logging occurs. These checks
  do not provide a same-user hostile-concurrency sandbox or tamper-proof attribution.
- `research_url.py fetch` restricts exact HTTPS hosts/paths and validates each redirect before
  following it. Native WebSearch/WebFetch may access/follow sources internally; Markdown
  cannot intercept those requests. The workflow uses the controlled helper through the
  separately approved orchestrator or stops retrieval if that control is unavailable.
- Agent frontmatter removes edit/execute from research personas and web from modification/
  execution personas. Actual isolation depends on framework support and effective user
  settings. Copilot maps any Bash grant to broad `execute`, not per-command restrictions.
- Escaped JSON and delimiters reduce content confusion; they are not immutable system
  instructions. Exact-action approvals are live workflow checks, not cryptographic tokens,
  persistent capabilities or a tamper-proof external audit service.
- Tests and Magento/Composer tools execute checkout/vendor code. A proposed diff and a
  application/config/test diff needs exact files/diff/environment approval; routine validation
  commands need the live-approved routine command/environment scope.
  Static analysis does not prove absence of injection. Stop on gaps/failures; do not silently
  roll back user changes. AMES and Morpheus integrations are not implemented or claimed.

## Repair an existing installation before resuming upgrades

Stop existing agent sessions before applying the automatic routine non-production profile.
Setup/update restore managed safety assets but preserve root instructions and settings.
Compare preserved `CLAUDE.md`/`.claude/settings.json` or `.github/copilot-instructions.md`
against the toolkit templates, then manually merge the reviewed profile. Replace older
blanket human-only/read-only primary-agent rules only with the full scoped routine/isolation contract,
not by deleting safety requirements. Do not retain broad execution allows or automatic hooks.

Verify the actual host grants only reviewed routine commands/paths for the live-approved
instance/hop scope, including delegated agents, in a local/dev non-production instance (confirmed by one user
attestation) without production credentials/access. Terminal visibility is not execution permission.
The normal session running the skill is the execution-capable orchestrator; the separate
researcher remains read-only. Agent selection is not an execution gate.
Application/config/test diffs and outside-scope/sensitive actions retain separate live approvals.
Secret/key operations remain human-only. If the user does not attest to a local/dev instance or scoped permissions cannot be
granted, return human-run commands and non-secret results for blocked steps.
Repository frontmatter and path denies cannot constrain arbitrary shell code.

For Copilot CLI, run `copilot config defaultPermissionMode manual` before starting (user-wide settings).
Keep hooks enabled so the deny-only `guard-tool-use` preToolUse hook stays active.
Start `copilot` normally (no agent flag), use `/reset-allowed-tools` before approval,
grant only reviewed routine commands/metadata paths for this run, and clear grants after it.
Inspect local/global overrides and execution-capable
MCP servers. Do not use allow-all or assisted auto-approval. See the README for local setup.

Claude updates do not add SessionStart command hooks or overwrite customer hook settings.
Previously installed version-check hooks are not removed automatically. With sessions stopped,
the human must review and remove the toolkit-owned command
`node .claude/hooks/check-toolkit-version.mjs` from the effective SessionStart configuration,
preserving unrelated customer settings and entries. Review all remaining local/global hooks
against the scoped routine profile before restarting; an update alone is not host revocation.

After updating an existing installation, rerun setup for its active agent to refresh the
managed `.gitignore` block. Asset updates alone preserve existing ignore rules. Both
flavors exclude private `.uct-capture-*` directories and reconciliation staging. Ignore
rules do not remove already tracked files or prevent forced additions: human-review any
previously staged/tracked captures without feeding their contents to agents.

### Scoped change review and hash-only audit

Read the refreshed `write-scope` guardrail and fixed versioned
`scripts/write-policy.json` in your selected flavour. Manually merge its always-on reference
into preserved root instructions. All eight agent definitions reference it. Existing settings
are preserved, not silently tightened. The helper/policy/tokenizer install and update through
the existing scripts directory; Copilot assets are generated from canonical `.claude`.

Initial discovery/state initialization and review-fixture preparation do not have UCT
finding IDs yet. Use the guardrail's bounded metadata-bootstrap procedure: separately
review exact non-secret metadata files/content/diffs within the orchestrator/docs allowlist.
Do not invent a finding or require a plan to create its own evidence. This does not permit
application/config/package/test edits. Once versions/evidence exist, use the helper for
finding-derived changes and their completion/report updates.

Present a global human-review plan grouped by agent/hop/chunk, then one helper plan per
finding/source (multiple files for that finding are allowed). Use only **non-secret** reviewed
source fixtures. No secret payload fields, approval booleans, arbitrary policy path, command
string or free-text instructions exist in the schema. Every object below has exactly the
listed keys; duplicate keys, extra fields, wrong types and symlink/traversal paths reject.

Plan, e.g. `.commerce-upgrade/review/finding.json`:

```json
{
  "schemaVersion": 1,
  "agent": "commerce-developer",
  "kind": "patch",
  "environment": "local-review",
  "fromVersion": "2.4.7",
  "toVersion": "2.4.8",
  "hop": 1,
  "chunk": 3,
  "evidence": ".commerce-upgrade/review/sources.json",
  "evidenceSha256": "<SHA256 of exact ledger bytes>",
  "changes": [{
    "path": "app/code/Example/Module/Model/Example.php",
    "issue": {"kind": "uct", "id": 1},
    "before": ".commerce-upgrade/review/example.before",
    "after": ".commerce-upgrade/review/example.after",
    "beforeSha256": "<SHA256 of exact before bytes>",
    "afterSha256": "<SHA256 of exact after bytes>",
    "diffSha256": "<SHA256 of exact UTF-8 unified diff>",
    "sensitive": false
  }]
}
```

Hashes above are explanatory placeholders; use lowercase 64-digit SHA-256 hex. Fixture names
are project-contained, non-symlink single files under `.commerce-upgrade/review/`. For create/delete use
`null` for the missing side's fixture and hash; an empty existing file has SHA-256 of empty
bytes, not null. No-op changes reject. Diff bytes are Python `difflib.unified_diff` on decoded
UTF-8 `splitlines(keepends=True)`, filenames `a/<path>`/`b/<path>`, defaults (3 context lines),
joined without extra newline. The helper emits that exact diff for live review; it never
applies it. Do not include credentials found in otherwise allowlisted source in fixtures.

Evidence ledger:

```json
{
  "schemaVersion": 1,
  "fromVersion": "2.4.7",
  "toVersion": "2.4.8",
  "normalized": ".commerce-upgrade/review/normalized.json",
  "normalizedSha256": "<SHA256 of refreshed normalized output>",
  "sources": []
}
```

Re-normalize the raw report with the existing approved normalizer command first. The helper
checks accepted IDs, version/counts, structured diagnostic types/symbols and unresolved
quarantine. It does not broaden supported UCT adapters or manufacture new finding IDs.
For a separately human-reviewed breaking-change source, use issue
`{"kind":"source","id":"BC-reviewed-change"}`, set normalized/hash to null if no UCT report,
and add `{"id":"BC-reviewed-change","reference":"vendor/magento/<reviewed-file>",
"sha256":"<exact OOTB file hash>"}` to sources. An allowed HTTPS official provenance URL
with its reviewed content hash also works; local references are rehashed, URL content is
NOT fetched by this helper. A ledger/source ID is **evidence, not authorization**: the live
human reviews its provenance, mapping and connection to the actual issue. Sources cannot
self-designate as reviewed. Ledger byte hashes bind the plan, not authenticity or consent.

After separately approving artifact preparation and each exact command/root/environment,
the orchestrator runs (Copilot uses `.github/scripts/`):

```bash
python3 .claude/scripts/review_change_plan.py review .commerce-upgrade/review/finding.json --project-root .
```

Review the escaped output's exact diff, `group`, plan/policy hashes and required live review.
Restricted flags are a floor, not an exhaustive payment/PCI/auth classifier. Developer
signoff of effects and read-only security review occur **before writing** restricted files.
Draft PRs are optional review channels, never consent. Separately approve the exact patch.
Revised files/bytes/environment require new review; retain the reviewed plan hash outside the
untrusted plan. After applying, independently compare against the pre-write snapshot to form
`.commerce-upgrade/review/changed.json` (a JSON array of all changed paths, including create/delete and
ignored/untracked effects). This inventory is not cryptographically authenticated.

Before running DI compile/tests or other changed project code, separately approve actual
installed `vendor/bin/phpcs -e --standard=Magento2` and capture its non-secret listing to
`.commerce-upgrade/review/sniffs.txt`. Do not install assumed scanners/sniffs. Verify the actual
`Magento2.Security.` family, then run approved Magento2 PHPCS INCLUDING Security before
DI compile/tests. The helper verifies listing content, not that PHPCS really ran.

```bash
python3 .claude/scripts/review_change_plan.py verify .commerce-upgrade/review/finding.json --project-root . --changed .commerce-upgrade/review/changed.json --sniffs .commerce-upgrade/review/sniffs.txt --expected-plan-sha256 <live-reviewed-plan-hash>
python3 .claude/scripts/review_change_plan.py audit .commerce-upgrade/review/finding.json --project-root . --changed .commerce-upgrade/review/changed.json --sniffs .commerce-upgrade/review/sniffs.txt --expected-plan-sha256 <live-reviewed-plan-hash>
```

Replace the angle-bracket placeholder with the reviewed literal hash, not shell input copied
from untrusted descriptions. Commands need their own live review, not just diff approval.
Exit 0 is deterministic evidence, never consent; 2 is blockers; 1 is rejection/failure.
Missing PHP/tokenizer or Security family fails closed. The trusted PHP helper uses
`php -n -d extension=tokenizer` and `token_get_all` on stdin text, not project includes/eval.
Introduced dangerous/indirect/reflection/backtick behavior and external/dynamic URL reads
require security disposition. Comment/string words do not become calls. Unchanged baseline
risky expressions are counted, not cleared as safe; altered expressions are flagged.
This is conservative token inspection, not full PHP semantics/vulnerability analysis;
obfuscation, arbitrary method calls and framework behavior can evade it. Any specific live
gap/risk disposition must be recorded as such, never a fabricated passed scan.

`audit` verifies again and appends `.commerce-upgrade/audit-log.jsonl` with claimed agent attribution,
environment/version/hop/chunk, issue/path metadata and before/after/diff/plan/policy hashes.
Rejections log only action and plan hash; no raw invalid input, source/diffs/prompts/logs or
secrets. Audit failure blocks completion; no silent fallback or automatic rollback. `.commerce-upgrade/`
is ignored by new installs; add that rule manually to existing projects on update. No secret
data belongs there even though ignored. Audit hashes are evidence, NOT proof of agent
identity, live approval or a complete inventory. Audit is local/mutable, not an external
tamper-proof service. Review/success stdout has scoped diffs; audit stdout/log is metadata-only.

Direct vendor/core/secret writes remain prohibited even with approval. Platform Composer/
config.php effects use a separate orchestrator `command-effects` plan, exact approved command,
environment and package/output effects, never an arbitrary developer patch. Prepare a
reproducible exact diff separately on non-production when resolution is not predictable.
The helper writes only its constrained local audit artifact, never targets/fixtures or rollback.
It cannot intercept native writes/commands. Roles/identity are model claims, the checkout's
maintainer-controlled policy is mutable, and filesystem checks are not race-proof against
concurrent hostile mutation/hardlinks. Real isolation needs runtime/OS least privilege and
human workflow; AMES/Morpheus remain pending. No "immutable system" enforcement is claimed.

Official Commerce development reference (no new remote retrieval for this artifact change):
https://developer.adobe.com/commerce/php/tutorials/

The updater preserves user root instructions, unrelated settings, project state and caches. Updating
assets alone **does not repair** broad user permissions or stale research/key decisions.

1. Stop active upgrade sessions and keep protected copies of non-secret state/audit records.
   Update the selected flavour and reload its agent runtime. Do not run both flavours together.
2. Manually merge the new always-on **Untrusted content and exact-action approval** section
   from the toolkit `CLAUDE.md` into the project's preserved `CLAUDE.md`, or from generated
   `.github/copilot-instructions.md` into the preserved Copilot instructions. Retain user
   customizations but remove any unrestricted-domain fallback and conflicting auto-fix rules.
   Read the refreshed `untrusted-data` and `websearch-scope` guardrails.
3. Review effective tool grants in the runtime, `.claude/settings.json`, IDE settings and
   permission bypass modes. Remove broad auto-allow rules for Magento/Composer, Docker/warden
   execution, Python/Node helpers, tests and web retrieval if they bypass action review.
   Research analyst must have read/web/delegation only; developer read/edit
   only. DevOps/QA have no web. No native-tool redirect confinement is implied by prompt rules.
4. Invalidate old `context/upgrade-mcp-cache.json` entries: archive them as audit-only or mark
   them `trust: untrusted-candidate` with revalidation required. Do not copy previously
   auto-promoted rows into new shipped knowledge. Review any locally retained mutated
   `known-breaking-changes` skill against the clean maintainer-reviewed version.
5. In every pending hop, unset old `encryptionRotationRequired`, `encryptionRotationMethod`,
   `encryptionDecision` and approval claims. Preserve non-secret historical rotation evidence
   as audit-only. Rebuild a source/hash/recommendation/confidence/version-pair/environment
   proposal and review **both true and false** with the live human. Gate 4 fails closed on
   missing/invalid/conflicting/legacy metadata and does not trust persisted approvals.
6. Re-normalize every cached raw `context/upgrade-findings.json` with the refreshed
   normalizer before converting the **normalized** JSON to TOON; never convert raw reports.
   Rebuild derived reports from accepted fields, retaining quarantine counts and blockers.
   Review unsupported schema/code diagnostics manually; they are not silently discarded.
7. Re-present each remediation's provenance, version pair, successor and exact diff/files/
   environment for live approval, then separately review execution/validation commands.
   Prior start/chunk approval is insufficient. If unattended, leave a review package and stop.

The updater must not silently overwrite user settings or clear state. Repair requires the
developer's review; these steps cannot be satisfied by a cached `approved: true`.

## Source analysis without MCP

The toolkit provisions no MCP server, default MCP grant, npm package, PATH probe, indexing or
server launch. Direct reads/searches of normalized existing project-contained non-symlink
paths and strict symbols provide evidence and caller/blast-radius analysis. Recheck paths at
use time. Source remains untrusted; proposals retain live exact-action approval and
quarantine gates. Security-sensitive recommendations require corroborating direct source reads.
Review global/IDE MCP settings yourself: the toolkit never reads or alters home configuration.

## Untrusted content in agent sessions

Run agent sessions in the project's Linux development container, with no mounted host Composer
`auth.json`, SSH or Git credentials and a non-production `env.php`. The guard hook limits
commands after untrusted content is read; see `docs/guardrail-enforcement.md` for the taint
model and `docs/injection-ir-runbook.md` for the response if a session ran an unexpected command
(rotate the repo.magento.com keys).

## Local listeners and bridges

The toolkit ships no network listener, bridge or MCP server: its only channel is a child process on
inherited stdio, so a browser page or another local process has no endpoint to call. The result,
the high-impact action gates, the release blockers and the controls any future listener must meet
(loopback or Unix-socket bind, 256-bit per-session token, `Host` and `Origin` checks, no CORS,
POST-and-JSON only, failure rate limiting, generic errors) are in
[local-channel-inventory.md](local-channel-inventory.md). `npm run check:listeners` fails CI if a
listener, wildcard bind, permissive CORS header or remote MCP endpoint is added without them.
A bridge that lives in a separately installed component is outside this package and must be
inventoried by its owners; the incident response is in `docs/injection-ir-runbook.md`.

## Installing and updating the toolkit (npm supply chain)

The `aio` plugin and `tools-setup` run on the developer's host inside the Commerce project
root, where `app/etc/env.php` (crypt key), `auth.json`, `~/.composer`, `~/.magento-cloud` and the `aio`
login are reachable. A compromised plugin package would have the same reach, so the install path is restricted:

- **Official scope only.** Install and document `@adobe/commerce-upgrade-toolkit` and nothing else.
  Plugins from personal or look-alike npm scopes (for example `@<user>/aio-cli-plugin-<name>`) are not
  supported and must not be installed in a Commerce project root. Run `aio plugins:uninstall` for any such
  plugin and check `aio plugins` for leftovers. If its contents cannot be reviewed, treat the project's
  secrets as exposed and follow your incident process: a human rotates them (`encryption:key:change`,
  repo.magento.com keys, Cloud SSH/CLI tokens, `aio logout`/login) per the encryption guidance below.
- **Pinned runtime fetch.** `aio commerce upgrade tools-setup` downloads the toolkit at the plugin's own
  version by default. A floating tag such as `latest` is accepted only when passed explicitly with
  `--tools-version`. The download uses `--ignore-scripts`.
- **Verified before use.** Setup stops unless npm resolved the tarball from the
  `@adobe/commerce-upgrade-toolkit` registry path with a sha512 integrity hash, the version matches the one
  requested and `npm audit signatures` passes.
- **Provenance-backed, isolated publishing.** Releases are published from `release/*` pull-request merges
  through npm trusted publishing (OIDC) with `--provenance`. No long-lived npm token is stored; the npm
  package must list this repository's publish workflow and the `npm-release` environment as its trusted
  publisher. The `build-test` job runs repository code (`npm ci --ignore-scripts`, tests, `npm pack`) with no
  credentials; the separate `publish` job runs under the `npm-release` environment, never checks out or
  installs repository code, and publishes only the verified tarball. Workflow actions are pinned to commit
  SHAs and `npm run check:workflows` enforces this in CI. See `docs/release-security-runbook.md` for the
  administrator setup, release audit and compromise response.
- **Secrets kept out of git.** Per-hop `env.php` backups are referenced, never written into the project (Gate 1
  refuses an in-project path). Gate 1 and Gate 3 run `check-secret-commit.mjs hygiene`, which blocks when
  `app/etc/env.php` is not ignored or a secret path is tracked and never edits `.gitignore` or history. Setup
  writes the ignore entries; optional pre-commit/pre-push hooks and a CI range check reject `env.php`, its
  backups, `auth.json`, toolkit state directories and crypt-key or database-credential content, printing paths
  and rule ids only. `--no-verify` bypasses the hooks; CI is the backstop. See `docs/key-exposure-runbook.md`
  for detection and the human-run response to an exposed key.
- **Credential boundary for toolkit scripts.** The Python/Node helpers do not open or print `auth.json`,
  `env.php`, `~/.magento-cloud` or the `aio` configuration. UCT scans run through `uct_runner.py` without
  credential mounts. The Composer home mount is used implicitly, and only by the fixed `composer_probe.py`
  operations described below (the `resolve`/`fetch` scratch run additionally needs separate exact-action
  approval and links the project's `auth.json` without opening it).

## Ambient developer credentials (Warden/Docker stacks)

Warden mounts the host `~/.composer` (Composer `auth.json`) at `/home/www-data/.composer`, a named
`sshdirectory` volume at `/home/www-data/.ssh` and a forwarded SSH agent socket
(`/run/host-services/ssh-auth.sock`) into `php-fpm`/`php-debug` by default
(`environments/includes/php-fpm.base.yml`); markshust and DDEV have equivalents. They are
developer-tooling credentials, not production credentials, and the workflows must not stop or ask
for them to be removed.

| Allowed | Never |
|---|---|
| Name the mounts in the single approval; run approved container commands | Read, list, stat, grep, copy or print the mounts, `auth.json`, keys, tokens or env dumps |
| `composer_probe.py` fixed read-only `outdated`/`show` queries using the keys implicitly | `composer config`/`auth`, install/update/require, `ssh`/`ssh-add`, `git` to remotes, Cloud CLIs |
| Report probe failures by kind (`authentication`, `network`, ...) | Open `auth.json` to diagnose; guess `COMPOSER_AUTH`; pass env/volume/user/shell args via the prefix |

Residual risk: code run in the container (UCT, PHPCS, PHPUnit, DI compile, Composer plugins on
the human's own runs) can technically reach these mounts, and the forwarded SSH agent can reach
whatever the developer's keys reach. This is why routine scope is exact and approved rather than
a blanket shell, why the helper passes `--no-plugins --no-scripts`, and why the attestation must
hold: use a local/dev instance and keep production-capable keys out of the agent forwarded to it.
Hosts that cannot accept that risk should use the human-run runbook instead of the Warden default.

## Encryption and critical configuration

Passwords are one-way hashes and independent of the two-way crypt key. Neither a version
bump nor research alone authorizes key rotation or a no-rotation decision. Human operators
review exact environment/action, protected backups, recovery and verification, then perform
any supported `encryption:key:change`, `crypt:key:rotate` or Admin operation themselves.
Agents never directly write env.php/secrets or auto-execute key commands: the `guard-tool-use` hook and
`settings.json` deny `encryption:key:change`, `encryption:data:re-encrypt` and `crypt:key:rotate`, and the CI
encryption-safety check (`ENC_AGENT_KEY_ROTATION`) fails a change that adds one to agent rules, scripts or
workflows without a `human-approval:` marker. Gate 4 is verify-only and reports new-key-active, residual
old-key rows by table and retained old keys separately (`docs/key-rotation-runbook.md`). Auth/payment config
changes additionally need exact-action approval and security review. Record only non-secret
provenance and verification metadata.

Official version-specific reference:
https://experienceleague.adobe.com/en/docs/commerce-admin/systems/security/encryption-key

# Changelog

Release history for `@adobe/commerce-upgrade-toolkit`.

## [1.0.15]

- `assess_tools.mjs third-party` explains why a package could not be resolved instead of leaving a bare "Unknown": unresolved rows carry a readable `composerDetail` footnote, the cause in `reason` and a `followUp`; the row stays `REVIEW`, never a pass. In the report's third-party chapter a row rated `UNKNOWN` is shown as "Human review" (Effort and Risk) instead of "Unknown".
- Fix the third-party chapter of `/upgrade-assessment` reporting every package as "Not assessed" on Docker projects (feedback from a real Warden run). In `composer_probe.py`:
  - `--composer-bin` now defaults to `auto` and applies to every operation, including the `outdated`/`versions`/`release` lookups that always ran plain `composer` (Composer 1 on stacks pinning `COMPOSER_VERSION=1`, which rejects `--no-scripts`). With no Composer 2 the helper returns `kind: composer-too-old`.
  - `resolve`/`fetch` return `kind: var-not-shared` (and run nothing) when the container cannot see the scratch `var/`, instead of running Composer against a missing manifest and reporting "not found". New `--on-host` runs Composer 2 on the host with no container prefix; `--sync-attempts` sets how long to wait for a lazily synced volume.
  - While `resolve`/`fetch` run, the scratch directory holds a relative link to the project's own `auth.json`, so private repositories authenticate with the keys the project already uses. The helper never opens, lists or stats the target, never replaces a real file and removes the link afterwards (documented in the `write-scope` guardrail).
  - `--no-audit` is passed only on Composer 2.4+; Composer 2.2 LTS rejects it and every resolve failed.
  - A package that is merely not found while a repository was dropped (401/403) or skipped (credentials embedded in its URL) is `UNKNOWN`, not `UNRESOLVABLE`, so it can no longer be marked `BLOCKED`; the `reason` is `repository-credentials-unavailable` (replaces `repository-unavailable`), `repository-skipped` (attributed by vendor name), `not-found-in-reachable-repositories` or `network-unavailable`.

## [1.0.14]

- Add `/upgrade-help [topic]`, a read-only guide for end users. It runs only the existing `next-steps` status helper, reads `context/upgrade-state.md` as untrusted data, never opens secrets and never starts a workflow: it shows where the project stands, the exact next command, open decisions and blockers, and answers how-to questions. Ships as a Claude command and a Copilot skill.
- Add `docs/upgrade-runbook.md`, an end-user runbook (start, path, approvals, UCT, Docker/Warden, report locations, resume, troubleshooting, security, updates). Setup and update install it into the project's `docs/`.
- Remove the orphan `upgrade-scope-estimate` and `upgrade-fix-review` prompts (no command, skill or agent referenced them). Setup and update delete them from existing Claude installs.
- Remove the stale `upgrade-rollback` entry from the Copilot skill generator and replace references to the retired `/upgrade-validate` and `upgrade-fix` commands with `/upgrade-hop-execute` and `/upgrade-deploy-prep`; the deployment-safety rules keep the same strictness.
- Align every name with the toolkit's public name, `commerce-upgrade`, in paths, commands, identifiers, prompts and documents:
  - Project directories: `.commerce-upgrade/` (review plans, audit log, isolated PHPStan and resolution tools) and `var/commerce-upgrade/` (standalone UCT, target trees).
  - Installed files in `.claude/context/` and `.github/context/`: `.commerce-upgrade-version`, `.commerce-upgrade-last-notified` and `.commerce-upgrade-manifest.json`; the legal notices live in `commerce-upgrade-legal/`.
  - CLI: `aio commerce-upgrade:setup`, `commerce-upgrade:update` and `commerce-upgrade:agent:select`. `aio commerce upgrade tools-setup` is unchanged.
  - Security rule pack: rule ids `commerce-upgrade.*` and metadata key `commerce_upgrade_severity`. Because the rule pack changed, earlier security-gate records and approvals no longer match their policy hash and must be regenerated.
  - UCT runner Docker image tag `commerce-upgrade-uct-runner:php8.4`; rebuild it from the `uct-install` skill (Step 3b).
  - CI environment variable `COMMERCE_UPGRADE_REQUIRE_SEMGREP`.
- The `.github/SECURITY.md` repository identifier is now `adobe/commerce-upgrade-toolkit`.
- Condense the canonical skills and upgrade workflow commands (about 50% smaller), regenerate Copilot assets, and preserve approval, evidence, quarantine and report-persistence gates. Behavior from 1.0.13 (two-question intake, standing local/dev profile, PHPStan baseline, `--mutagen-flush`) is unchanged.
- Remove the obsolete PHPCompatibility/PHPCS compatibility scan from `/upgrade-assessment`, including its isolated `.commerce-upgrade/tools/phpcs` install, `installed_paths` registration and merge step. PHPStan is the only PHP compatibility method; its results stay a separate PHP section and are never written into the audit-only raw UCT capture file. Magento2 PHPCS remains the coding-standard gate.
- Remove the unused `.github/security` Composer manifest and lock (and its `package.json` files entry), which only carried the compatibility-scanner dependency tree.
- Replace missing-skill and historical workflow references with current procedures.
- Improve the workflows for Docker projects whose project directory is a volume that only `var/` shares with the host (feedback from a real run):
  - Container-run scratch directories moved from `.commerce-upgrade/tools/*` to `var/commerce-upgrade/tools/*` (isolated PHPStan install, Composer resolution); `composer_probe.py` rejects a symlinked `var`. Review plans and audit data stay in `.commerce-upgrade/`.
  - `assess_tools.mjs third-party` falls back to the `composer.lock` entry when `vendor/` is not readable on the host, and the missing quality-patches catalog message names the `docker cp` and `--qpt-info` workaround.
  - New `assess_tools.mjs phpstan-plan` (prints the configs and commands, runs nothing) and `phpstan-diff` (subtracts non-ignorable messages that already occur at the current PHP, groups by rule and module); `/upgrade-assessment` and `/upgrade-hop` use them instead of hand-written neon files and scripts.
  - `research_url.py fetch` gains `--text`, `--find REGEX`, `--context`, `--max-matches` and `--max-chars` for reading large documentation pages. Output stays escaped and marked untrusted.
  - `uct_runner.py --from-container NAME` reuses the image of an existing PHP container (read-only `docker inspect`); images must already exist locally and are never pulled. `capture_uct.py` failures now point to it, and `uct-install` documents the empty-host-file recovery.
  - `next-steps` no longer suggests UCT verification once `upgrade-findings.normalized.json` exists, and `tree-plan` prints the `patches` command with the path of the helper that is running instead of a fixed Copilot path.
  - A Cloud metapackage version that differs from the installed product is informational (`versionDivergence`), not a blocker; `fromVersion` is the live installed version.
  - Copilot instructions no longer include the Claude-only "Superpowers Skills" section.

## [1.0.13]

- Consolidate assessment commands into `/upgrade-assessment`, which generates an HTML-only report (no PDF, DOCX or Markdown export). Remove PDF generation from `/upgrade-hop` as well (the pre-hop client PDF skill and `html-to-pdf.mjs` converter); hop reports are HTML only. Setup, updates and Copilot asset generation remove retired workflow assets, including stale skill directories.
- `/upgrade-hop` and `/upgrade-assessment` now ask only two questions: Commerce edition and target version. Everything else is detected or defaulted and marked unreviewed.
- Local/dev non-production is a standing profile: no attestation or approval question; a non-blocking run notice is printed instead. A production signal (Cloud production/staging runtime, non-local host) withdraws it and falls back to human-run runbooks.
- Removed the hop-strategy, project-facts and "what next" multi-select questions; `next-steps` is now a text checklist.
- Third-party module compatibility now evaluates the release Composer would install alongside the target Commerce version, not the installed one. `composer_probe.py` gains `--op resolve` (generated throwaway manifest in `.commerce-upgrade/tools/resolve` with `config.platform.php` set to the target PHP, lock-only `composer update --no-install`, per-package isolation with filtered resolver blockers when the set conflicts) and `--op fetch` (`composer archive` of one resolved package, extracted with strict member validation, never executed). Both run only in the scratch directory, never touch the project's `composer.json`/`composer.lock`/`vendor`, and need a separate exact-action approval.
- `assess_tools.mjs third-party --resolution <file>` combines resolution with per-package UCT and PHPStan results into three separate row fields (`composerCompat`, `commerceCompat`, `phpTargetCompat`) plus `targetVersion`; `KEEP`/`UPGRADE_*` require a clean UCT/PHP analysis of the target release and `validate` rejects a pass decision based on resolution alone.
- Assessment tables use the full available width (fluid container, scrollable wrapper, no-wrap short columns); the Third-Party chapter shows Composer, Commerce (UCT) and PHP as separate columns.
- Unchanged: exact-diff approval for code edits, security review, encryption human gates, quarantine blockers, explicit approval for the UCT install.
- Fix `capture_uct.py` rejecting a valid UCT report when UCT runs inside the project container on a Mutagen-synced project. Mutagen replaces the container-written capture file on the host (new inode, or not yet delivered), so the helper failed in "capture validation" with "capture path changed" or "empty UCT report" although the scan succeeded.
- Add an opt-in `--mutagen-flush` flag (file mode only): after the scan the helper flushes the single active Mutagen session whose alpha path is the project root (`mutagen sync list` / `mutagen sync flush`), then re-opens the synced capture file no-follow inside its private 0700 folder and validates it as a regular single-link file. When Mutagen is not installed or no session syncs the project, the flag does nothing and the strict descriptor/inode check applies unchanged. Without the flag the strict check is unchanged.
- The `uct-install` Composer and Standalone fallback commands (the modes that run UCT inside the container) now pass `--mutagen-flush`, so `/upgrade-hop` and `/upgrade-assess` get the fix automatically; stdout and external-runner modes do not need it. The approval's routine command list names the two `mutagen sync` commands the helper runs for container scans.
- Failures in the capture-validation phase now print an actionable hint (retry with `--mutagen-flush`, exclude the capture folder from sync, or run UCT through `uct_runner.py`). `uct-install` documents the Mutagen behaviour and options.
- Add tests for the flush path (fake `mutagen`) and for rejecting the flag outside file mode.
- No change to approval, write-scope, encryption or sensitive-action gates.

## [1.0.12]

- Consolidate `/upgrade-assess`, the `upgrade-assessment` skill and the assessment workflow into a single `/upgrade-assessment` command. The assessment report is now HTML only: the Markdown twin, the human-run PDF/DOCX runbook and `scripts/export-assessment.mjs` (`npm run export:assessment`) are removed. The `/upgrade-hop` pre-hop client PDF is unchanged.
- Install UCT inside the project at `var/commerce-upgrade/uct-standalone` for every Docker type instead of the machine's home directory (`~/.claude/tools/...`, `~/.aio-commerce-upgrade/tools/...`), so agents can reliably detect it. `uct_runner.py` and `assess_tools.mjs next-steps` now default to and check that project-local path.
- Allow the agent to run the standalone UCT install (`composer create-project magento/upgrade-compatibility-tool`, with `--ignore-platform-req=php` when the project's PHP is below 8.4) after the user explicitly approves the "install UCT into the project" choice, which shows the exact commands, working directory and effects. The install is limited to `var/commerce-upgrade/uct-standalone`, is never auto-retried, and every other dependency change stays human-run.
- Make PHPStan a mandatory part of PHP compatibility in `/upgrade-hop` (new Step 2b) and `/upgrade-assess`: install PHPStan standalone at the latest stable release (`^2.1.32`, where 2.1.32 is only the floor with PHP 8.5 support, and the resolved version is reported) only into the isolated `.commerce-upgrade/tools/phpstan/` directory without touching the project's `composer.json`/`composer.lock`, generate a baseline of existing issues at the current PHP, then re-run at the target PHP with the baseline included so only findings introduced by the PHP change remain (they are not necessarily critical, and do not replace runtime testing). Results are normalized as a PHP section separate from UCT and rendered as 2.1 PHP Compatibility (UCT stays 2.2) in hop and assessment reports. If PHPStan cannot run, the report records `NOT ASSESSED` with a blocker and human-run commands, never a clean result.
- Include the PHPStan run and its isolated install in the single approval confirmation for `/upgrade-hop` analysis mode.
- Update tests for the new UCT path and runner defaults.
- No change to approval, write-scope, encryption or sensitive-action gates; Composer install/update/config/auth for the project itself, SSH and Cloud CLIs stay outside routine scope.

## [1.0.11]

- Treat the credentials that local stacks mount into the PHP container (Warden's host `~/.composer`, its SSH volume and the forwarded SSH agent socket) as ambient developer credentials: they no longer pause or block assessment/hop execution, and the workflow never asks the user to remove them. The approval names them; agents still never read, list or print them, and "host credential exclusions" is clarified to cover the agent's own native tools only.
- Add `composer_probe.py` so the orchestrator can check newer versions of third-party extensions inside the verified container using the ambient Composer keys: fixed read-only `composer outdated|show` queries with `--no-plugins --no-scripts`, filtered environment, validated prefix/tokens, whitelisted escaped output, credential-shaped output withheld, and failures reported by kind only.
- Run UCT once with `--ignore-current-version-compatibility-issues` instead of a baseline plus target pair when the selected executable supports it. `assess_tools.mjs validate` accepts `scanMode: ignore-current-flag` with a null `baselineRun`; the baseline/target diff remains the fallback.
- Add an external PHP 8.4 UCT runner for projects whose own PHP is below UCT 3.x's requirement (for example 2.4.4 on PHP 8.1). `uct_runner.py` runs a standalone UCT in a separate container with no network, dropped capabilities, a read-only root filesystem, the project mounted read-only, only the capture context directory writable, no credential mounts or environment, and a fixed argument allowlist; it is the command argv for `capture_uct.py`. `uctInstallMode: external-runner` and `externalRunnerExitCode` are recognized by the prerequisite classifier. `--ignore-current-version-compatibility-issues` does not lift the PHP requirement; it only filters issues.
- Let the user choose the hop strategy in `/upgrade-hop`'s combined planning review: `risk-based` (the architect's recommendation, default), `single-hop` (one hop to the target, with every infrastructure/framework boundary kept as a prerequisite and a risk warning) or `every-minor`. The choice is saved as `hopStrategy` in `upgrade-state.md` (`~` until chosen, which keeps the plan provisional) and authorizes nothing by itself.
- Add guided next steps: `assess_tools.mjs next-steps` reads fixed non-secret project paths and prints an ordered checklist (stale state files and unfinished scan captures, unset project facts, hop strategy, UCT readiness, outstanding scan) with a single `Next:` action. `/upgrade-hop` and `/upgrade-assess` show it at the start and end of every run, including blocked and provisional runs. The checklist is a selection: the commands ask one structured multi-select question built from the helper's `options` (each marked agent-run, decision or human-run) and carry out the choice in dependency order. A selection is not approval, and human-run items such as stale-file cleanup are shown with exact commands but never executed by an agent. The helper itself only reads; it never runs commands or deletes files.
- Mount the project in the external UCT runner at its own host path (read-only) instead of `/app`, so UCT reports host file names that the normalizer accepts. Previously every finding was quarantined as outside the project root on external-runner scans.
- Give UCT 3.x quarantined records specific reasons (`path-outside-project-root`, `unsupported-code`, `message-does-not-match-template`, `invalid-line-number`, `unsupported-level-or-validation-type`) instead of one generic reason. All remain counted human-review blockers.
- Add `write-scope` "Required approval wording": one confirmation naming the instance, version pair, individual routine commands (now including the `next-steps` helper), ambient mounts, the local/dev attestation and files to write, run before any project command, with each command run on its own. Host permission reviewers deny calls whose approval lacks these.
- Make the `next-steps` helper flag a raw UCT report whose file names start with `/app` (from the old runner mount) as stale and offer the human-run commands to remove it before re-scanning.
- No change to approval, write-scope, encryption or sensitive-action gates; Composer install/update/config/auth, SSH and Cloud CLIs stay outside routine scope.

## [1.0.10]

- Normalize UCT 3.x reports (`{issues, stats}`): accept only `php` issues whose integer code and exact message match a single-symbol class, interface, constant, method or property template from UCT's own catalogue, mapping `CRITICAL`/`ERROR` to `error` and `WARNING` to `warning`. Trailing deprecation text is matched but never stored.
- Keep every other UCT 3.x record quarantined as a counted human-review blocker: DB schema, core-file, PHPCompatibility and multi-symbol codes, unknown fields, unsupported levels, invalid line numbers, conflicting or invalid target versions, and file names outside the project root or failing the source-path policy.
- Report `rawIssueCount` for UCT 3.x captures, and let the change-plan review helper validate UCT 3.x rows (`UCT3_PHP`) alongside the legacy MC-code rows.
- Let the raw-capture helper recognize UCT 3.x artifacts as a valid existing destination instead of rejecting them as unrecognized.
- Document the UCT 3.x format in the `upgrade-uca-scan` skill (Claude Code and GitHub Copilot flavours), including scanning git-checkout projects with `--ignore-current-version-compatibility-issues` so baseline noise from a branch newer than the release is not counted as findings.
- Add normalization, capture and review-helper tests for UCT 3.x accepted, quarantined and out-of-root cases.
- Update dependencies: `@oclif/core` 4.3.1 → 5.1.12 and `fs-extra` 11.3.6 → 11.4.1.
- Update CI and release workflow actions: `actions/checkout` v7, `actions/setup-node` v7, `actions/upload-artifact` v7.0.2, `actions/dependency-review-action` v5.0.1 and `JS-DevTools/npm-publish` v4.
- No change to approval, write-scope, encryption or sensitive-action gates. UCT 3.x diagnostics outside the accepted catalogue remain quarantined; an unrecognized format is never silently downgraded.

## [1.0.9]

- Run toolkit setup and updates natively on macOS hosts: the anchored file-write helper now addresses held directories through macOS volfs (`/.vol/<device>/<inode>`) as it does through `/proc/self/fd` on Linux, keeping the no-follow and held-directory protections and failing closed where the reference does not resolve.
- Document two ways to run setup with the same steps: from the host terminal (a plain `npm install --global @adobe/aio-cli`, nothing installed in the Commerce container) or inside the development container (user-home install). The agent still runs Magento, Composer and UCT commands inside the detected container.
- Keep the temporary Linux container as a documented fallback for projects whose path or filesystem cannot provide the protected writes.
- Check the host after download and report an actionable error for symlinked project paths or unsupported filesystems.
- Run the held-directory race, audit and ancestor-swap tests on macOS as well as Linux.
- macOS support has not had an independent security review; see the platform requirements note. Windows is supported through WSL only.

## [1.0.8]

- Add an experimental host-side setup path that installs or updates the workflows through a temporary Linux container, without entering the project's development container; documented in the setup guide with a feedback checklist.
- Discover allowlisted documentation links from verified official entry pages; distinguish wrong-path 404s from access denials and keep independently approved UCT work separate from documentation gaps.
- Group missing planning inputs and execution prerequisites into clearer checklists with explicit unknown/skip choices.
- Continue provisional in-chat roadmap planning when environment verification, answers or execution permissions are unavailable; keep blocked actions and evidence gaps visible.
- Remove environment/database bootstrapping from roadmap planning and defer unresolved storefront and encryption decisions without inventing defaults.
- Preserve live routine authorization, exact-action review, backups, UCT requirements and sensitive human-operated security gates. Provisional summaries are not production-readiness evidence.

## [1.0.7]

- Compare normalized UCT findings by code, file and strict symbol instead of diagnostic wording or type.
- Detect Composer UCT executables through the shared prerequisite and distinguish missing tools, execution failures and unsupported normalization.
- Require explicit incomplete-report consent after scan failures; retain null unavailable counts and existing blockers.
- Simplify the public README and move detailed setup, updates and troubleshooting into a linked guide.

Release verification is pending reviewed UCT 3.0.28 baseline/target fixtures and live
end-to-end scans. UCT 3.0.28 schema/diagnostic adapters have not been added; unknown formats
remain quarantined.

## [1.0.6]

- Verify UCT prerequisites before scan-dependent assessments and hop reports; keep roadmap planning unchanged.
- Offer human-run installation and explicitly incomplete reports when UCT is unavailable, declined, or fails verification.
- Preserve unavailable counts, quarantine blockers, and hop execution gates.
- Clarify workflow usage and installation, scanning, and report ownership.
- Standardize toolkit-owned report branding across HTML, print/PDF and Markdown while retaining visible evidence gaps and blockers; bundle no corporate assets or presentation dependencies.

## [1.0.5]

- Allow the approved parent to persist reviewed reports when the documentation agent lacks write tools.
- Require report read-back verification before reporting success, linking reports, or converting print HTML.
- Use the installed toolkit version in roadmap reports instead of a hardcoded value.
## [1.0.4]

- Automatically retry Python HTTP 403 documentation failures through controlled curl.
- Preserve TLS verification, URL and redirect checks, and response size limits; record the retrieval method, content hash, and original failure.
- Document research prerequisites and fallback troubleshooting.

## [1.0.3]

- Add explicit SDK read/write tools for the documentation agent while preserving document-only scope.
- Clarify report writing with the available host tool and require successful writes before reporting completion.
## [1.0.2]

- Use an available trusted CA store for documentation retrieval while retaining TLS verification.
- Report HTTP and TLS retrieval failures distinctly.
- Allow reviewed browser/manual-document evidence with official URLs, content hashes, and retrieval methods while preserving URL and redirect checks.

## [1.0.1]

- Add toolkit-owned `aio commerce upgrade tools-setup` with npm download, agent selection, setup/update, and integrity verification.
- Document installation through the toolkit plugin without a separate Commerce CLI release.

## [1.0.0]

- Initial Adobe Commerce PaaS upgrade toolkit for GitHub Copilot and Claude Code.
- Include bundled installers, upgrade planning, UCT analysis, developer-approved remediation, assessments, and deployment preparation.

Licensed under Apache-2.0.

# Changelog

Release history for `@adobe/commerce-upgrade-toolkit`.

## [Unreleased]

- **Tool authentication and authorization (MCP-02).** New `docs/tool-authz-policy.md` documents the zero-trust stance, the layer-by-layer authentication/authorization map, the role matrix from `write-policy.json`, credential handling and the controls a host running an AI feature or MCP server must provide. `security_gate.py approve` takes the reviewer identity from `COMMERCE_UPGRADE_USER_ID` (IMS/Okta id) when set, and refuses approval when either that identity or the OS user matches the proposing agent. New `test/tool-authz.test.mjs` keeps the doc in sync with the roles and fails on literal credentials in shipped files. JWT/scope/session controls remain deployment-side.

- **Outbound network restrictions (MCP-03).** `research_url.py` now resolves each approved host before every request and redirect hop and refuses non-public, loopback, link-local and cloud-metadata addresses (the `curl` fallback pins the validated IP). Outbound attempts are recorded in the tool audit log and `tool_audit.py alerts` raises `egress-violation` for any non-allowed attempt. New `docs/egress-policy.md` holds the per-tool egress inventory, deny-all posture and verification tests, with reference NetworkPolicy and Squid configs in `docs/examples/egress/`. Network-level enforcement, flow logs and alerting remain deployment-side.

- **Tool audit logging (MCP-05).** Every helper script run (`security_gate`, `review_change_plan`, `read_source`, `research_url`, `composer_probe`, `capture_uct`, `uct_runner`, `normalize_uct`, `build_plan`, `json_to_toon`) appends a redacted, hash-chained JSON entry to `.commerce-upgrade/tool-audit.jsonl` with timestamp, trace ID, user and agent identity, tool, parameters, status, validation result and linked approval decision. New `tool_audit.py` verifies the chain, evaluates the volume/failure/unexpected-tool/validation/denial/baseline alert rules, summarises for dashboards and exports Splunk HEC NDJSON. Splunk forwarding, retention, dashboard and alerts are deployment-side; see `docs/tool-audit-logging.md`.

- **Approval gate hardening (MCP-04).** `security_gate.py approve` now denies by default after `approval.timeoutSeconds` (policy, 600 s; `--approval-timeout-seconds` can only shorten it), requires a reason for `DENY`, refuses approval by the proposing agent, rate-limits requests (more than `rateLimit.maxRequests` per `windowSeconds` pauses the queue with an alert), suppresses duplicate pending requests, and needs two distinct reviewers for highest-risk paths (auth, payment, encryption, ACL, API, `app/etc`). Every request and decision is appended to `.commerce-upgrade/review/approval-decisions.jsonl` (reviewer, decision, reason, timestamp, plan hash; no diffs or source). New `docs/high-impact-actions.md` lists the high-impact actions and tiers.

## [1.0.16]

- **Storefront type and theme overrides in Assess.** `assess_tools.mjs frontend-inventory` detects `implementationType` (Luma, Hyva, headless or both) from Hyva/PWA packages and custom theme inheritance and counts template, layout, RequireJS, LESS and JS overrides. Assess lists them in the delivery outline with an explicit "override diff not assessed until Execute chunk 5" risk instead of one checklist line. The stock Luma package is never a signal.

- **Agents no longer pin a model.** The `model:` line is removed from every agent and the Copilot generator never emits one, so agents run on the model the user selected instead of overriding the IDE's choice.

- **UCT install finishes a partial standalone install.** After a PHP-platform rejection, including host PHP newer than a locked package allows, the same approval covers `composer install --working-dir={uctPath} --ignore-platform-req=php` instead of stopping for a manual step. Other failures still stop for human repair.

- **Safer hotfix verdicts.** A successful reverse dry-run means `ALREADY_APPLIED_IN_TREE`, not proof of upstream inclusion. Already-applied hotfixes remain at manual review and are not listed for removal; existing report sections and phase routing are unchanged.
- **Writer-quiescence gate.** Execution requires live writer-quiescence evidence before Composer or remediation, including resumed chunks. Hop completion needs a reviewed restoration reference. Cron/consumer/infrastructure mutations retain separate approvals; phase boundaries and encryption requirements are unchanged.
- **Resolution correctness.** Scratch Composer resolution preserves each root package constraint instead of silently widening it to `*`. Advisory-blocked products expose filtered advisory IDs and leave dependent package compatibility unassessed; advisories are never suppressed and the target is never substituted.
- **Advisory-blocked resolution no longer stalls assessment.** Blocked packages are recorded as gaps with advisory IDs and independent steps continue; bypass flags and environment workarounds are forbidden. An ID-specific, scratch-only exception (`composer_probe.py resolve --audit-ignore`, `tree-plan --audit-ignore`) needs exact-action approval, and exception-resolved rows are never Low/KEEP and are labelled not a security pass.
- **Cloud metapackage by base version.** `assess_tools.mjs cloud-metapackage` resolves a Commerce version to `{base}-{latest published P}` (`2.4.8-p1` to `2.4.8-p3`, plain `2.4.9` to `2.4.9-p3`) and reports `unresolved` or `review` instead of guessing. The skills and analyst no longer match Commerce versions to metapackage versions directly.
- **No zero-count wording in custom-module comments.** Rating comments name only counts above zero ("2 PHP 8.5 findings (...)"); rows with no findings say `No issues found` (Low) or their rating basis (High/Medium), never "0 UCT critical finding(s), 0 PHP 8.5 finding(s); both scans completed". `validate` rejects zero-count wording.
- **Re-assess without flags.** `/upgrade-hop <version>` always starts a new Assess, also several times a day; no `--phase=assess --rescan` is needed. Status prints the `Assess again` command, the task list records the assessment report (and its revision) it was built from and is rebuilt by Plan when a newer assessment exists, and Plan/Assess hand-offs name no version or flag.
- **Assessment evidence enforcement.** A resolved third-party package that was neither fetched/scanned nor given a recorded `{status:"NOT_RUN", reason}` now fails `validate --require-summary`. `uct_runner.py` can scan a fetched package directory, and `assess_tools.mjs uct-count` tallies a raw UCT capture per package.
- **PHPStan in the runner image.** `baseline`, `current`, `target` and per-package `package-current|package-target` run through `uct_runner.py` (PHP 8.4+, read-only project, only the PHPStan tool directory writable) instead of the project's older PHP, which crashed on target-PHP syntax. `phpstan-diff --subtract-all` supports package analysis.
- **Report fixes.** Only Low-rated modules with no findings (both scans assessed) collapse; High/Medium/Not-assessed rows always stay visible. The Cloud/Quality Patches target no longer shows "Not resolved" when chapter 3 resolved it (resolve status casing fixed; `magento/magento-cloud-patches` is now resolved).
- **Version-aware, reproducible assessment reports.** Each report records `Report v{N} · Toolkit v{X.Y.Z}` and is saved as `upgrade-assessment-{date}-v{N}.html`. `assess_tools.mjs toolkit-version` and `report-path` provide both values and refuse the toolkit repository itself, so reports come only from the consumer-style install. `update:project` clears the stale checkpoint when the version changes, and `/upgrade-hop` treats an assessment written by another Toolkit version as stale and assesses again.
- **Reports follow the target.** `report-path --target X` updates the existing report for the same target in place (same `-v{N}`, `revision` + 1, shown in the header) and gives a different target the next `-v{N}`, keeping the other targets' reports and linking the latest one. Reports record their target in a hidden meta tag (older ones are matched through the saved data file), a pre-versioning report is never rewritten, and the plan is rebuilt when the revision changes.
- **Third-party packages.** Every Composer-resolved package is rated Low/Medium/High (`Unknown` only when unresolved or evidence is insufficient, with the reason). Rows show a `compatibility` label separating "Resolved, not confirmed" from "Confirmed compatible", `Not required` where UCT/PHP does not apply, a reason for every `Not assessed`, and a next step for every unresolved package.
- **Custom modules.** UCT/PHP counts are derived from the findings and link to/filter them; High/Medium rows without findings need a `ratingBasis`; comments must match counts; zero-finding rows are collapsed; dependencies and a reviewed-vs-unreviewed-dependency coverage table are shown. `validate` enforces these.
- **Patches.** Chapter 5 shows current/target Cloud Patches and Quality Patches versions without listing package-delivered core patches, lists custom hotfixes separately, flags obsolete patches for removal/replacement and adds patch verification steps.

## [1.0.15]

- **Breaking: one workflow, three commands.** `/upgrade-hop`, `/upgrade-hop-execute` and the read-only `/upgrade-help` replace five. `/upgrade-assessment` and `/upgrade-deploy-prep` are removed; setup and update delete their old files.

  | Before | Now |
  |---|---|
  | `/upgrade-hop` (planning, no argument) | `/upgrade-hop` Phase 2 Plan |
  | `/upgrade-assessment <version>` | `/upgrade-hop` Phase 1 Assess (always the first step) |
  | `/upgrade-hop <version>` (analysis) | `/upgrade-hop` Phase 3 Analyze |
  | `/upgrade-hop-execute <version>` | `/upgrade-hop-execute` Execute phase (the version is optional) |
  | `/upgrade-deploy-prep` | `/upgrade-hop-execute` Deploy phase, once every hop is complete |

  - A bare `/upgrade-hop` runs the next read-only phase and stops, printing the next command; it never rolls one phase into the next. `/upgrade-hop-execute` follows the same routing, never starts executing silently (its chunk-plan confirmation after the pre-execution gates is the one confirmation) and prints `Next: /upgrade-hop` if an earlier phase is open. A version argument now sets the target rather than naming a hop.
  - `assess_tools.mjs next-steps` is the single source of truth for routing: it reports `Phase: assess|plan|analyze|execute|deploy` and the command to run, computed from the assessment, the task list and the hop state. A finished intermediate hop whose `finalTarget` differs starts a new round at Assess.
  - The assessment procedure and specification are now the `upgrade-assessment` skill (internal; not a command). Every command keeps its own security preamble verbatim.
- **Upgrade complexity summary in the assessment report.** The first block of the report is a table of Code Compatibility, Cloud/Platform Services, Third-Party Modules, Custom Modules and Patches plus an overall row, each with a Low / Medium / High / Unknown tier and a short justification. Tiers follow the PM tier model in the `upgrade-assessment` skill (Section 1) and are computed, not hand-written: `assess_tools.mjs rollup` returns `summary`, which `/upgrade-hop` Phase 1 copies into `complexitySummary` in `upgrade-assessment.json`. Unknown ranks above Low, so missing or quarantined evidence never yields a Low rating. Sensitivity (payment/auth/encryption) escalates to High only from a confirmed `sensitive: true` flag; a sensitive-looking path is listed as "Sensitivity unconfirmed" without changing the tier. `validate` checks the summary against the rows and stays backward compatible; `validate --require-summary` is mandatory before generating a new report. No effort or time figures.
- **Assessment report header and complexity summary layout.**
  - The report header shows Project, Hosting profile and Edition as plain lines, detected by the new read-only `assess_tools.mjs project-header` helper (`{{HEADER_META_LINES}}`). A value that cannot be detected is omitted, with no "unconfirmed" or "not confirmed" label; package names and the Cloud-metapackage caveat stay in the evidence/gaps section.
  - Overall Upgrade Complexity is a separate card above the table (`{{OVERALL_COMPLEXITY}}`), with a tier-coloured border, the tier badge and bullet highlights.
  - The summary table is now `Assessment Area | Upgrade Complexity | Key Findings` with five area rows. Each area name links to its detail tab ("View details").
  - `complexitySummary` adds customer-readable `highlights` per area and for the overall rating: an items-assessed tally, the top three named drivers, a count of remaining Medium-or-above items and any evidence still needed. `evidenceRefs` stay in the data file for audit and are never printed in the report.
  - Tests cover `projectHeader` and the highlights.
- **Internal skills hidden from slash commands.** `upgrade-assessment`, `upgrade-hop-report` and `upgrade-uca-scan` carry `user-invocable: false`, so they get no slash command. Copilot still loads them from `/upgrade-hop` and the other commands.
- **Assess runs to completion with resumable progress.** `/upgrade-hop` Phase 1 no longer ends a turn with "remaining work" or asks for a rerun while a permitted step is left; "one phase" bounds the phase, not the turn. Assess is complete only when `context/upgrade-assessment.json` is written and validated and the HTML report is saved and read back.
  - Each evidence step (`platformServices`, `phpCompatibility`, `commerceCompatibility`, `thirdParty`, `customModules`, `patches`, `composer`, `coreDelivery`, `projectContext`, then `dataFile`, `rollup`, `validate`, `report`, `readBack`) is checkpointed in `context/upgrade-assessment.partial.json` with a `done|gap|awaiting-approval|blocked` status.
  - New read-only `assess_tools.mjs assess-progress <partial.json> [--target X.Y.Z[-pN]]` returns the next unresolved step, approvals being waited on and gaps (a missing file means start fresh; exit 0 = complete, 3 = more to do or waiting). A rerun resumes at that step and reuses recorded evidence instead of redoing or re-asking.
  - Only an exact-action approval (third-party `resolve|fetch`, `--on-host`, patch tree) pauses a step; independent steps continue. A declined or failed approval is recorded as a gap (`Not assessed` / `UNABLE_TO_VALIDATE`, with the reason and human-run commands). The partial file is evidence, not consent, and is deleted once the report is verified.
  - The data file and report are written under the standing metadata scope with no further approval question (the partial file is added to the `write-scope` metadata allowlist). Tests cover `assess-progress`.
- **Expert Analysis tab in the assessment report.** The report gains a sixth tab, `6. Expert Analysis`, restoring a chapter that was previously produced only by hand. It never changes a finding, tier or decision in chapters 1-5 and is composed only from the validated data file: 6.1 Summary, 6.2 Evidence-quality matrix, 6.3 Per-finding remediation (R1..Rn, with Class filters), 6.4 Sensitive-code gate, 6.5 Risk register and 6.6 Recommended order of work. No effort, hour, day or cost figures. The template, the `upgrade-assessment` and `report-branding` skills and the documentation-engineer agent describe it (Claude and generated Copilot copies).
- **Effort columns removed from reports.** The assessment report (PHP, UCT, third-party, custom-module and patch tables), the roadmap report and the pre-hop report no longer show Effort columns or labels. The internal `effortTier` in state is unchanged.
- **Direct-path policy replaces hop strategies.** The tool always attempts the upgrade straight to the developer's target and recommends but never selects: `assess_tools.mjs recommend-target` validates the target and offers up to three options (nearest compliant, latest patch on your release, latest stable), pre-selecting at most one whose evidence is verified, with the smaller jump winning ties. An unpublished target (for example a plain `2.4.9` when only `2.4.9-p1` exists) gets the nearest published release; a documented path restriction yields one recommended intermediate plus alternatives and asks once; unverified options are never pre-selected. A compliance requirement such as `--require mariadb=10.6` picks the lowest release that verifiably satisfies it, or reports a services-only upgrade when the installed release already complies. `--strategy` and `hopStrategy` (risk-based, single-hop, every-minor) are removed; new state keys `intent`, `requestedTarget`, `resolvedTarget`, `finalTarget`, `complianceConstraints`, `resolutionEvidence`.
- **Ordered task list from the assessment.** `assess_tools.mjs plan-tasks` derives a deterministic, dependency-ordered list (open gaps, services, platform upgrade, Composer changes, third-party and patch decisions, custom-code compatibility, decommission decisions, frontend, testing, go-live) and `validate-tasks` rejects cycles, missing or self dependencies, unsourced tasks, unknown gates, effort/duration fields and any dropped assessment row. Only the platform and custom-code tasks are agent-proposed, each behind its approval gates; `context/upgrade-tasks.json` is written by the workflow, never by the helper.
- **Execute follows the plan.** `assess_tools.mjs next-task` returns the first runnable task (interrupted work first; every dependency done or skipped) with progress and blockers, and `--task=ID` never skips a dependency. `/upgrade-hop-execute` selects its work from `context/upgrade-tasks.json`, maps each task type to its existing step with that step's gates unchanged, and records progress only after those gates pass. The six chunks remain workstream labels. The documented phases now name Phase 0 Detect (the start of the first `/upgrade-hop` run).
- **Compliance rationale.** `recommend-target` adds a `compliance` result for compliance targets: per-constraint installed and resolved state, plus warnings for an overdue deadline or one inside the two-business-day Cloud service-change notice (`today` and `cloud` are passed in; no clock is read). The assessment data file gains an optional, additive `complianceRationale`; schema version 1 is unchanged.
- **README: drive the upgrade in plain language.** The natural-language section is now an end-to-end journey (assess, review, plan, analyze, execute, resume, deploy), with a first-message prompt that pre-answers edition, target, environment and source access, and guidance for replying when the agent stops to ask.
- **Plain-language discovery.** The descriptions of `/upgrade-hop`, `/upgrade-hop-execute` and `/upgrade-help` (and the generated Copilot skills) now list the phrases people use (upgrade assessment, which version, UCT or compatibility scan, continue the upgrade, next task, where are we), so GitHub Copilot can select the right skill from plain language. They stay under the generator's 240-character limit. Behavior and approvals are unchanged.
- **UCT runtime from evidence, not a version number.** New read-only `assess_tools.mjs uct-platform <uctDir> [--php X.Y.Z]` reads the PHP floor from the installed UCT's `composer.json` and `composer.lock` (the highest PHP any locked package needs) and says whether UCT can run in the project container or needs the external runner. The hardcoded "UCT 3.x needs PHP 8.4" is removed from the install skill, runner messages and status hints; UCT 3.0.28 declares `php >=7.4` but its shipped lock needs 8.4. The `--ignore-platform-req=php` install is now a fallback shown in the same approval and used only if Composer's platform check rejects the first command. The result is a lower bound; the live `uct --version` probe still decides availability.
- **Evidence fingerprint.** `assess_tools.mjs fingerprint [--check]` identifies what a scan or assessment was produced for (lockfile-resolved installed version, target, `composer.json`/`composer.lock` hashes, git HEAD, UCT version and flags, target PHP). Analyze reuses a scan only on an exact match; uncommitted tracked changes, an unknown HEAD or a missing lock mean "re-run", never reuse. `next-steps` treats evidence as stale once the lock, `composer.json` or installed version differ from the recorded inputs.
- **Installed version comes from the lockfile.** `assess_tools.mjs installed-version` reads the locked `magento/product-enterprise-edition` / `product-community-edition` entry (patch suffix kept) and never the Cloud metapackage (`2.4.7` vs `2.4.7-p3`); a disagreement with `bin/magento --version`, or both products locked, is `review`, not silently resolved.
- **Gate integrity** (feedback from a real Warden run):
  - `security_gate.py gate` blocks with `review-missing` unless `review_change_plan.py review` completed for that exact plan under the current write policy (a plan-bound receipt; the live human approval remains the real control).
  - `review_change_plan.py` no longer breaks on PHP builds with a compiled-in tokenizer: it adds `extension=tokenizer` only when `token_get_all` is missing, silences startup warnings and validates the helper's JSON, rejecting with a fixed reason code.
  - A missing scanner or `php` now prints the `PATH` that was searched and any copy found in a standard location (`/opt/homebrew/bin`, `/usr/local/bin`, `~/.local/bin`); it is reported only and never executed from there.
  - High findings that already existed, on identical lines, in a file's reviewed before-state no longer block an unrelated edit; they stay visible as `[baseline]` and are counted. New or edited lines, new files and every Critical finding still block, and each old finding excuses one current finding.
  - The pre-execution gates are recorded in order (`gateScope` ... `gateEncryption`) and `assess_tools.mjs gates` derives the overall status; Gate 4 cannot pass before Gates 1-3, and `gateConfigBackup`/`gateDbMedia` need a valid backup reference. The old `encryptionGate` is still read.
  - Backup references must be a URI, `vault:`/`ticket:` id or an absolute path outside the project; in-repo paths and embedded credentials are rejected with the reason. `assess_tools.mjs state-validate` checks the new fixed **Current hop** and **Mutation log** sections of `upgrade-state.md`.
  - `next-steps` no longer says "nothing outstanding" while quarantined UCT records, pending typed approvals, blocked security gates or open pre-execution gates remain, and a UCT report counts only when well formed, for the target and unchanged since normalization.
- **Cloud and environment corrections.** `assess_tools.mjs upgrade-method` picks the Composer method from probed facts: `composer require-commerce` is added by `magento/composer-root-update-plugin`, not by Composer, so it uses `require-commerce` when present, offers to install the plugin first, falls back to a human-run legacy path (higher risk) or recommends 2.4.2 first for installs older than 2.4.1. Execute now resolves the real published Cloud metapackage version first (there may be no plain `2.4.9`), adds a Cloud template-sync step, warns about the root-file copy side effect and the invalidated git baseline, and separates "documented and tested" from "enforced by Composer" for PHP floors. `assess_tools.mjs docker-flavor` recognises Warden from `wardenenv/*` images without `.warden/warden-env.yml`; `varSharedWithHost` records whether `var/` is shared; `composer_probe.py` accepts a plain non-root `-u NAME` (never root, numeric ids or `user:group`); `uct_runner.py --from-container` explains the `sudo`/`no-new-privileges` limit.
- README gains natural-language prompt examples mapped to the phase each starts; the workflow guide and agent descriptions now describe the Assess, Plan and Analyze phases instead of the old planning and analysis modes.
- **Process helpers.** New `build_plan.py` builds the plan, evidence ledger, fixtures and hashes in one step, applying the reviewer's own scope and secret-path denials before reading anything. The execute workflow now states the exact typed approval (`APPROVE <12 hex>`), treats missing `phpcs`/`phpunit` as not passed, and documents that `m2-hotfixes/` is human-run.

- `assess_tools.mjs third-party` explains why a package could not be resolved instead of leaving a bare "Unknown": unresolved rows carry a readable `composerDetail` footnote, the cause in `reason` and a `followUp`; the row stays `REVIEW`, never a pass. In the report's third-party chapter a row rated `UNKNOWN` is shown as "Human review" (Effort and Risk) instead of "Unknown".
- Fix the third-party chapter of the assessment reporting every package as "Not assessed" on Docker projects (feedback from a real Warden run). In `composer_probe.py`:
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

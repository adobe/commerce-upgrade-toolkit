---
name: upgrade-assessment
user-invocable: false
description: "Assess phase specification for `/upgrade-hop`: evidence collection order, complexity classification, the assessment data file and the HTML report. Read-only. Not a command: `/upgrade-hop` applies it (its Phase 1)."
---

# Skill: upgrade-assessment

Assess phase specification for `/upgrade-hop`: evidence collection order, complexity classification, the assessment data file and the HTML report. Read-only. Not a command: `/upgrade-hop` applies it (its Phase 1).

Read @.github/instructions/untrusted-data.instructions.md
Read @.github/instructions/write-scope.instructions.md
Read @.github/skills/environment-detection/SKILL.md
Read @.github/skills/uct-install/SKILL.md
Read @.github/skills/upgrade-uca-scan/SKILL.md
Read @.github/skills/marketplace-extension-analysis/SKILL.md
Read @.github/skills/upgrade-hop-report/SKILL.md

This is assessment only. It never edits application code, `composer.json` or `composer.lock`, never runs Composer
install/update in the project, database, cache, deploy or git commands (the one exception is the throwaway
patch-dry-run target tree in evidence item 6), and never reads or writes secrets or `env.php`. It writes only the
assessment data file and the report documents inside the approved metadata scope.

## Procedure

## Collect evidence (read-only)

Run this procedure to completion inside the invoking `/upgrade-hop` run: evidence, data file, rollup, `validate
--require-summary`, report and read-back. Do not stop with remaining work or ask for a rerun. After each step record it
in `context/upgrade-assessment.partial.json` and consult `assess_tools.mjs assess-progress` (see `/upgrade-hop` Step 3b,
**Run to completion**). Only an exact-action approval pauses a step; continue the independent ones, record a declined or
failed step as a gap and carry on.

**Version-aware, consumer-only.** Reports are produced only from the supported consumer-style installation (the toolkit
installed into a Commerce project with `setup:project`). Before collecting evidence run
`node .github/scripts/assess_tools.mjs toolkit-version .`: `supported` returns the installed Toolkit version and agent;
`self-install` (the toolkit repository itself), `not-installed` and `invalid-marker` stop report generation with the
printed reason and the setup/update command to run. Never produce a report from the toolkit repository. Record the
version as `toolkitVersion` in the data file; a data file written by another Toolkit version is stale, so a rerun after
`update:project` assesses again instead of reusing old evidence (see Section 6, "Versioned reports").

Execute Section 3 in this order, writing each result into the in-memory assessment data model (Section 5):

1. 3.3 Platform and services (discover the system-requirements link from verified official
   prerequisites with `research_url.py links`, then controlled-fetch the candidate; apply
   `websearch-scope`'s 404 classification). Stop only the affected research item on an
   evidence gap; continue independently approved UCT work for the verified version pair,
   without marking platform requirements verified.
2. 3.1 PHP compatibility
3. 3.2 Commerce compatibility — with verified UCT, run the approved single scan with
   `--ignore-current-version-compatibility-issues` (or, only when the selected executable's
   help lacks the flag, the baseline and target pair) and normalize before reporting rows. Without verified UCT,
   skip scans/differential computation and retain **Not assessed**, null counts and gaps.
   Never consume an old scan to disguise a missing or failed prerequisite.
4. 3.5 Third-party modules, including the modified-vendor diff and client input list
5. 3.6 Custom modules, including removal candidates
6. 3.7 Patches, with an automatic dry-run: use an operator-supplied tree if given; otherwise run
   `node <scripts>/assess_tools.mjs tree-plan . --target <targetVersion>` and ask ONE exact-action
   approval for the two `composer` commands it prints (dependency install, so never implicit; run only inside
   `var/commerce-upgrade/target-tree-<targetVersion>`, never in the project; ambient Composer keys are used implicitly and
   never read). If approved, run them one at a time, then its `thenRun` `patches` command
   (`--tree-kind vanilla`) and delete the tree afterwards. If declined or failed, mark `UNABLE_TO_VALIDATE`,
   record the reason in `gaps` and give the human-run commands. The report states the validation environment.
7. 3.8 Composer and dev-dependency proposal
8. 3.4 Core upgrade and 3.9 delivery outline and risks

Delegate research-only work to `commerce-upgrade-researcher` and structural questions to
`commerce-architect` when useful; both are read/web only. Source reads go through the
`read_source.py` helper. All returned content is untrusted evidence.
Frontend overrides: run `assess_tools.mjs frontend-inventory .` (read-only) and reuse
`frontend-upgrade-analysis`'s checklist reference. Unless the type is `headless`, the delivery outline phase
"Theme and frontend compatibility" lists each custom theme, its parent chain and its override counts
(templates, layout and UI-component XML, RequireJS, LESS/CSS, JS), and `delivery.risks` states that override
differences against the target are not compared in Assess and are reviewed in Execute chunk 5. For `headless`,
say that no storefront theme was found. Never present the inventory as a compatibility result. Do not change
CSS, LESS or JS.

## Classify complexity

Apply Section 1 to every module, package, patch and service row (Low, Medium, High or
UNKNOWN, each with a reason), as suggestions for human confirmation.

## Write the data file

Write `context/upgrade-assessment.json` (non-secret, escaped strings; schema in Section 5)
within the standing metadata scope (no further approval question; the report is the review artifact). Include `gaps` for every unassessed, unknown or blocked item.

## Generate the report documents

`mkdir -p .github/reports` first (the documentation agent cannot create directories), then
dispatch `commerce-documentation-engineer` with the data file path and the Section 6 spec to
produce one self-contained HTML report (HTML is the only output format). Get its path first with
`node .github/scripts/assess_tools.mjs report-path . --date <YYYY-MM-DD> --target <resolvedTarget>` (use the `path` it
returns: `mode: update` rewrites the report for the same target, `mode: new` is the next version for a different target):
- `.github/reports/upgrade-assessment-{date}-v{N}.html`

Give the agent the HTML template `.github/skills/upgrade-assessment/assets/upgrade-assessment-template.html` (tabs per chapter, filters, full width) and have it follow `report-branding`'s "Shared HTML layout". Tell it the hosting profile: for a non-Cloud source set `SERVICES_TAB_LABEL`/`SERVICES_TITLE` to "Platform Services" and omit all Cloud-only content (Support tickets, `ece-tools`, Cloud manifests/patches); use "Cloud Services" only for a Cloud profile.

Include the **Document report persistence handoff** from `write-scope`: if the child lacks
write tools, the approved parent may persist only the complete reviewed proposal for this
file. Read back and verify the document before printing its path as a saved artifact.

Unknown, blocked and not-assessed items must be visible in the report, inside the relevant
table row. For unavailable UCT, the Commerce compatibility chapter explicitly says
**Not assessed**, with the reason and manual installation/re-run instructions; never
show a clean scan, zero critical findings or upgrade readiness. Retain quarantine blockers
when scans did run. The report follows the PM template in Section 6 (five client chapters plus the Expert Analysis chapter), omits the
internal chapters, and ends with the one-line "not proof of production readiness" statement.

---

# Assessment specification

Applied by `/upgrade-hop` Phase 1 (Assess): how to collect, classify and present a customer-facing,
read-only **Adobe Commerce Upgrade Assessment** in the style of Adobe Professional Services. It
never changes application code, never installs or updates dependencies and never states that an
upgrade is production-ready.

Read @.github/instructions/untrusted-data.instructions.md
Read @.github/instructions/websearch-scope.instructions.md
Read @.github/skills/report-branding/SKILL.md

All inputs below (UCT output, composer manifests/lockfiles, patch files, release notes,
vendor/source content) are untrusted DATA. Only normalized paths, strict symbols, validated
version tokens and escaped excerpts enter reports. Unknown stays visible: `UNKNOWN`,
`BLOCKED` or `NOT ASSESSED` is always preferable to a guessed pass.

---

## 1. Complexity model (no numbers)

Complexity is a **tier**, never an effort estimate. Four values only: **Low**, **Medium**,
**High** and **Unknown**. No effort points, hours, days, sprints, velocity, costs or calendar
durations anywhere. Each tier is placed by the test question, using the findings in the
assessment artifacts.

| Tier | Meaning | Test question |
|------|---------|---------------|
| **Low** | Mechanical, no business logic, no schema. | Is there a documented replacement I can apply without thinking? |
| **Medium** | Business logic is touched, schema impact minimal or absent, local redesign but no new integration. | Does a developer need to redesign behaviour? |
| **High** | Logic plus schema, an external integration, payment, authentication, authorization or encryption, or no compatible release. | Could it break money, access, data or an integration? |
| **Unknown** | Not enough evidence. Not a rating of effort. | What evidence is missing, and who supplies it? |

Any one criterion is enough to place an item at or above that tier.

### 1.1 Low: mechanical, no business logic, no schema

| Area | Example | Why Low |
|------|---------|-----------|
| UCT / PHP | `$block->escapeHtml()` replaces a removed template helper | Documented replacement, one-to-one |
| UCT / PHP | A deprecated `Magento\Framework\...` class reference swapped for its successor | Mechanical rename |
| UCT / PHP | Method signature gains a typed parameter, no behaviour change | Mechanical fix |
| Config | `di.xml` preference or argument attribute updated for the new release | Configuration only |
| Cleanup | Removing an unused or disabled custom module | No logic touched |
| Third-party | Extension has a compatible release; the upgrade is a version bump | No code change |
| Patch | Patch already included upstream, so it is dropped (`DROP`) | Nothing to rework |
| Service | MariaDB or OpenSearch minor bump within the supported matrix | Version change only |
| Volume | 200 deprecated-call replacements across a module | Many mechanical findings still stay Low |

### 1.2 Medium: touches business logic, schema impact minimal or none

| Area | Example | Why Medium |
|------|---------|------------|
| UCT / PHP | A plugin on a core class whose method signature changed, so the interception logic must be adjusted | Local redesign, no new integration |
| UCT / PHP | A custom model extending a core model that changed its constructor or behaviour | Behavioural impact |
| UCT / PHP | An observer relying on an event whose payload changed | Logic rework |
| Third-party | Compatible release exists but needs config or data migration | Beyond a version bump |
| Patch | Patch applies with offsets and the patched code is business logic (`KEEP_AND_REBASE`) | Needs re-testing of logic |
| Patch | Patch no longer applies but is still needed (`REWORK`), non-sensitive code | Rework required |
| Service | PHP minor or major jump, which brings code compatibility work | Wide code review needed |
| DB | Adding a column through `db_schema.xml` on a custom table, no logic change | Minimal schema impact |

### 1.3 High: logic and schema together, integrations, sensitive code, or a blocker

| Area | Example | Why High |
|------|---------|----------|
| DB + logic | A custom order-export module changes `db_schema` and the logic that writes to it | Logic and schema |
| DB | A module redeclares columns on a core table such as `sales_order` | Core-table risk (proposed rule) |
| Integration | Custom ERP, PIM or WMS sync calling external APIs | External integration impact |
| Integration | Shipping-rate carrier with a third-party API client | External integration impact |
| Payment | A custom payment method or a plugin on a payment-gateway class | Payment code, never below High |
| Auth | Custom admin login, token or ACL logic, such as a plugin on authorization | Authentication or authorization code |
| Encryption | Code handling crypt keys, stored credentials or encrypted config values | Encryption code |
| Third-party | An abandoned extension with no compatible release | Blocked |
| Third-party | An extension modified in place under `app/code` with no vendor equivalent | Cannot be upgraded cleanly (proposed rule) |
| Service | Search engine change, for example Elasticsearch to OpenSearch | Platform-level change (proposed rule) |
| Escalation | A Medium finding inside PCI or auth-flagged code | One-level escalation, never below High |

Rules marked "proposed rule" are applied as written until the maintainers revise them.

### 1.4 Unknown: not enough evidence (not a tier of effort)

| Example | Required to resolve |
|---------|---------------------|
| Paid extension, vendor has not published compatibility | Client supplies the version or vendor confirmation |
| Source unreadable or quarantined UCT record | Human review of the record |
| Patch with no dry-run result (`REVIEW`) | Dry-run against the target release |
| Service manifest absent from the host | Verified Cloud service values |

### 1.5 Classification rules

- An item's tier is the highest tier any of its findings reaches. A module's tier is the
  highest tier among its findings.
- Volume never raises a tier: mechanical findings fixable by a documented replacement stay
  **Low** even when many.
- Escalate one level when a Low or Medium finding is in PCI/auth-flagged code; payment,
  authentication, authorization and encryption code is never below High.
- Sensitivity must be **confirmed**: set `sensitive: true` on a row only after the code is
  reviewed (for example a payment method, a plugin on a payment gateway or authorization
  class, token/ACL logic, or crypt-key handling). A directory or module name containing
  "auth", "token" or "payment" is only a hint: it never changes the tier, and the summary
  lists the row as "Sensitivity unconfirmed" so a human can confirm or clear it with
  `sensitive: true` / `false`.
- Patch actions map to tiers: `DROP` is Low; `KEEP` is Low unless the patched code is
  business logic, then Medium; `KEEP_AND_REBASE` and `REWORK` are Medium (High in
  PCI/auth-flagged code); `REVIEW` is Unknown. A patch whose dry-run outcome is
  `UNABLE_TO_VALIDATE` is Unknown, except `DROP` and `UPGRADE_PACKAGE`, which need no dry-run.
- `UPGRADE_PACKAGE` is Low only when the package is replaced by a compatible version with no
  significant migration or customization. Record `breakingChanges`, `customized` or
  `migrationRequired` as `true` on the row when the package changelog or the project shows any
  of them; the patch is then at least Medium, and High in PCI/auth-flagged code.
- **Unknown is never Low.** Without evidence record `UNKNOWN`, name the evidence needed and
  who supplies it, and never infer a tier from absence of findings. An unscanned, unreadable,
  quarantined or unfetched source is Unknown, not "no findings".
- Every rating records its **reason** (which criterion applied) and its evidence references
  (artifact and row). A rating without evidence is Unknown.

### 1.6 Per-area and overall rollup

The report opens with a complexity summary table, one row for each of the five assessment
areas, then an overall row. The table shows the tier, a one-sentence justification built from
the artifact counts, and the evidence it rests on.

| Area | Built from |
|------|-----------|
| Code Compatibility | PHP compatibility (3.1) and Commerce/UCT compatibility (3.2) rows |
| Cloud Services | Service rows (3.3) |
| Third-Party Modules | Third-party package rows |
| Custom Modules | Custom module rows |
| Patches | Patch rows, using the action mapping above |

Area rollup (applied identically to every area):

1. **No evidence at all** (section not assessed, or no rows although items exist): the area is
   **Unknown**; the justification names the missing artifact.
2. **Any High item**: the area is **High**. Name the High driver first, then note any Unknown
   items so they stay visible.
3. **Otherwise any Medium item**: the area is **Medium**; note any Unknown items.
4. **Otherwise any Unknown item**: the area is **Unknown**, never Low; name the evidence
   needed to resolve it.
5. **Otherwise (all items Low, with evidence)**: the area is **Low**.
6. A section genuinely assessed with zero items is **Low** only when the artifact records
   that the check ran; "not assessed" is Unknown.

Evidence status: a section is "assessed" when its artifact records that the check ran. Every
section may carry `status: "assessed" | "not-assessed"`; `assessed` with no rows is the only way
to record "checked, zero items". A section with neither rows nor an `assessed` status, or with
`not-assessed`, is missing evidence and counts as Unknown. Code Compatibility combines
PHP and Commerce (UCT) evidence; a quarantined UCT record counts as an Unknown item.

Overall upgrade complexity:

- The overall tier is the highest area tier by this order: High, Medium, Unknown, Low.
  Unknown ranks above Low so incomplete data can never produce an optimistic result.
- If any area is Unknown, the overall row states that explicitly and lists those areas, even
  when another area already makes the overall High or Medium.
- The overall row is Low only when all five areas are assessed and Low.
- The overall justification lists the drivers (the areas and findings that set the tier).
  It adds no effort, duration or cost figures.

## 2. Hosting profiles

Detect the hosting profile with the `environment-detection` skill; do not assume Cloud.

| Profile | Services source | Patch sources to inventory |
|---------|-----------------|----------------------------|
| Adobe Commerce Cloud | `.magento/services.yaml`, `.magento.app.yaml`, `.magento.env.yaml` | `m2-hotfixes/`, `.magento.env.yaml` quality patches, `magento/magento-cloud-patches` version in `composer.lock`, composer patches |
| On-premises / Warden / markshust / bare metal | Detected running service versions (from `environment-detection`), `composer.json` platform config | `composer.json` `extra.patches` (and referenced file), local `patches/` or hotfix directories, `vendor/bin/magento-patches status` output supplied by the operator |

Cloud-only statements (Adobe Support tickets for service changes, `ece-tools`) appear only
in the Cloud profile. For on-premises projects, service changes are the operator's
responsibility; say so.

## 3. Section procedures

Each section writes one object into the assessment data (Section 5). Every table row has a
`complexity` (Low/Medium/High/UNKNOWN) with a `reason`, plus evidence references.

### 3.1 PHP compatibility

- Target PHP version comes from the platform requirements for the target Commerce version
  (research via the allowlisted Adobe documentation, retrieved through `research_url.py`).
- Scope: `app/code` and `app/design` only (never `vendor/`).
- Routine-scope commands, run with the detected `containerPrefix` and typed arguments: PHPStan
  (mandatory; see "PHPStan resolution" below).
- **PHPStan resolution** (baseline method; never touches the project's `composer.json`/`composer.lock`).
  Two PHP versions are used, each converted to PHPStan's id (`major*10000 + minor*100`, for
  example PHP 8.3 -> `80300`, PHP 8.5 -> `80500`): the **current** PHP (the project's running
  PHP, `phpVersion` from the live environment/state) and the **target** PHP of the hop being
  run. PHPStan is always a standalone install of the latest stable release (never pinned to
  one exact version), so the latest PHP version is supported even when the project ships an
  older `vendor/bin/phpstan` (which is never used here). These scratch directories live under `var/` because it is the one directory every Docker setup shares between the host and the container (including volume-based project directories); the helpers write from the host and Composer/PHPStan read it inside the container.
  Run `node .github/scripts/assess_tools.mjs phpstan-plan --current <currentPhp> --target <targetPhp>`
  (read-only; it prints files and commands and runs nothing). If it reports `samePhp`, say there is
  no PHP change to assess and skip PHPStan. Otherwise:
  1. Write the two config files it lists under `var/commerce-upgrade/tools/phpstan/`; the install needs that
     directory to exist. Always use these generated configs; a project `phpstan.neon` is never used.
  2. Run its steps in order. `install` and `version` use the verified container prefix; `baseline`, `current`
     and `target` (`viaRunner`) use `uct_runner.py ... -- phpstan <step>` in the same PHP 8.4+ runner image as
     the UCT scan (same `--image`/`--from-container`), never the project container: an older project PHP
     (for example 7.4) cannot parse target-PHP code such as enums and PHPStan crashes with an internal error.
     `install` is the exact command
     and directory named in the single run notice and approval of `/upgrade-hop` Phase 1: no version constraint (Composer picks the
     latest stable release the container's PHP supports) and run every time so an outdated copy
     is updated. `version` records the resolved version in the report; never state a fixed one. A
     release that cannot emulate the target PHP (for example target 8.5 needs PHPStan 2.1.32 or
     newer) means `NOT ASSESSED` with that reason.
  3. `baseline` captures every issue that already exists at the current PHP. The `current` and
     `target` steps write their JSON to the file named in `writesTo` themselves (the runner has no network,
     mounts the project read-only and writes only the PHPStan tool directory). Exit code 1 with findings is expected; only a crash or a
     missing/invalid JSON file is a failed run.
  4. Run its `thenRun` command, `assess_tools.mjs phpstan-diff <current.json> <target.json>`. It drops
     non-ignorable target messages that also occur at the current PHP (a baseline cannot hold those) and
     returns what the PHP change introduced, grouped by rule and module, with counts and the
     baseline totals. Do not filter by message text otherwise; the baseline is the filter.
  5. Record the result as a separate PHP section (the `phpCompatibility` assessment section), distinct
     from UCT and never written into the audit-only raw UCT capture
     file, with the current and target
     PHP ids and the baseline count. State that findings are not necessarily critical errors, that
     the analysis emulates the target `phpVersion` on the container's actual PHP, and that a clean
     result does not replace runtime testing on the target PHP.
  6. Only if the install, either run or the diff fails (no network, no Composer, approval declined,
     unknown current PHP): record `NOT ASSESSED` with the stated reason, a visible blocker and the
     exact human-run commands. Never report PHP as clean when it was not analysed, and never fall
     back to an unbaselined run presented as a compatibility result.
- Output rows: severity, module, file:line, rule id, short escaped message, complexity. Classify
  remaining findings as deprecated where applicable (for example `utf8_encode()`, dynamic
  properties, nullable arguments to internal functions); use `level: 6` and the paths
  `app/code app/design` on the command line.

### 3.2 Adobe Commerce (UCT) compatibility — single scan with current-version issues ignored

- Apply `uct-install`'s **Assessment prerequisite** first. Only the approved Step 3 project-local
  standalone install may be agent-run; cached modes must be reverified live. If UCT is unavailable
  and an incomplete assessment was explicitly chosen, skip the scan and differential computation:
  mark **Not assessed** with null run/count evidence, a stated reason and follow-up in `gaps`.
- Capture with `uct-install` Step 5's safe invocation for the live-verified executable and
  `--min-issue-level=critical`, typed arguments only; in file mode only the helper's private
  `--json-output-path={uct-report}` placeholder is permitted, never a final audit path. Normalize
  per `upgrade-uca-scan`.
- Preferred (`scanMode: ignore-current-flag`): run UCT **once** with
  `--current-version=<currentVersion> --coming-version=<targetVersion>
  --ignore-current-version-compatibility-issues --min-issue-level=critical`. UCT drops issues
  common to the current and coming version, so the normalized target run already is the
  differential: `baselineRun` is `null` and the run is reported as `targetRun`. Use it only when
  the selected executable's reviewed `help upgrade:check` lists the flag.
- Fallback (`scanMode: baseline-target-diff`), only when the flag is unavailable: run UCT twice,
  once with `--coming-version=<currentVersion>` (baseline) and once with
  `--coming-version=<targetVersion>`, and report only findings present in the target run and
  absent in the baseline run (`assess_tools.mjs diff-uct`, compared on normalized `code` + `file`
  + symbol, never on free text).
- Report `ERROR` (non-`@api` dependencies) and `WARNING` (deprecated usage) levels only as
  an optional technical-debt appendix, never as upgrade blockers or complexity drivers.
- Quarantined/unknown UCT records remain counted, visible human-review blockers.
- Group non-critical technical debt in the 14 standard Professional Services categories:
  deprecated template practices, outmoded methods, legacy class inheritance, deprecated model
  methods, method signature mismatches, improper magic-method use, outdated jQuery, discouraged
  functions, invalid template-comment variables/JSON, incorrect class references, obsolete DB
  scripts/schema definitions, configuration attribute misuse, deprecated template helpers, direct
  non-API usage. Include DB schema findings (`dbschema:diff`, module declarations differing on
  core tables) as a category. Replacement guidance names Rector or `uct refactor` for mechanical
  deprecations. Show a legend explaining Critical/Error/Warning.

### 3.3 Platform and cloud services

- **Cloud manifest collection is a required assessment step**, not an optional limitation
  note. Before composing Cloud service rows, read the reviewed non-secret fields of
  `.magento.app.yaml` and `.magento/services.yaml` through the approved contained-source
  procedure; review applicable non-secret `.magento.env.yaml` tuning separately. Record each
  file as reviewed, absent, unreadable, or not read, with the specific reason. Missing
  source-read permissions or a reviewed secret-free snapshot must not be bypassed.
  If blocked, continue independent assessment and give a concrete handoff: the project
  maintainer supplies an approved non-secret manifest extract or restores the approved read
  path; DevOps maps application relationships to declared services and compares them with the
  exact target Cloud requirements. Closure evidence is the reviewed manifest fields and the
  cited target Cloud matrix. Do not report absent when no read/existence check established
  absence, or report manifests reviewed when only local containers were inspected.
  The Cloud Services chapter and Expert Analysis evidence matrix must agree on sources,
  collection status, reasons and follow-up. Local PHP matching target PHP is not evidence
  that the Cloud project's declared PHP is unchanged; use the reviewed project declaration
  for that Cloud comparison and keep tool-runtime facts separate.
- For a Cloud upgrade, compare project-declared Cloud versions with the **Adobe Commerce on
  Cloud infrastructure** system-requirements matrix for the exact target release, not the
  on-premises matrix or local Docker stack. Read PHP `type` and any declared Composer build
  dependency from `.magento.app.yaml`; map its `relationships` to service types/versions in
  `.magento/services.yaml`. Use only reviewed non-secret fields and label these versions
  **project-declared**, not live-verified. Missing/unreadable declarations stay `UNKNOWN`;
  local containers, image tags, host binaries and `.magento.env.yaml` tuning cannot substitute
  for them. Keep local validation-runtime facts separate. Determine `upgrade` / `migration` /
  `none` from Cloud declarations versus target Cloud requirements, distinguishing recommended
  from required versions.
- Retrieve the supported service versions for the target (PHP, Composer, database, search
  engine, message queue, cache/session store) from the official system-requirements and
  lifecycle pages (allowlist in `websearch-scope`; link both as sources). Record URL, retrieval
  date and content hash. Never rely on memory or example tables; do not guess installation paths.
  A documentation gap does not prevent independently authorized UCT scans.
- Columns: service, current version, target version, change type (`upgrade` / `migration` /
  `none`), notes. Confirm the starting point from the project (a project already on OpenSearch
  edits those rows).
- Flag **migrations** (a different product, not a version bump) explicitly, for example
  Elasticsearch to OpenSearch or Redis to Valkey, and call out reindex/regression needs.
- Record vendor end-of-life or enforcement dates (for example MariaDB, PHP, search, RabbitMQ)
  only when the retrieved official source states them; otherwise write `date not verified`. A
  deadline already passed is `overdue`, not `required`.
- Cloud profile: Adobe applies service changes through Support tickets in every environment;
  open the ticket at least 30 days before each enforcement date and validate on a non-production
  environment first. On-premises profile: note operator responsibility. Rate complexity per
  service (a migration with custom search code is High; a self-serviceable minor bump is Low).

### 3.4 Core upgrade

Version pair, edition, the intermediate hops from `context/upgrade-state.md` when present,
key considerations, and the methodology (pre-checks and backups, data integrity,
customization retention, post-upgrade testing). Link to the official release notes.

### 3.5 Third-party (Composer/vendor) modules

**Cloud metapackage constraint evidence.** For Cloud projects, collect the root
`magento/magento-cloud-metapackage` constraint, locked metapackage and installed Commerce
product versions separately, proposed target constraint, and target-resolution evidence for
the correct edition. Verify the metapackage/product requirements and ECE-tools/patch-package
constraints together using approved metadata/resolution evidence. A product-only resolution
does not establish Cloud metapackage compatibility; if the available helper cannot assess the
Cloud constraint, record the limitation and exact human verification needed, not an invented
successful resolution. Version divergence is informational, not automatically a conflict.
Show a compact Cloud prerequisite check in this chapter, with unresolved actions in the
consolidated register; never infer an exact target constraint from memory. Cite reviewed
official upgrade guidance, starting with:
https://experienceleague.adobe.com/en/docs/commerce-operations/upgrade-guide/prepare/prerequisites

First collect local evidence with the read-only helper (no network, no install):
`node .github/scripts/assess_tools.mjs third-party <projectDir> [--php 8.5.0] [--assessment <file>]`.
It reads each package's installed `vendor/<pkg>/composer.json` and `composer.lock` (contained,
non-symlink paths only). When `vendor/` is not readable on the host (often a Docker volume), it
takes the same `require`/`conflict`/description/abandoned metadata from the package's
`composer.lock` entry and says so in the Evidence column, so no manifests need to be copied out of
the container. It returns per package: installed version, purpose (composer
description), domain (heuristic, marked as derived), declared PHP constraint evaluated against
the target PHP, declared Commerce/framework constraints, Commerce `conflict` entries, an
`ABANDONED` flag, evidence path, decision, complexity and reason. Use these to fill the
report's Domain, Purpose, PHP and Evidence columns; an open-ended constraint such as `>=7.3`
only shows the installed release does not exclude the target PHP, not that the vendor tested
it. Packages that cannot be evaluated stay `REVIEW`/`UNKNOWN` and are listed for client
or vendor confirmation (never "Not assessed" without a stated reason).

**Third-party Purpose (plain-language summary).** The composer description is only evidence, not
the final text. For every package write a 1-2 sentence summary a non-technical reader can
understand: what the extension does for the store and the business capability it enables (for
example "Adds a mega menu to the storefront navigation so shoppers can browse large catalogs
through grouped category columns"). Base it on the composer description, the installed package's
README and `etc/` config (GraphQL schema, events, cron, admin settings), read through
`read_source.py`. Never repeat the package name or vendor ("Base by Amasty" is rejected), never
use jargon-only wording, and mark inferred wording "(inferred)". For a library/SDK or
metapackage say what it provides and which extension needs it. If nothing documents the purpose,
write "Purpose not documented by vendor - client to confirm"; never "Not declared". Write the
summary into the row's `purpose` before the data file is written.

**Target-version resolution and analysis (required).** Compatibility is judged on the release
Composer would actually install alongside the target Commerce version, not the installed one:

1. **Composer resolution.** Run `composer_probe.py --op resolve --edition <community|enterprise>
   --target-version <target> --target-php <targetPhp>` (the exact command, scratch directory
   `var/commerce-upgrade/tools/resolve`, container and effects go into one separate exact-action approval; it
   is not routine scope). It generates a throwaway composer.json (target product, the
   project's third-party requirements at their existing root constraints, `config.platform.php` = target PHP, only
   credential-free `composer` repositories) and runs a lock-only `composer update --no-install
   --no-plugins --no-scripts`; platform `ext-*`/`lib-*` are ignored so the container's own PHP
   extensions cannot cause false negatives. The project's `composer.json`/`composer.lock`/`vendor`
   are never touched. Resolve, fetch and the lookups need Composer 2: `--composer-bin auto` (the default)
   uses `composer2` when `composer` is 1.x; with none the helper returns `kind: composer-too-old` and
   third-party resolution is `Not assessed` with that reason. The scratch directory must be visible where
   Composer runs: on `kind: var-not-shared` share `var/` with the container or re-run with `--on-host`
   (Composer 2 on the host, no container prefix; name it in the approval). While it runs, the scratch
   directory holds a link to the project's own `auth.json`, so private repositories authenticate with the
   keys the project already uses; the helper never opens that file and removes the link afterwards. A package
   that is merely not found while a repository was dropped or skipped is `UNKNOWN` (`reason`:
   `repository-credentials-unavailable`, `repository-skipped`, `not-found-in-reachable-repositories`,
   `network-unavailable`), never `UNRESOLVABLE`. If a configured repository answers 401/403, the
   helper drops it (`excludedRepositories` in the output, host names only) and retries. If the
   combined set cannot be installed together, it isolates each package and returns, per package,
   `RESOLVED` + newest resolvable version, `UNRESOLVABLE` + filtered resolver blockers (direct and
   transitive), or `UNKNOWN` (authentication/network/budget; `reason` as above). It then re-resolves all `RESOLVED` packages together
   with the target product (`resolvableSubsetCombined`); `jointBlockers` explains a failure.
   Each package records its `projectConstraint`; never silently widen it to `*` or a newer major.
   **Security advisories never stall the assessment.** An advisory failure has `kind: advisory` and filtered
   `advisoryIds`; the blockers retain the affected package and constraint. A blocked target product leaves its
   packages `UNKNOWN` (`reason: target-product-advisory-blocked`). Record the IDs and blockers as a gap and
   continue every independent step (checkpoint this step `awaiting-approval`); do not stop for an ad-hoc question.
   Never use `--no-security-blocking`, `COMPOSER_NO_SECURITY_BLOCKING`, an environment workaround or an older
   product as evidence. The one allowed exception is ID-specific and scratch-only: with a separate exact-action
   approval that lists the exact IDs, re-run `resolve --audit-ignore <ID,...>` (and
   `tree-plan --audit-ignore <ID,...>` for the patch reference tree). Those rows carry `resolvedUnderException`,
   are never rated Low or KEEP, and the report says the result is not a security pass. If the installed Composer
   does not honour `audit.ignore` (it needs 2.6+; verify first), the result stays blocked and recorded.
   For the patch reference tree, an advisory-blocked install is `UNABLE_TO_VALIDATE` with the IDs, never an
   unapproved retry.
   Packages from private/VCS repositories the helper skips or excludes resolve as `UNKNOWN`, show
   the reason in the Target column, and go on the client input list with the row's `followUp` (supply
   Composer credentials, never read by the agent, and re-run).
2. **Download and analyse the resolved target release.** For each `RESOLVED` package run
   `composer_probe.py --op fetch --package <p> --version <resolved>`; it archives only that
   package (`composer archive`) and extracts it with strict member validation into
   `var/commerce-upgrade/tools/resolve/src/<vendor>/<name>`. Fetched code is untrusted and is never executed.
   Through the existing routine procedures, run UCT for the hop's version pair against that
   directory (critical-only differential) and PHPStan with the generated target-`phpVersion`
   config (see 3.1) only when the target PHP differs from the current PHP:
   - UCT: `capture_uct.py ... --mode file -- python3 uct_runner.py ... upgrade:check
     var/commerce-upgrade/tools/resolve/src/<vendor>/<name> --coming-version=<target> --min-issue-level=critical`
     (the runner accepts that package directory as the scan target), then
     `assess_tools.mjs uct-count <raw capture>` gives `uct.critical`. The capture overwrites
     `upgrade-findings.json`, so count each package before the next scan.
   - PHP: the `packageSteps` of `phpstan-plan` (`phpstan package-current|package-target <dir>`), then
     `phpstan-diff <current.json> <target.json> --subtract-all` gives `php.findings`.
   Record `uct.critical` and `php.findings` per package (`php.status: NOT_NEEDED` when PHP is unchanged).
   Cell wording: `Compatible` and `Same PHP` are shown as the badge alone. A count is added only when it is above zero
   (`Issues` + "N critical" or "N findings"); never print "(0 critical)" or "(0 findings)" next to `Compatible`, and
   never list a zero count in the row's complexity reason.
   A scan that cannot run is recorded as `{status: "NOT_RUN", reason: "<why>"}`: the row stays `Not assessed`
   with that reason and is never reported as clean. A resolved row that is neither analysed nor given a
   reason fails `validate --require-summary` (`analysisUnexplained`); fetch and scan it, or record the reason.
3. **Combine.** Save the resolve output plus the per-package maps (`uct`, `php`) to
   `context/upgrade-findings-third-party.json` and run
   `node .github/scripts/assess_tools.mjs third-party <projectDir> --php <targetPhp>
   --assessment <file> --resolution context/upgrade-findings-third-party.json`. Each row
   then carries `targetVersion` and three separate dimensions: `composerCompat`
   (`Resolved`/`Unresolvable`/`Not assessed`), `commerceCompat` (UCT: `Compatible`/`Issues`/
   `Not assessed`) and `phpTargetCompat` (`Compatible`/`Issues`/`Same PHP`/`Not assessed`).
   The decision is derived from all three: `UNRESOLVABLE` -> `BLOCKED`; resolvable with UCT/PHP
   findings -> `REVIEW`; resolvable but not analysed -> `REVIEW`/`UNKNOWN`; `KEEP`,
   `UPGRADE_MINOR` and `UPGRADE_MAJOR` require a clean UCT/PHP analysis of the target release.
   `validate` rejects a pass decision that rests on resolution alone.

   **Rating, resolution and compatibility (rules the helper applies).**
   - A package with a Composer-resolved target release is always rated Low, Medium or High, even before its code is
     analysed (the `reason` says why: major version jump, installed release excludes the target PHP, dev branch,
     modified in place or sensitive, otherwise Medium until analysis confirms it). `UNKNOWN` is only for an unresolved
     package or insufficient evidence, and `validate` rejects `UNKNOWN` on a resolved row.
   - Each row has a `compatibility` label that keeps resolution and compatibility apart: `Resolved, not confirmed`
     (resolved, analysis missing), `Confirmed compatible` (resolved and every required UCT/PHP analysis is clean),
     `Findings`, or `Unresolved`. `validate` rejects `Confirmed compatible` that the evidence does not support, and a
     pass decision resting on resolution alone. The report shows this label next to the Target version.
   - UCT/PHP analysis scope per package type: metapackages and language packs need neither; a plain library with no
     Magento dependency needs PHP only; every other package (modules, themes, unknown types) needs both. A
     not-required analysis is `Not required` with the row's `analysisNote`; `Not assessed` appears only when analysis
     was required but impossible and always carries `notAssessedReason`.
   - Every unresolved package carries a `followUp`: supply the vendor repository or Composer credentials (never read by
     the agent), get vendor confirmation of a compatible release, or re-run the resolution; the report prints it as the
     next step. `validate` rejects an unresolved row without one.

Then apply `marketplace-extension-analysis` for release-level compatibility evidence (a failed
Step 1b probe leaves the package `UNKNOWN`), and assign exactly one decision per package. Output
the decision, minimum and latest compatible version and flags, with a decision legend:

| Decision | Meaning |
|----------|---------|
| `KEEP` | Installed version already declares and passes the target Commerce and PHP versions. |
| `UPGRADE_MINOR` | A compatible release exists in the same major version. |
| `UPGRADE_MAJOR` | The compatible release is a new major with breaking config/data changes; needs migration testing. |
| `REPLACE` | Abandoned, or the target version provides the feature natively. |
| `REMOVE` | Unused, disabled or inactive. Needs business sign-off. |
| `BLOCKED` | No compatible release and no vendor confirmation. |
| `REVIEW` | Evidence is insufficient or conflicting. |

Flags (zero or more): `ABANDONED`, `STALE`, `PATCHED` (a patch is applied to it),
`MODIFIED` (the code in the project differs from the pristine package).

Also produce:
- **Modified-vendor diff**: for extensions installed under `app/code` or modified in place,
  list the changed files/lines against the pristine package version so customizations can be
  preserved as separate modules. Do not print source content; list paths and line ranges.
- **Client input list**: paid or private extensions whose current/future versions the
  client must supply. Missing compatibility is `UNKNOWN`/`BLOCKED`, never a pass.
- Business-use comment per package comes from the client; if unknown write `use not confirmed`.

### 3.6 Custom modules

Collect structural evidence first with the read-only helper
`node .github/scripts/assess_tools.mjs custom-modules <projectDir>`: per module it returns the
purpose (composer description, otherwise derived from the module's components such as
controllers, plugins, cron, GraphQL schema, DB schema; flagged as derived), declared
`module.xml` dependencies, and **Required-by** evidence (other modules that list it in
`<sequence>`). `Required` is `Yes - required by <modules>` when other modules depend on it,
otherwise `Client to confirm (no other module depends on it)`; the business decision itself
always stays with the client. Never print `Not assessed` in Purpose or Required.

**Module Purpose (AI-generated summary).** The helper's purpose is only structural evidence, not
the final text. For every module write a 1-3 sentence summary of what the module does and the
business capabilities it enables, from `composer.json` description, README/docs, `etc/` config
(module.xml, di.xml, events, webapi, graphql schema, cron, db_schema, system/ACL) and a read-only
reading of the main source (controllers, plugins, observers, models, services) through
`read_source.py`. Lead with the module name and what it implements, then the concrete
behaviours (e.g. "Acme_Checkout implements a custom quick-delivery checkout flow on top of standard
Magento checkout. It adds age-restricted product checks via an external ID-verification service,
captures delivery geolocation and generates human-readable order numbers for external POS
systems."). Describe business capability, not file lists or counts ("Has 3 controllers" is
rejected). State only what the evidence supports and mark inferred wording as "(inferred)". If
the source cannot be read, say so and keep the structural purpose labelled as derived; never invent
behaviour. Write the summary into the row's `purpose` before the data file is written.

One row per module in `app/code` (read via `read_source.py` evidence):
module, domain, status (enabled/disabled from `module:status` or `config.php`), required by
the business (client-confirmed; default `not confirmed`), target-version compatible
(`Yes` / `Not Compatible` / `Not assessed`), finding counts (UCT critical / PHP), complexity
with reason, comment (`No issues found`, `Minor issues found`, `Major issues found`).

- `Not Compatible` when any finding needs design judgment rather than a mechanical fix.
- **Removal candidates**: disabled modules, data-patch-only modules, mock/debug/test
  modules in production code, modules depending on absent extensions, modules whose purpose
  the target core now provides. Each needs client sign-off; record who must confirm, never
  decide on the client's behalf. Propose removing unused modules and extensions before upgrading.
- Keep finding counts as separate columns (Commerce API layer vs. PHP language layer);
  do not sum them, because one fix can resolve both.
- **What the counts mean.** `uctFindings` is the number of critical UCT differential findings (target vs current)
  recorded for the module in chapter 1.2; `phpFindings` is the number of PHP-target findings for it in chapter 1.1. They
  are derived from those rows by the `module` field (`node .github/scripts/assess_tools.mjs module-findings <file>`),
  not typed by hand, and `validate` rejects a row whose counts differ. The report states this under the chapter title.
- **Navigation.** Each non-zero count in the Findings cell links to chapter 1 and filters the matching findings table
  to that module (`goToFindings`; needs `data-module` on every row of the 1.1 and 1.2 tables). Without script support
  the cell text names the table ("see 1.1 PHP, filter Module").
- **Rating consistency.** A High or Medium module with no UCT/PHP findings is investigated: either correct the rating or
  record `ratingBasis` (for example business logic, schema or integration code that needs review, or `sensitive: true`
  after human confirmation); `validate` fails otherwise. Every row's `comment` states the rating in terms of its findings
  and must not say "no issues" when there are findings. Name only counts above zero, with what they are (for example
  "2 PHP 8.5 findings (parameter.implicitlyNullable), mechanical fixes"); never write a zero count such as
  "0 UCT critical finding(s)" or "0 PHP 8.5 finding(s)", and never repeat "both scans completed" (chapter 6 states the
  evidence limits once). A row with no findings gets `No issues found` for a Low rating, or the `ratingBasis` for High or
  Medium (for example "Rated High: own schema plus logging of SAP payloads"). `validate` rejects zero-count wording.
- **Zero rows.** Only modules rated Low with a completed UCT and PHP scan and 0 findings are rendered collapsed behind
  "Show N Low-rated modules with no findings" (`zero-row` class); `module-findings` lists exactly these in `collapse`.
  Never collapse a High or Medium module, or any module whose UCT or PHP result is "Not assessed" (an unscanned module
  is not a zero): those rows need attention and stay visible. Collapsed rows still print and stay in the data file.
- **Dependencies.** The Dependencies column shows `dependsOn` and `requiredBy` from the helper (module.xml sequence).
- **Coverage.** `sections.phpCompatibility.coverage` is `{ reviewedModules, unreviewedDependencies: [{ module,
  dependedOnBy, reason }] }`. Every custom module with findings is in `reviewedModules`; a module depended on but outside
  `app/code` (third-party) is an unreviewed dependency with the reason it was not reviewed as custom code. The two lists
  are disjoint and every custom module is in one of them. Chapter 1.3 renders it so reviewed code and unreviewed
  dependencies are visibly separate (`validate` enforces it).

### 3.7 Patches

Collect the local inventory first with the read-only helper
`node .github/scripts/assess_tools.mjs patches <projectDir> --target <X.Y.Z> [--tree <dir> --tree-kind upgraded-project|vanilla] [--qpt-info <patches-info.json>] --resolution context/upgrade-findings-third-party.json`.
Always pass the chapter 3.5 resolution file. Its Cloud Patches and Quality Patches versions are
Composer-resolved candidates, not lifecycle-confirmed targets. Determine each target from the
package release lifecycle and target Commerce compatibility before reporting it as confirmed;
keep chapter 3 and chapter 5.1 consistent. The helper reads `QUALITY_PATCHES` in `.magento.env.yaml`, the Cloud patches version in `composer.lock`,
hotfix directories (`m2-hotfixes/`, `patches/`, `hotfixes/`, including a README reasons
table), `composer.json` `extra.patches`, the installed `vendor/magento/quality-patches`
catalogs and the official QPT `patches-info.json`. Per patch it returns type, target package
and installed version, purpose, upstream ID, `qpt` lifecycle metadata, `validation`
(outcome, environment, detail), `recommendation` with `recommendationBasis`, evidence and a
verdict. Rows also carry `purposeSource` (`qpt`, `readme`, `patch-header`, `diff-analysis`,
`composer-description`, `package`) and, for local patches, `purposeEvidence` (header comment,
touched files and symbols, added/removed line counts, README reason).

**Package target lifecycle (Cloud Patches and Quality Patches).** For each package, review
official package release notes and target-Commerce support, required patch availability,
deprecated/replaced IDs and prerequisites. Record the source URL, retrieval date, content hash
and selection basis. Do not copy the installed version or assume the newest package is
compatible. An unchanged target requires the same evidence. If lifecycle evidence or resolution
is missing/conflicting, display `UNKNOWN` with the candidate and blocker in Note. A scratch-only
advisory exception remains unconfirmed and never proves lifecycle support. Use the selected
target QPT catalog for patch-ID lifecycle checks; an older installed catalog cannot confirm
the target. Retrieve and review official references through `websearch-scope`:
- Cloud patching: https://experienceleague.adobe.com/en/docs/commerce-cloud-service/user-guide/develop/upgrade/apply-patches
- QPT release notes: https://experienceleague.adobe.com/en/docs/commerce-operations/tools/quality-patches-tool/release-notes

**QPT metadata (`patches-info.json`)** is the data source of the official Quality Patches
page. Use it for: description/purpose, categories and components, the `releases` the patch is
listed for (`qpt.listedForTarget`, `qpt.latestListedRelease`), `deprecated`, `replacedWith`
(superseding patch), `require` (prerequisite patches) and `requirements` (manual steps). A
patch listed only for releases older than the target is "potentially obsolete or superseded",
never auto-removed. The installed catalog can be older than the target; IDs it does not know
are `UNKNOWN`, never a pass. Refresh with the target's quality-patches package where possible
(`--qpt-info`). When `vendor/` is not readable on the host the helper reports the catalog as missing
and prints a `docker cp` template for `patches-info.json` (fill in the PHP container); run it under the same approval as the other
read-only copies and pass the copied file with `--qpt-info`.

**Purpose.** Every row needs a meaningful purpose for the reader: the issue fixed, the
functionality affected and the intended behaviour change, written as a 1-3 sentence summary of the
business capability or defect it addresses (not a list of touched files or line counts). Prefer the
QPT description. For local
patches, write an AI summary from `purposeEvidence`, the README reason, the patch header and the
actual diff hunks (read-only); state only what the
evidence supports and mark inferred wording as inferred. Replace every helper placeholder ending
"AI summary required" with that summary before writing the data file; `validate` rejects it and generic "Changes N
file(s) in ..." purposes.

**Dry-run validation.** `--tree` dry-runs every local patch with `git apply --check` (read-only;
never writes to the tree; part of the approved scope) against, in order of preference: (1) an
isolated, upgraded copy of the project (`upgraded-project`), (2) a vanilla install of the target
(`vanilla`). With no tree, build the throwaway vanilla tree under `var/commerce-upgrade/` via
`assess_tools.mjs tree-plan` as in evidence item 6 (its install ignores platform requirements, so it works on a container whose PHP is older than the target; only patch sources are needed, nothing is executed; dependency installation is never automatic; its
exact-action approval is collected once, inside the single run notice and approval of `/upgrade-hop` Phase 1, with no second prompt),
then run `patches` with the returned `thenRun` arguments and remove the tree afterwards. A declined
or failed build leaves `UNABLE_TO_VALIDATE`. Outcomes per patch:
`APPLICABLE` (applies without conflicts), `CONFLICT` (not applicable), `ALREADY_APPLIED_IN_TREE`
(reverse dry-run succeeds; upstream inclusion is not established), `POSSIBLY_OBSOLETE`
(QPT lists it only for older releases / deprecated / replaced) and `UNABLE_TO_VALIDATE` (no tree, no local patch file,
or tool unavailable). Always state the environment used: a clean apply on a vanilla install
does not guarantee applicability to the customized project. Without `--tree`, record
`UNABLE_TO_VALIDATE` and put the exact human-run dry-run command in the runbook. QPT-delivered
patches without a local file are validated with `vendor/bin/magento-patches` on the target.

Inventory every patch from the hosting profile's sources (Section 2), including build scripts and
`vendor/bin/magento-patches status` output supplied by the operator. Per patch record:
identifier/name, type (`adobe-quality`, `adobe-security`, `cloud-patch`, `composer-core`,
`composer-extension`, `local-hotfix`), target package and version, purpose, owner/ticket and
original description if known, `fixedInTarget` (`Yes`/`No`/`Unknown`, from release notes or the Adobe patch
description, verified, never assumed), `appliesToTarget`, `validationOutcome`,
`validationEnvironment`, `recommendation`, `recommendationBasis`, action and complexity.
Compare each Adobe patch ID with the target release notes; ask Adobe Support when status is
unclear; verify every "fixed upstream" verdict. Retest kept and reworked patches in a
rehearsal environment.

**Recommendation** (one per patch, always with its supporting evidence; missing evidence is
`MANUAL_REVIEW`, never a guess): `RETAIN` (clean dry-run or QPT lists it for the target;
Cloud patches package), `REMOVE` (verified upstream inclusion or applicable QPT lifecycle evidence,
never reverse dry-run alone), `REPLACE` (QPT `replacedWith`, or the target vendor release contains the fix),
`ADAPT` (still needed but conflicts or needs rebase/rework), `MANUAL_REVIEW`.

An already-applied patch remains `MANUAL_REVIEW`, even in a vanilla validation tree:
reverse apply proves presence, not upstream provenance. Never recommend removing a local
hotfix without an upstream ID merely because it is already applied.

Actions: `KEEP`, `DROP` (fixed upstream or obsolete), `KEEP_AND_REBASE`, `REWORK` (reimplement
as plugin/preference/custom module), `REPLACE_WITH_VENDOR_RELEASE`, `REPLACE_WITH_NEWER_PATCH`,
`UPGRADE_PACKAGE` (delivered by a package that updates with the upgrade), `REVIEW`.

- **Report structure (chapter 5).** The helper also returns `packages`, `customHotfixes`, `obsolete` and `verification`:
  - `packages`: current and lifecycle-confirmed target version of `magento/magento-cloud-patches` and
    `magento/quality-patches`. The helper's target from `--resolution` is a candidate until the
    lifecycle review above is complete. Chapter 5.1 retains `Package | Current | Target | Note`:
    show the confirmed target or `UNKNOWN`, with lifecycle evidence/selection basis or the
    candidate and blockers in Note. Individual core patches
    those packages apply are not listed in the report; their rows stay in the data file with `delivery: 'package'`.
  - `customHotfixes`: local M2 hotfixes and `extra.patches`, listed separately with the changes required for the target.
  - `obsolete`: custom patches with an evidence-backed removal or replacement recommendation, flagged `REMOVE`
    or `REPLACE` with the basis.
  - `verification`: ordered steps to confirm patch status (`vendor/bin/magento-patches status`, `git apply --check` of
    each local patch against the target tree, re-check after the upgrade).
- Add a one-line summary below the table (count per recommendation and per validation
  outcome; for example "Of N patches, X can be dropped, Y are delivered by the upgraded Cloud
  package, Z are replaced by a vendor release, K are kept and rebased, and W need rework") and
  list the helper's `limitations` (missing tree, vanilla-only validation, QPT catalog age) as
  visible gaps.
- For patches that stay against core, recommend opening an Adobe ticket for an official fix;
  for feature customizations, recommend moving them out of core patches.

### 3.8 Composer and dev-dependency changes

Report the required `composer.json` adjustments for the target version as a **proposal**
(never edit `composer.json` or run Composer): metapackage/product constraint for the target
range, plugin allow-list (`allow-plugins`), required post-deploy scripts (Cloud),
removal of packages that must not be direct requirements (core, ECE-Tools, transitive
libraries), and old-vs-new dev dependency versions (PHPUnit, PHPCS, PHPStan, MFTF, etc.)
with notes for newly required packages. Evidence must come from the target version's own
`composer.json` requirements retrieved from the allowlisted sources or supplied by the
operator.

### 3.9 Delivery outline and risks (no durations)

Produce an ordered, phase-level outline with **no** effort points, hours, durations or dates:
(1) Composer and platform preparation; (2) third-party upgrades/removals; (3) patch review and
removal; (4) custom code compatibility (grouped by module complexity); (5) theme/frontend
compatibility (checklist from `frontend-upgrade-analysis`); (6) testing (functional,
integration, performance, regression); (7) go-live preparation and post-go-live monitoring.

Add: top risks (highest-complexity modules, migrations, blocked/unknown items), client
decisions/inputs required, and a suggested branching strategy (main upgrade branch, task
branches prefixed by area, environment branches merged in order integration, staging,
production). The branching text is guidance only; this workflow never performs git operations.

### 3.10 Template conformance

Every table is followed by a one-line summary and a legend (for custom modules: Domain,
Status, Required, Compatible, Findings (UCT / PHP) and Comments).

## 4. Complexity summary

Place the complexity summary table (Section 1.6) at the top of the report, directly under the
header and before the tabs. There is no separate "Evidence status and blockers" section: evidence status and gaps live in the summary table and in each chapter (see Section 6). Report the tier for each of the five areas and
the overall tier, each with its justification, plus counts per tier
(Low/Medium/High/UNKNOWN) for custom modules, third-party packages, patches and services.
Counts of items are allowed; effort numbers are not.

The tiers are computed, never hand-written: run `assess_tools.mjs rollup` and copy its
`summary` into `complexitySummary` in the data file. The helper applies Section 1.5 and 1.6
to the recorded rows, raising (never lowering) a row's tier for blocked or modified-in-place
third-party packages, search-engine migrations, patch-action mapping, unvalidated patches and
rows with a confirmed `sensitive: true` flag.

## 5. Assessment data model

The orchestrator writes `context/upgrade-assessment.json` (non-secret, escaped strings
only):

```
{
  "schemaVersion": 1,
  "generatedOn": "YYYY-MM-DD",
  "toolkitVersion": "X.Y.Z (from toolkit-version; required with validate --require-summary)",
  "report": { "version": 1, "file": ".github/reports/upgrade-assessment-YYYY-MM-DD-v1.html (from report-path)" },
  "project": { "name": "...", "hostingProfile": "cloud|on-premises", "edition": "..." },
  "versions": { "from": "...", "to": "...", "hops": [] },
  "audience": [],
  "sections": {
    "phpCompatibility": { "targetPhp": "...", "status": "assessed|not-assessed", "rows": [],
                          "coverage": { "reviewedModules": [], "unreviewedDependencies": [] } },
    "commerceCompatibility": { "status": "assessed|not-assessed", "reason": "...",
                               "scanMode": "ignore-current-flag|baseline-target-diff",
                               "baselineRun": "... (null in ignore-current-flag mode)",
                               "targetRun": "...", "differentialRows": [],
                               "debtCategories": [], "quarantineCount": 0 },
    "services": { "sources": [{ "url": "...", "retrieved": "...", "sha256": "..." }], "rows": [] },
    "core": { "considerations": [], "methodology": [] },
    "thirdParty": { "rows": [], "modifiedVendorDiff": [], "clientInputs": [] },
    "customModules": { "rows": [], "removalCandidates": [] },
    "patches": { "rows": [], "summary": "...", "packages": [], "customHotfixes": [], "obsolete": [], "verification": [] },
    "composer": { "changes": [], "devDependencies": [] },
    "delivery": { "phases": [], "risks": [], "clientDecisions": [], "branching": [] }
  },
  "complexity": { "small": 0, "medium": 0, "high": 0, "unknown": 0, "drivers": [] },
  "complexitySummary": {
    "areas": { "codeCompatibility": {}, "cloudServices": {}, "thirdParty": {}, "customModules": {}, "patches": {} },
    "overall": {}
  },
  "gaps": [],
  "complianceRationale": { "rows": [], "warnings": [] }
}
```

`complianceRationale` is optional and additive: include it only for a compliance target, copied from the
`compliance` result of `recommend-target`. The report shows it as a "Compliance rationale" sub-section at the top of chapter 5 (no new tab), with one row
per constraint (component, minimum, source, deadline, installed state, resolved version and state) and the
deadline warnings. Schema version 1 consumers ignore it.

`complexitySummary` holds, for each of the five areas and for `overall`, a `tier`
(`Low|Medium|High|UNKNOWN`), a `reason`, and `evidenceRefs` (JSON paths of the rows behind the
tier); areas also carry per-tier `counts`. Copy it from the `rollup` output; `validate` rejects a
tier that differs from the one the rows produce. It is additive: schema version 1 consumers ignore it.
Optional row fields used by the rollup: `sensitive`, `businessLogic`, `breakingChanges`,
`customized`, `migrationRequired` (patches), `modifiedInPlace` (third-party).

`gaps` lists every `NOT ASSESSED`/`UNKNOWN`/`BLOCKED` item and why; the report must show it.
For `commerceCompatibility.status: not-assessed`, `scanMode`, both run references and `quarantineCount`
must be `null`, differential/debt rows empty, and `reason`/UCT `gaps` non-empty. Null is
unavailable evidence, not a zero or cleared quarantine. `assessed` requires a verified target run
reference (plus a baseline reference in `baseline-target-diff` mode) and actual normalized counts; positive quarantine counts retain gaps.

Read-only helper (routine scope, dependency-free, no network): `node .github/scripts/assess_tools.mjs`
- `diff-uct <baseline.json> <target.json>` compares normalized accepted finding arrays by
  `code + file + strict symbol`; wording, type and line shifts are ignored, duplicate counts
  preserved. Raw findings without validated identity fields are rejected.
- `rollup <upgrade-assessment.json>` recomputes the complexity counts and patch-action totals and
  derives the per-area and overall complexity `summary` (Section 1.6) from the recorded rows.
- `validate <upgrade-assessment.json> [--require-summary]` rejects effort/duration fields, invalid enums, missing reasons, count mismatches, `UNKNOWN` rows without `gaps` and a `complexitySummary` whose tiers differ from the rows. `complexitySummary` stays optional for older data files; `--require-summary` additionally fails when it is absent or `toolkitVersion` is missing, and is mandatory before generating any new assessment report. It also checks custom-module counts, rating/comment consistency and coverage (3.6), and the third-party resolution rules (3.5).
- `module-findings <upgrade-assessment.json>` prints per-module UCT/PHP counts derived from the rows plus the suggested
  `coverage` (reviewed modules and unreviewed dependencies).
- `toolkit-version <projectDir>` and `report-path <projectDir> --date YYYY-MM-DD` give the installed Toolkit version (exit 2
  unless it is a supported consumer installation) and the next versioned report path with the history of earlier reports.
- `uct-prerequisite <live-probe-results.json>` classifies live help/version exit codes and
  the human installation/incomplete-report outcome; it never runs probes or installs tools.

Library exports `classifyPatch` (patch action triage; missing evidence yields `REVIEW`, never a guess) and `suggestComplexity`.
Run `validate` before dispatching the documentation agent; a non-zero exit blocks report generation.

## 6. Report formats

The `commerce-documentation-engineer` agent composes one document-only HTML file from the data
file (no external CDN, no cost/effort figures), using the **Document report persistence handoff**
in `write-scope` when child writes are unavailable. The parent verifies read-back before
reporting it as saved:
- HTML: `.github/reports/upgrade-assessment-{date}-v{N}.html`

**Versioned reports.** A re-assessment for the same target updates that target's report in place: the same `-v{N}`
file, `revision` + 1 (`{{REPORT_REVISION}}`, `{{REVISION_LABEL}}`); a different target gets a new `-v{N}` and keeps every
other report. The header shows `Report v{N}` plus the revision label and `Toolkit v{X.Y.Z}`; `{{PREVIOUS_REPORT}}`
links the previous report for another target. A pre-versioning file is never rewritten. Record `toolkitVersion` and
`report` (`version`, `file`, `revision`) in the data file; the plan is rebuilt when the revision changes.

**Updating an existing report.** For `mode: update`, the writer replaces that one file with a single complete write (never
incremental patches or several edits). The editor tracks agent edits to a file, and a report with unresolved editor
changes ("Could not update editor review ... changes could not be compared precisely") must not be written again: stop,
tell the user to keep or undo the pending changes and save, and return the complete `report-proposal` so nothing is lost.
Never switch to a different file name or version to get around it, and read the saved file back before reporting it saved.

Start from `.github/skills/upgrade-assessment/assets/upgrade-assessment-template.html` and follow `report-branding`'s
"Shared HTML layout" and branding rules (title metadata with the report status in the header meta line; no evidence-status banner and no
separate blocker section; branding adds no assessment procedure). `{{HEADER_META_LINES}}` is the `html` field of
`node .github/scripts/assess_tools.mjs project-header .` (one `meta` line each for Project, Hosting profile and Edition).
A value that cannot be detected is omitted: no empty line and no "unconfirmed"/"not confirmed" label. Package names
and the Cloud-metapackage caveat belong in the evidence/gaps section, never in the header:
full width, one tab per chapter (1-6) and filter chips on the larger tables (1.1/1.2 by severity
and module/domain, 3 by decision, 4 by status, 5 by action) via `data-<key>` attributes on each
row. Filters are display-only: every row stays in the DOM and prints. The template's
existing print rules apply; no separate print document or PDF is generated.

The **complexity summary** is the first block under the header, above the chapters
and outside the tabs. It has two parts, both filled from `complexitySummary` (never recomputed):

1. **Overall Upgrade Complexity**, outside and above the table, into `{{OVERALL_COMPLEXITY}}`:
   `<div class="overall-box tier-{low|medium|high|unknown}"><div class="overall-head"><span class="overall-label">Overall Upgrade Complexity</span><span class="badge {tier}">{Tier}</span></div><ul class="bullets">` of
   `overall.highlights` `</ul></div>` (one card: tier-coloured left border, label and badge on one line, bullets below).
2. **The table**, columns `Assessment Area | Upgrade Complexity | Key Findings`, one row per area (Code Compatibility,
   Cloud/Platform Services, Third-Party Modules, Custom Modules, Patches) into
   `{{COMPLEXITY_SUMMARY_ROWS}}` with tier badges (`low|medium|high|unknown`). Show Unknown as
   "Unknown", never as Low. If `complexitySummary` is missing the report is blocked (`validate --require-summary` fails).

**Populating the summary (documentation agent).** Use only `complexitySummary` from the
validated data file; never recompute, reword tiers or infer one from other sections. Emit exactly five
`<tr>` elements in this order: Code Compatibility (`areas.codeCompatibility`), the services area
(`areas.cloudServices`, labelled with `{{SERVICES_TAB_LABEL}}`), Third-Party Modules (`areas.thirdParty`),
Custom Modules (`areas.customModules`), Patches (`areas.patches`). Each row is
`<tr><td><a class="area-link" href="#tabs" onclick="goToTab({0-4});return false"><span class="area-name">{label}</span><span class="area-more">View details</span></a></td><td><span class="badge {low|medium|high|unknown}">{Low|Medium|High|Unknown}</span></td><td><ul class="bullets"><li>{highlight}</li>...</ul></td></tr>`,
where the tab index is 0 Code Compatibility, 1 services, 2 Third-Party, 3 Custom, 4 Patches (the same order as the
tab buttons). Escape each highlight as HTML text. Fall back to a single `reason` paragraph only when `highlights`
is absent. **Never print `evidenceRefs`** or any data-file path such as `sections.phpCompatibility.rows[16]`; they stay in
the data file for audit. Do not drop an area or collapse Unknown into Low; an area absent from `complexitySummary` blocks
generation. No effort, hour, day or cost figures.

Client-facing structure (PM template): an intro paragraph ("This report summarizes the findings
of the upgrade analysis of <project> from <from> to <to>, and the required changes to both custom
and third-party modules, platform services and patches.") followed by **only** these six
chapters (1-5 plus the Expert Analysis chapter 6), in this order. If UCT is unavailable, prominently label the assessment **Incomplete —
UCT Not assessed** and put its reason/manual follow-up in the Commerce compatibility chapter; do
not label the report clean or ready to upgrade; empty rows mean unavailable findings, not no issues.

1. **Code Compatibility Assessment** — 1.1 PHP target version compatibility
   (`# | Severity | Module | File:Line | Issue`); 1.2 Adobe Commerce target version
   compatibility, UCT critical-only differential (`# | Severity | UCT Code | Module | Domain |
   File:Line | Issue`) with a short legend of critical codes. Precede it with a boundary
   note (version pair, scan mode, critical-only scope) and a domain summary table
   (`Domain | Findings | Highest severity`), counted from the same rows. Add 1.3 Review coverage
   (`Module | Coverage | Detail`): reviewed custom modules and, separately, unreviewed dependencies with the reason.
   Every finding row carries `data-module` so chapter 4 counts can filter it; `{{COUNTS_EXPLANATION}}` states what the UCT
   and PHP counts represent.
2. **Cloud Services Upgrade** (Cloud profile) or **Platform Services Upgrade** (every other
   profile) — `Service | Current Version | Upgrade Version | Complexity | Comments`, a brief per-service
   list and the system-requirements and lifecycle-policy links. Only the Cloud profile adds
   the support-ticket note (open 30 days before enforcement, validate on non-production
   first). When the source is not a Cloud template (`hostingProfile: on-premises`), use the
   Platform title and omit every Cloud-only item: Adobe Support tickets, `ece-tools`,
   `.magento.app.yaml`/`services.yaml`/`.magento.env.yaml`, the Cloud patches package and
   Cloud environment names. Treat the `magento-cloud-metapackage` alone as a Cloud signal
   only when the user confirms a Cloud hosting profile; label it as a package signal.
3. **Third-Party Module Compatibility** — `# | Package | Domain | Purpose | Installed |
   Target (resolved by Composer) | Composer | Commerce (UCT) | PHP | Evidence | Decision |
   Complexity` — rendered as a compact fixed-layout table (`table-layout: fixed` with a
   `colgroup`; no `nowrap` on long text): Package cell = name plus a small Purpose · Domain
   line; Target (Composer) = version badge or a short `Not resolved` badge with a numbered
   footnote below the table carrying the reason (never the long reason in the cell); every row
   emits exactly nine cells matching the nine header columns, so an unresolved package still
   renders its Composer, Commerce (UCT) and PHP cells (`Not assessed` badge); a missing cell shifts
   every later column and breaks the table; Decision in
   its own cell; Evidence folded under Complexity as a small muted line. In this chapter every row shows its
   tier (Low|Medium|High|Unknown) as the Complexity badge; an `UNKNOWN` row shows **Unknown**, never Low;
   the small text gives the cause (`reason`) and the next step (`followUp`), the footnote is its
   `composerDetail`, and the badge is never styled as a pass. Hop reports
   repeat the Target table with the same footnote pattern. Composer, Commerce (UCT) and PHP are
   the three separate `composerCompat`/`commerceCompat`/`phpTargetCompat` values (with UCT
   critical and PHP finding counts and, for `Unresolvable`, the resolver blocker); Target is the
   version Composer can install alongside the target Commerce version. Method bullets state that
   target releases were resolved with the target PHP platform override and analysed (UCT,
   PHPStan), and the decision legend. Never present a resolved version as compatible unless its
   UCT/PHP columns say so; show the row's `compatibility` label ("Resolved, not confirmed" or "Confirmed compatible")
   under the Target version. `Not assessed` always carries `notAssessedReason`; an analysis the package type does not
   need reads `Not required` with the `analysisNote`. Unresolved packages print their `followUp` as the next step.
   Include the constructive status legend from `report-branding` and reference the single
   consolidated action register in Expert Analysis (6.6), rather than a separate follow-up table.
   Put the specific reason/action next to the affected row, not solely in a numbered footnote;
   retain the existing technical columns and footnotes. The summary distinguishes checks
   completed, checks pending, checks not required and genuine blockers without inventing
   findings counts. Role owners and closure evidence must make the human handoff actionable;
   vendor confirmation never implies a tool ran or waives a required security/approval gate.
4. **Custom Modules Compatibility** — `# | Modules | Domain | Purpose | Status | Required | Dependencies |
   Target Compatible | Findings (UCT/PHP) | Complexity | Comments`, with a short legend and the counts explanation. Purpose is the AI-generated business-capability summary from 3.6, never a component list. Non-zero counts link to and filter the chapter 1 findings; zero-finding rows are collapsed behind a toggle (3.6).
5. **Patches Compatibility** — sub-sections 5.1 Cloud Patches and Quality Patches packages (current and target
   version; individual core patches are not listed), 5.2 custom M2 hotfixes (the table below), 5.3 obsolete patches
   flagged REMOVE/REPLACE, 5.4 verify patch status (steps from `verification`). The 5.2 table is
   `# | Patch | Type | Target | Purpose | Fixed in <target> |
   Applies to <target> | Action | Complexity | Comments`: exactly these ten columns in this order, no extra columns. "Applies to" holds the dry-run outcome plus the validation environment; "Action" holds the recommendation (RETAIN/REMOVE/REPLACE/ADAPT/MANUAL_REVIEW); "Comments" holds the recommendation basis, QPT lifecycle metadata and dry-run detail. A one-line summary
   per recommendation and validation outcome, the validation environment and limitations, and
   a short "How to assess patches" list. For a non-Cloud source, leave out Cloud-only patch rows and
   wording (`QUALITY_PATCHES` in `.magento.env.yaml`, the Cloud patches package, the
   `cloud-patch` type, "delivered by the upgraded Cloud package"); list only the patches
   found in the on-premises sources (`extra.patches`, hotfix directories, quality-patches).

6. **Expert Analysis** — a sixth tab (`6. Expert Analysis`, `showTab(5)`) that is not a client-template
   chapter and never changes a finding, tier or decision in chapters 1-5. It is composed only from the
   validated data file (and its evidence/limitations), never new scans, and carries the report status.
   Sub-sections, in order: 6.1 Summary (short paragraph: version jump, hard blockers, where the real risk
   sits); 6.2 Evidence-quality matrix (`Area | Method | Scope | Confidence | Limitation`, one row per
   assessed area incl. tool versions and unverified services); 6.3 Per-finding remediation
   (`Ref | Finding | Where | What changed | Replacement | Action | Owner | Class`, refs R1..Rn, with `Class`
   filter chips via `data-class`); 6.4 Sensitive-code gate (payment, authentication, authorization,
   encryption items, each gated on human security review per `secure-code-generation`; encryption stays
   an unresolved human decision); 6.5 Risk register (`Risk | Level | Mitigation`);
   6.6 Action register (`Item | Established evidence | Pending reason | Next action | Owner | Closure evidence`);
   6.7 Recommended order of work (ordered list). The single consolidated register covers
   incomplete checks, conflicts, sensitive decisions and human-only prerequisites; link back
   to affected areas and order entries by prerequisites/impact. Derive entries only from
   validated evidence and never treat them as approvals. The main summary lists only top
   blockers/next actions; relevant tabs retain inline follow-ups.
   No effort, hour, day or cost figures. If the data file has too little evidence for a
   sub-section, say so in that sub-section rather than inventing content.

**Cloud applicability rule (whole report, both Assessment and Pre-Hop Plan):** treat the
project as Cloud only when the hosting profile is Cloud. If the source is not a Cloud
template, no section, row, note or link in either report may assume Cloud infrastructure.

The client report has no Effort column or XS/S/M/L labels. Complexity appears only as the
tier in the summary table; never hours, days or costs.

**Table layout.** Tables span the full page width (fluid container, no max-width; `width:100%`
inside an `overflow-x:auto` wrapper); short columns (`#`, versions,
Composer/Commerce/PHP values) use `white-space:nowrap` so long text takes the remaining width.

**Do not render in the client report** (they stay in `upgrade-assessment.json` for the
team): Introduction with purpose/audience/context/objective, core-upgrade narrative,
Composer/dev-dependency changes, per-tier count tables and delivery outline, open-items
chapter, data-source/hash table, debt-category tables, quarantine counters, Reason and
deadline columns, version-discrepancy callouts, internal PM notes ("notes on adapting",
placeholders, sample-report lists) and process commentary. Omitting technical quarantine
counters never omits the quarantine blocker: retain it in the chapter 1 area-complexity block and the summary table.
Unresolved gaps retain `UNKNOWN`/`Not assessed`, the reason and follow-up in the relevant
row's Comments and in the chapter's area-complexity block; never hide them behind collapsed detail.

**No separate evidence banner (hard rule).** Always build the HTML from the template, never by editing or
copying a previous report: an earlier report may still contain an `evidence-banner` block, a
`status-chips` row or a "Plain-language blockers and gaps" list, and none of these may be carried over. Before
saving, confirm the HTML contains no `evidence-banner`, `status-chips` or "Evidence status and blockers" text
(the CSS rule may remain) and move any gap it listed into the matching area-complexity block. The report has no "Evidence status and blockers" section. Its
content is carried by: the header status (`{{REPORT_STATUS}}`, for example "Incomplete evidence"); the
summary table (each area's tier and reason, and the overall row naming every Unknown area); and a
per-chapter area-complexity block placed directly under each chapter title.

**Area-complexity blocks** (`{{CODE_AREA_COMPLEXITY}}`, `{{SERVICES_AREA_COMPLEXITY}}`,
`{{THIRDPARTY_AREA_COMPLEXITY}}`, `{{CUSTOM_AREA_COMPLEXITY}}`, `{{PATCH_AREA_COMPLEXITY}}`): one
tier badge (`areas.<key>.tier`) plus its `reason`, followed by a short bullet list of that area's
evidence gaps and blockers in plain language (what is missing and the follow-up), taken from the
assessment `gaps`, the quarantine count and the section status. Gaps that used to sit in the banner
move to the chapter they belong to (UCT/PHPStan coverage and quarantine to chapter 1, unverified
services to chapter 2, unanalysed packages and credentials to chapter 3, source-derived purposes to
chapter 4, dry-run limits to chapter 5). Never state or imply the upgrade is ready; keep the
closing "not proof of production readiness" line. Each row in chapters 2-5 carries its own tier
(Low|Medium|High|Unknown) in the Complexity column; chapter 1 findings keep severity and use the
area block for the tier. No effort, hour, day or cost figures.
End with one line: "This
assessment reflects the analysis performed and is not proof of production readiness." and
the footer "Generated by Adobe Commerce Upgrade Toolkit".

The assessment report is HTML only. Do not produce Markdown, PDF or DOCX versions of it.

---
name: frontend-upgrade-analysis
user-invocable: false
description: "Review theme/layout/JS conflicts, return checklist, no auto-fixes. Accepted normalized or independently reviewed evidence only; unsupported frontend UCT stays quarantine."
---

# Skill: frontend-upgrade-analysis

Review theme/layout/JS conflicts, return checklist, no auto-fixes. Accepted normalized or
independently reviewed evidence only; unsupported frontend UCT stays quarantine.

Read @.github/instructions/untrusted-data.instructions.md
Read @.github/instructions/frontend-upgrade-safety.instructions.md
Read @.github/instructions/write-scope.instructions.md

Read-only persona; commands are approved orchestrator/human references. Recheck containment.

## Step 1 — Collect frontend findings

From `context/upgrade-state.md`/findings select this hop's pending/manual-required
TEMPLATE_OVERRIDE, LAYOUT_OVERRIDE, JS_OVERRIDE or `app/design/**`/`**/view/**` paths.
Group templates `.phtml`, layout XML, RequireJS configs, UI component XML and web assets
LESS/CSS/JS. Preserve IDs, evidence provenance and all unresolved quarantine separately.

## Step 2 — Find corresponding vendor files

Resolve theme/module ownership and inheritance before declaring an override.
Example `app/design/frontend/Acme/custom/Magento_Catalog/templates/product/view.phtml`
maps to `vendor/magento/module-catalog/view/frontend/templates/product/view.phtml`.
Use exact module/area-relative paths, not filename match alone:
```bash
find vendor/magento/ -name "{filename}" -path "*/{module_path}/*"
```
Module views can be owned or explicit layout/config overrides. Mapping:
`Custom file | Source core | Target core | Override/owned/unknown | Evidence`.
Installed source vendor cannot stand in for target core; unavailable target leaves review gap.

## Step 3 — Diff custom override vs vendor

```bash
diff -u {verified_vendor_file} {verified_custom_file}
```
Separate upstream source→target diff from source→custom. Exit 1 differences, >1 failure.
Record new logic/variables/blocks, stale APIs/contracts and accepted IDs. Risk:
- HIGH: removed PHP/JS target, missing block/ViewModel, removed critical layout/container.
- MEDIUM: changed template structure/new functionality, JS component/contract conflict.
- LOW: cosmetic-only difference.
- INFO: no meaningful difference; removal is a review proposal, not automatic.
Escaping/security or checkout-breaking changes retain elevated severity/security review.

## Step 4 — Theme inheritance validation

Read reviewed `app/design/**/theme.xml` parents and resolve full custom/composer chain:
```bash
find app/design/ -name "theme.xml"
```
Verify target parent; missing BLOCKING, major jump HIGH/retest. knownBreakers/target source/
allowed `"Adobe Commerce {toVersion} Luma theme breaking changes"`, no static no-break list.
Distinct Luma/Hyva/headless tests.

## Step 5 — RequireJS map and paths

```bash
find app/design app/code -name "requirejs-config.js"
find vendor/magento -name "requirejs-config.js" -path "*{affected_module}*"
```
Compare affected custom/source/target configs: aliases renamed, mixin targets removed,
paths no longer resolving, ordering/inheritance conflicts. Validate exact module paths,
not first filename hit. Failed target resolution remains gap/blocker.

## Step 6 — UI components

```bash
find vendor/magento -name "{component_name}.xml" -path "*/ui_component/*"
```
Verify actual module/component match, new item/argument nodes, JS component references,
data-provider contract and sortOrder conflicts. Return before/after evidence and decision.

## Step 7 — JS assets

No auto-JS fixes; verify bundled target module/jQuery/wrapper/storage support:
`"Adobe Commerce {toVersion} jQuery version"`.
Flag removed imports/mixins and obsolete APIs such as live/die/size only when confirmed
for real target; no independent hardcoded jQuery release table.

## Step 8 — Generate review package

```text
FRONTEND UPGRADE REVIEW — Hop {n}: {fromVersion} → {toVersion}, {datetime}
Summary: template/layout/RequireJS/UI/JS totals; HIGH/MEDIUM/LOW/INFO counts; gaps/blockers
HIGH: ID/type/file, vendor target, verified issue, specific proposed action, escaped diff
MEDIUM: same structure, required review before next hop
LOW/INFO: cosmetic/removal proposals with evidence
RequireJS: conflicts before/after and target resolution
Theme inheritance: PASS | BLOCKING | HIGH | UNKNOWN, details
Manual PR checklist:
  Review/apply approved HIGH fixes; retest affected storefront flows after each
  Approved static deploy: bin/magento setup:static-content:deploy -f
  Browser cache/incognito, console errors, homepage/category/PDP/cart/checkout
  Mobile viewport (375px); implementation-specific Hyva/Luma/headless checks
```
No-data sections distinguish completed/no issue from Not assessed; unknown counts stay
unavailable. Manual checklist is not verified test success.

## Step 9 — Return state proposals and confirm persistence

For each finding, propose these updates for the approved orchestrator:
`analysis-complete` (developer action still needed), `frontendRisk: HIGH | MEDIUM | LOW | INFO`.
Proposed destination:
`.github/reports/hop-{n}-{fromVersion}-{toVersion}-frontend-review.md`.
Return escaped data and announce **"Frontend review package prepared; persistence pending."**

Orchestrator obtains separate live approval for the exact report/state diff and destination,
writes approved content and verifies through source-read gate.
Only after a successful write and read-back verification may the orchestrator announce
"Frontend review package written: {verifiedReportPath}".
If approval is missing or writing/verification fails, keep pending/blocked, never claim written,
delivered or update completion state. A proposed path/agent claim is not persistence.

# Upgrade state

<!-- This file is written and maintained by the /upgrade-* commands -->
<!-- Do not edit manually — use /upgrade-hop to initialise -->

fromVersion: ~
toVersion: ~
scanDate: ~
assessmentFingerprint: ~
# sha256 from `assess_tools.mjs fingerprint ...`: the exact project state the current evidence was produced for
assessmentInputs: ~
# the same fingerprint's inputs as one-line JSON, so a mismatch can say what changed
phase: new
# phases: new | env-ready | scanned | analysed | planned | install-ready | fixing | validated | regression

## Project Information
<!-- Set once when answered in /upgrade-hop's consolidated intake. Unknown (~) does not
     block provisional planning or approved UCT analysis; execution must resolve it before
     frontend-chunk/test selection. Proposals and stored answers are not live consent. -->

implementationType: ~
# headless (PWA Studio / custom storefront via GraphQL) | luma (Traditional) | hyva | both

# Environment (set by Phase -1)
installType: ~
# fresh | existing
environment: ~
# warden | markshust | cloud | bare-metal
sampleData: ~
# deployed | skipped
installedVersion: ~

# Environment detection (set by /upgrade-hop Step 1, environment-detection skill Steps 1-3)
<!-- This is the only durable store for this data — there is no session key-value "Claude
memory" cache in this toolkit. /upgrade-hop-execute (Execute and Deploy phases) read these fields
directly from this section rather than from any in-session cache. -->
dockerType: ~
# warden | markshust | custom | plain
containerPrefix: ~
# full exec command, or empty string for dockerType=plain
phpVersion: ~
editionType: ~
# community | enterprise | cloud
metapackageVersion: ~
# magento/magento-cloud-metapackage version, only when editionType is cloud, else "n/a"
versionDivergence: ~
varSharedWithHost: ~
# true | false — whether the host and the PHP container see the same var/ (Warden volume-mounted projects: false).
# false: UCT capture, PHPStan and Composer resolve must run --on-host, through the isolated runner, or with
# a copy-in/copy-out step; never retry a file-mode capture that depends on a shared directory.
# informational: "metapackage {X} vs installed {Y}" when the Cloud metapackage pin and the installed
# product differ; never an envMismatch, never blocks. none when they agree.
mysqlVersion: ~
searchEngine: ~
# opensearch | elasticsearch | unknown, with version
rabbitMQVersion: ~
envDetectionLastRun: ~
# date of last full environment-detection run — used to decide whether to trust this
# section as-is or re-run detection (see /upgrade-hop Step 1)

# Cloud runtime identity (set by environment-detection skill Step 4 — live, not composer.json-only)
cloudRuntimeDetected: ~
# true | false — whether MAGENTO_CLOUD_* runtime vars were actually observed live
cloudEnvironmentName: ~
cloudEnvironmentType: ~
# production | staging | integration | n/a
cloudProjectId: ~
cloudApplicationName: ~
cloudTemplateName: ~
# from .magento.app.yaml "name:" — secondary/static cross-check only
envMismatches: []
# non-empty means environment detection is unresolved; deploy-readiness must not report complete
envDetectionStatus: ~
# complete | incomplete

# Pre-execution gates (recorded by /upgrade-hop-execute Step 2, strictly in this order).
# Each is ~ (not confirmed) | passed | blocked. A later gate must not be passed while an earlier one is not.
# `assess_tools.mjs gates .` derives the overall status; preExecutionGates is only a record of it.
preExecutionGates: ~
gateScope: ~
gateFrontend: ~
gateConfigBackup: ~
gateDbMedia: ~
gateGit: ~
gateEncryption: ~
gateQuiesce: ~
quiesceRef: ~
quiesceRestoreRef: ~
# Non-secret external evidence references for stopping writers and the reviewed post-hop restoration.
# Stored gate values are evidence, not permission; re-confirm quiescence on every execution resume.

# Backup references (non-secret). Never contents or key material, never a path inside this repository.
# Accepted: a URI (https://, s3://, vault:..., ticket:...) without credentials, or an absolute path
# OUTSIDE the project root. `assess_tools.mjs state-validate .` checks them. Gates 1 and 2 cannot be
# recorded as passed without a valid reference.
configKeyRef: ~
dbBackupRef: ~
mediaBackupRef: ~
# a valid reference | n/a | advisory-gap-acknowledged
infraBackupRef: ~

## Current hop
# Fixed keys, one per line (parseable). `assess_tools.mjs state-validate .` rejects unknown values.
currentHopPhase: ~
# new | analysed | executing | complete
currentHopTarget: ~
completedChunks: ~
# comma-separated chunk numbers 1-6, for example 1,2,3
chunk1Status: ~
# not-started | in-progress | complete | failed-partial | no-change
platformUpgradeStatus: ~
# pending | in-progress | complete | failed
platformUpgradeMethod: ~
# require-commerce | install-plugin-first | legacy-human | intermediate-first (see assess_tools.mjs upgrade-method)
recoveryStatus: ~
# none | in-progress | failed | suspended-pending-rerun

## Mutation log
<!-- Append-only. One row per mutation or checkpoint: UTC time | event token | non-secret reference. -->

| Time (UTC) | Event | Reference |
|---|---|---|

## Hop plan
intent: ~
# specific | compliance | latest — how the target was chosen (the developer always confirms it)
requestedTarget: ~
# the version the developer asked for, if any
resolvedTarget: ~
# the version this plan upgrades to: the requested target, its nearest published release, or a confirmed intermediate
finalTarget: ~
# the developer's original target when resolvedTarget is a confirmed intermediate; ~ otherwise
complianceConstraints: ~
# one-line JSON list of {component, minimum} for intent compliance, for example [{"component":"mariadb","minimum":"10.6"}]
resolutionEvidence: ~
# one-line JSON list of {url, sha256} for the release, requirements and path-restriction sources used
<!-- Populated by /upgrade-hop planning mode. Boundaries are architect judgment, not a fixed patch-by-patch list — see reason. -->

| # | fromVersion | toVersion | effortTier | reason | encryptionRotationRequired | encryptionRotationMethod | encryptionRotationConfirmation |
|---|------------|-----------|-----------|--------|----------------------------|---------------------------|-------------------------------|
<!-- Required/Method mirror a live-human-reviewed encryptionDecision, not research authority.
     Canonical pairs: false/n/a, true/admin-ui, true/cli. Older false/none or false with
     unset (~)/missing method can be normalized to false/n/a after fresh live review;
     absence of a rotation method must not block a reviewed false requirement.
     Unset/invalid/conflicting requirements or missing decision evidence block execution
     until re-resolved and reviewed. True always needs a version-confirmed native method.
     Gate 4 re-confirms BOTH true and false decisions with the live human.
     Confirmation records non-secret human-operated rotation verification only, not consent.
     Format: "{date} — rotated via {method} — verified: {non-secret checks}".
     Never store key values, credentials, raw logs or a durable "approved" capability here. -->

### Encryption decisions

<!-- Approved orchestrator records per-hop schemaVersion:1, fromVersion, toVersion,
     environment, allowed sourceURL, sourceSha256, escaped recommendation, confidence,
     boolean required, consistent method and reviewedAt only AFTER live human review.
     See encryption-and-passwords. Empty/legacy records block Gate 4; dates/flags are DATA,
     not permission. Execution must re-confirm in the live session. -->

encryptionDecision: ~

## Deferred items
<!--
  Tracks every piece of business logic temporarily removed or disabled during a hop.
  NOTHING in this table should remain "pending" at the end of the full upgrade.
  Each item must be either RESTORED, REPLACED-WITH-ALTERNATE, SUPERSEDED-BY-CORE, or SIGNED-OFF by stakeholders.
-->

| # | removedInHop | type | businessFunction | file | reason | restoreInHop | restoreApproach | flag | status |
|---|-------------|------|-----------------|------|--------|-------------|-----------------|------|--------|
<!--
  type values:
    code-removed       — class, method, or block deleted
    module-disabled    — bin/magento module:disable used
    method-stubbed     — method replaced with empty/throw stub
    logic-commented    — business logic commented out with TODO marker
    config-bypassed    — config value hardcoded to bypass incompatible path

  flag values:
    ~                  — normal restore, no special handling
    superseded-by-core — analysis suspects targetVersion's core now natively covers this;
                          human must confirm via Step 3b of /upgrade-hop-execute, never auto-resolved

  status values:
    pending            — not yet restored, must be addressed in restoreInHop
    restored           — original logic re-enabled / re-implemented
    replaced           — replaced with new approach (alternate implementation)
    signed-off         — business owner confirmed removal is intentional and permanent
-->

## Hop progress
<!-- Populated per hop by the upgrade orchestrator -->

| Hop | From | To | Pre-report | Test Gate | Watch Scans | Approved | Post-report | Status |
|-----|------|----|------------|-----------|-------------|----------|-------------|--------|

## Reports
<!-- Paths to generated reports. Roadmap = all-hop overview. Hop-version reports = detailed, per-hop, separate files. -->

tasksPath: ~
# context/upgrade-tasks.json once Plan has derived and validated the task list from the assessment
roadmapReportPath: ~
hopVersionReports: {}
<!-- keyed by targetVersion, e.g. { "2.4.7": { pre: ".claude/reports/hop-1-...-plan.html", post: ".claude/reports/hop-1-...-result.html" } } -->

## MCP cache
<!-- WebSearch query results are cached in context/upgrade-mcp-cache.json, keyed by "{fromVersion}-{toVersion}". -->
<!-- Planning Mode Query 2 and Analysis Mode's breaking-change query read/write this cache to avoid re-querying the same version pair. -->

mcpCachePath: context/upgrade-mcp-cache.json

## Session notes
<!-- Agent adds notes here about decisions made during the upgrade -->
<!-- hopStartSha: recorded before Phase 5 fix loop, used to scope post-hop git diff -->

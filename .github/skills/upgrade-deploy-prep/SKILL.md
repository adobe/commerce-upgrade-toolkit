---
name: upgrade-deploy-prep
description: "Review deployment-readiness and prepare the deploy runbook for a completed Adobe Commerce upgrade."
---

Review deployment-readiness and prepare the deploy runbook for a completed Commerce upgrade.

Read @.github/instructions/untrusted-data.instructions.md
Read @.github/instructions/write-scope.instructions.md
Read @.github/instructions/deployment-safety.instructions.md
Read @.github/skills/pci-checklist/SKILL.md

## Session orchestration

Run directly in the current Copilot/Claude session as `orchestrator`.
No custom-agent selection or CLI agent flag is required. `commerce-upgrade-analyst` is
optional, not an entry-point prerequisite.
Retain effective host permissions and all non-production, scope and sensitive-action gates.

Only approved local/dev non-production checks run automatically. Outside-scope actions,
fixes and report writes retain separate approvals. This command prepares a human-run plan;
never runs deployment/production commands or treats checks as deployment permission.

## Step 1: Preconditions

Read reviewed `context/upgrade-state.md`. Every Hop progress Status must be complete and
every Deferred item restored/replaced/signed-off; pending/unverified items block with
specific `/upgrade-hop-execute`/human follow-up. Preserve roadmap/report paths for links.
Require accepted final security scan across all hop plans; missing evidence is not a pass.

## Step 2: Automated Pre-Deploy Checks

Before changed project code, require approved `review_change_plan.py` review/verify,
changed-PHP tokenizer/hash evidence and discover installed `Magento2.Security.` sniffs:
`vendor/bin/phpcs -e --standard=Magento2`. Run the reviewed Magento2 standard including
Security family; unavailable tools/family/unresolved findings block. Restricted fixes need
developer/security signoff BEFORE WRITE.

Within approved routine scope use detected containerPrefix:
```bash
bin/magento setup:upgrade --dry-run
bin/magento module:status
bin/magento setup:di:compile
git status app/etc/config.php composer.lock
```
Use contained source evidence for ObjectManager/hardcoded-password checks in `app/code`,
reporting paths/remediation only, never matched credential lines/values. Do not replace
the source containment gate with unrestricted grep.

Classify results: BLOCKING for command failure, dirty config/lock, ObjectManager singleton
or hardcoded credential; ADVISORY for already signed-off disabled modules. Retain all
blocking results, not only environment/patch checks.

Apply `environment-detection` Step 4 (current-session verified evidence may be reused):
cloudRuntimeDetected/name/type, envDetectionStatus and envMismatches must identify the
actual environment, not just Cloud packaging. Unknown/incomplete/mismatch is BLOCKING.
A recorded `versionDivergence` (Cloud metapackage pin vs installed product) is not an identity
mismatch: list it as an ADVISORY item, "reconcile the pin in `composer.lock` before deploying", and
include it in the runbook.
Apply `ece-tools-config` **Patch Verification** against current installed tree.
Missing/partially-applied-or-conflicted patches are BLOCKING; successful build/Composer
exit alone is not proof. Stop before Step 3 while any blocker remains.

## Step 2b: Deploy-Readiness Verdict

Deployment-ready requires all preconditions/security/checks passing, complete verified
environment identity with no unknowns/mismatches, and every applicable patch applied.
Otherwise say NOT deployment-ready with exact reasons and stop. A passing verdict covers
checked evidence only, never permission or proof of production readiness.

## Step 3: Build Human Runbook

Apply deployment-safety/pci-checklist. Numbered instructions, not an executable script:
1. Stakeholder-approved maintenance window and verified rollback references.
2. Human maintenance enable.
3. Environment-specific staging deploy.
4. Staging smoke/API checklist; all pass before promotion.
5. Human production deploy with environment-specific command.
6. Human post-deploy sequence: composer install --no-dev, setup:upgrade, DI compile,
   static-content deploy, reindex, cache flush.
7. Human maintenance disable after verification.
8. Production smoke/API checklist.
9. Monitor exception logs/APM for 30 minutes.

Reuse final-hop `context/upgrade-smoketest-{finalToVersion}.md` and/or
`context/upgrade-apitest-{finalToVersion}.md` according to implementationType; missing
test evidence blocks, never fabricate a shallow checklist.
Rollback: last known-good pre-upgrade tag/branch plus compatible DB, config/key,
media and infrastructure references; human restores in maintenance mode and verifies before
disable. Code rollback alone does not reverse DB/service migrations.

## Step 4: Write Report

Dispatch `commerce-documentation-engineer` with runbook/check results and `upgrade-hop-report`
conventions: `.github/reports/upgrade-deploy-plan-{date}.html`, inline CSS/JS, no CDN,
checkbox checklist, print-friendly branding and visible evidence/gaps.
Use **Document report persistence handoff** from `write-scope`; approved parent persists
only reviewed proposal if child cannot write. Report paths/remediation, never secret
values or matched credential source lines.

Verify read-back before saved claims/links; update existing roadmap Deploy Prep link only
under approved metadata/report scope. Print verified plan path and "review and execute
manually; this command performs no deployment".

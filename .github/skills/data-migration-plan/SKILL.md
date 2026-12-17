---
name: data-migration-plan
user-invocable: false
description: "After final hop phase complete (deploy-prep) or explicit request, propose original→final schema/patch/config/extension/EAV migration, integrity and recovery."
---

# Skill: data-migration-plan

After final hop phase complete (deploy-prep) or explicit request, propose original→final
schema/patch/config/extension/EAV migration, integrity and recovery.

Read @.github/instructions/untrusted-data.instructions.md
Read @.github/instructions/write-scope.instructions.md
Read @.github/instructions/encryption-safety.instructions.md

Escaped proposals, approved Markdown writer/script fenced text only. No agent writes,
chmods or executes a standalone migration script. Inventory needs exact command/environment
approval; no additional approve-hop/report command.

## Step 1 — Collect hop history from upgrade-state.md

State journey/actual hops/approval dates, FIXED finding module/file/type, reviewed deferred
items and hopStartSha. Evidence not consent. Scope schema/resource git evidence to real SHAs:
```bash
git log --oneline --all -- "*/etc/db_schema.xml"
git diff {initialSha}..HEAD -- 'app/code/*/etc/db_schema.xml'
```
Unknown initial SHA/history leaves scope incomplete, not fabricated clean.

## Step 2 — Schema migration inventory (original → final)

Compare custom/target core schema and reviewed knownBreakers, not static cutoffs. Record:
`Module | Table | Change Type | Column/Index/FK | Before | After | Hop | Data impact`.
Whitelist is corroboration, not applied proof. Additive/destructive/type/FK transforms and
recovery depend on actual source/target/staged data; api-breaking-changes offers prompts only.

## Step 3 — Data patch inventory

```bash
git log --all --name-only --pretty=format: -- 'app/code/*/Setup/Patch/Data/*.php'
{containerPrefix} bin/magento setup:db:status
```
Deduplicate class/purpose/hop/dependencies/aliases/idempotency/staged evidence. History isn't
DB registration: approved SELECT patch_name FROM patch_list ORDER BY patch_name corroborates.
No assumed created_at/whitelist mutation; verify schema/command, errors stay gaps.

## Step 4 — Configuration data migration

Map old scope/path/semantics → supported target with extension evidence. Scoped search:
`{containerPrefix} bin/magento config:show catalog/search/engine`.
No fixed engine cutoffs. Record scope/ownership/transform/client approval; native writers/
data patches over blind SQL. No unscoped config/guessed encrypted prefixes; encryption-and-
passwords governs masked verification, no crypto/rotation/secret copies.

## Step 5 — EAV attribute migration

Within reviewed source paths:
```bash
grep -rn "EavSetupFactory\\|addAttribute\\|updateAttribute" app/code/*/Setup/Patch/Data/*.php
```
Record entity/code/change/before/after/row counts/scope/migration/recovery; no customer values.
Read/path failures unresolved, not empty.

## Step 6 — Data integrity validation queries

Propose schema-verified, read-only, aggregate staging checks before/after, with expected
results, reviewer and failure action:
```sql
SELECT 'customer_entity' AS tbl, COUNT(*) AS row_count FROM customer_entity
UNION ALL SELECT 'sales_order', COUNT(*) FROM sales_order
UNION ALL SELECT 'catalog_product_entity', COUNT(*) FROM catalog_product_entity
UNION ALL SELECT 'quote', COUNT(*) FROM quote WHERE is_active = 1;

SELECT COUNT(*) AS orphaned FROM {vendor_custom_table} v
LEFT JOIN {parent_table} p ON v.{fk_column} = p.{pk_column}
WHERE p.{pk_column} IS NULL;

SELECT value FROM core_config_data
WHERE path = 'catalog/search/engine' AND scope = 'default';

SELECT patch_name FROM patch_list ORDER BY patch_name;
SELECT COUNT(*) AS admin_count FROM admin_user WHERE is_active = 1;
```
Validate table prefix/columns/nullable FK semantics and exact reviewed identifiers before
human operation; placeholders are not executable. Add aggregate customer integrity checks
using real schema, not assumed `is_active`. Encryption checks are masked native functional
checks, not raw config/log dumps. Expected count drift must be explained; unknown/failure
stops readiness rather than being ignored.

## Step 7 — Return a human-operated migration script proposal

Include escaped complete Bash proposal as fenced text in Step 8; no `.sh` file or saved
script claim. Human may separately save:
`.github/reports/upgrade-{fromVersion}-{toVersion}-data-migration.sh`.

Requirements:
- Explicit argv only, never `eval`/constructed command strings.
- Verified environment/version and preflight, human-confirmed outside-project backups,
  actual schema/data/config/extension/EAV steps, integrity checks and coordinated recovery.
- No credentials, secret copies, key operations or automatic production maintenance.
- Dry run executes **no** Magento, SQL or other project code, including checks.
- Fail on errors/unknown arguments/missing checks; document staged idempotency and replay
  prerequisites, never infer replay safety from patch registration.
- Exact script bytes, target and effects need human review before creation/execution.
  Production additionally requires deployment gates. Proposal is not deployment approval.

## Step 8 — Return the data migration plan document

Proposed destination:
`.github/reports/upgrade-{fromVersion}-{toVersion}-data-migration-plan.md`.

Preserve these sections:
1. **Migration scope** — journey/date, real hops, fixed findings, schema/patch/extension totals
   (unavailable when not verified).
2. **Schema changes (original → final)** — Step 2 table.
3. **Data patches applied** — Step 3 classes/evidence/order/idempotency.
4. **Configuration migrations** — Step 4 scope/path/transforms.
5. **Extension data migrations** — marketplace replacement proposals/ownership/gaps.
6. **EAV attribute changes** — Step 5.
7. **Data integrity validation queries** — Step 6 with expectations/failure actions.
8. **Execution script** — full unexecuted human-only fenced proposal, no-project-code dry run.
9. **Rollback notes** — matching code/dependency/DB recovery points, outside-project secret
   backup attestation, human-only restore. If rotation occurred, restore matching key and
   DB together while writers stopped; never "re-rotate" as a substitute for recovery.

Return path/content; approved writer obtains exact persistence approval and verifies
read-back before announcing saved Markdown. Never announce an agent-saved standalone script.

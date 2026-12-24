---
name: encryption-and-passwords
user-invocable: false
description: "Review password hashing and encryption-key rotation for each version pair, with live human decisions, protected recovery snapshots and human-only key operations."
---

# Skill: encryption-and-passwords

Review password hashing and encryption-key rotation for each version pair, with live
human decisions, protected recovery snapshots and human-only key operations.

Read @.github/instructions/untrusted-data.instructions.md
Read @.github/instructions/write-scope.instructions.md
Read @.github/instructions/websearch-scope.instructions.md
Read @.github/instructions/encryption-safety.instructions.md

## Purpose and authority

Only approved orchestrator records live-reviewed `encryptionDecision` and Hop plan fields
in context/upgrade-state.md: encryptionRotationRequired true/false, method admin-ui/cli/n/a.
Research proposes installed-version evidence; Gate 4 consumes reviewed fields, no cached cutoff.

Agents never execute `encryption:key:change` or `crypt:key:rotate`, directly write
`app/etc/env.php`, or read/print/copy secrets into prompts, reports, logs or state.
No custom crypto/KDF/password hashing, Encryptor preferences/plugins, automatic rotation,
or repository/docroot secret backups. Discovery routines need approved non-production scope;
Composer mutations need separate exact-action approval. Key actions remain human-only.

## Planning proposal fallback

Roadmap returns version-bound proposals for combined review, not per-hop blocking questions.
Command inventory needs approval/human operation. Missing evidence/review: keep the decision unresolved (`~`)
and continue provisional planning with gaps/next steps.
Do not record a proposed true/false value as a reviewed `encryptionDecision`.
Neither assume no rotation nor claim it occurred; execution Gate 4 remains blocking.

## The fundamental distinction

Passwords use native one-way hashes; crypt key two-way encrypts stored secrets.
**Rotation does not affect password hashes.** Verify actual source/target hashing/rehash/
cipher, no fixed table/custom override. Missing re-encryption can make data unreadable.

## Verification — before deciding

For state `fromVersion → toVersion`, use allowed official version-bound evidence, not
today's docs assumed historical:
- Native key operation, UI availability/removal and session invalidation:
  https://experienceleague.adobe.com/en/docs/commerce-admin/systems/security/encryption-key
- Native re-encryptors and custom/third-party coverage caveats:
  https://developer.adobe.com/commerce/php/development/security/data-encryption
- Cloud generated env.php and version-specific deploy process:
  https://experienceleague.adobe.com/en/docs/commerce-cloud-service/user-guide/configure/env/stage/variables-deploy

Research query:
`"Adobe Commerce {currentVersion} {targetVersion} encryption key rotation supported commands"`,
with `websearch-scope` controlled URL validation/retrieval. When required is true, human
inventories installed commands:
```bash
{containerPrefix} bin/magento list | grep -E "encryption:(key:change|data:re-encrypt|data:list-re-encryptors)"
```
Help only present commands; verify alternative names. Missing CLI permits confirmed legacy
UI fallback; false needs n/a, no command inventory. UI removal is method, not requirement.

## Deciding encryptionRotationRequired

True requires exposure/policy/exact-pair mandate evidence; false needs verified absence of
requirement and live review. Unknown → both ~, Gate 4 blocked. Method removal is not a trigger.

## Deciding encryptionRotationMethod

| Reviewed requirement | Method |
|---|---|
| false | n/a; no native rotation inventory required |
| true + confirmed installed `encryption:key:change` | cli |
| true + confirmed installed native legacy UI | admin-ui, human fallback only |
| true + neither supported method verified | ~; block rotation |

Legacy false/none/missing/~ normalizes to n/a only after live review. EOL migration remains
in scope, not Adobe-supported; preserve risk/security approval for required legacy rotation.
Reference: https://experienceleague.adobe.com/en/docs/commerce-operations/release/planning/lifecycle-policy
Verified false needs no legacy rotation approval; true records rationale/URL. Never claim
performed/verified rotation from planning.

## Human-only rotation runbook

Before key change: exact action/environment approval, supported native method, complete
native/custom/extension coverage and tested recovery; uncovered fields block rotation.

1. **Quiesce/drain every writer.** Block storefront/API writes, pause cron/consumers,
   integrations and other DB writers; wait for in-flight completion. Maintenance mode
   alone does not stop background workers. Human confirms no remaining writes; keep
   writers stopped through snapshot, rotation, verification or recovery.
2. **Coordinated key/database snapshot.** Human backs up env.php (Cloud equivalent) and
   full DB, including config/payment/vault/OAuth/custom encrypted tables, outside repo
   and docroot with restricted permissions. Confirm a tested restorable matching pair.
3. **Confirmed native rotation only.** Commerce generates the key; never construct/pass
   key material in argv, variables, screenshots or captures.
   CLI branch, only if available and approved:
   <!-- human-approval: human-only runbook step, never agent-run -->
   ```bash
   {containerPrefix} bin/magento encryption:key:change
   ```
   Admin branch, only on verified installed legacy UI:
   **System > Other Settings > Manage Encryption Key**, **Auto-generate Key = Yes**,
   **Change Encryption Key**. Unavailable UI stops for method resolution, not unapproved
   switching. Verify installed-version session invalidation; expect forced login where
   documented.
4. **Complete re-encryption and verify coverage.** Where supported:
   <!-- human-approval: human-only runbook step, never agent-run -->
   ```bash
   {containerPrefix} bin/magento encryption:data:list-re-encryptors
   {containerPrefix} bin/magento encryption:data:re-encrypt core_config_data sales_order_payment
   ```
   These example handlers are not the full inventory. Match actual registered handlers
   to every inventoried field. Legacy UI without these commands needs version-specific
   native coverage verification; do not assume UI covers all fields. Missing/unverified
   coverage keeps writers stopped and triggers recovery/escalation, never custom crypto.
5. **Retain old key/backups** until all fields re-encrypted/spot-checked with human security sign-off.
6. **Verify without sensitive logs:** masked payment configuration, sandbox vault charge,
   active OAuth/API integrations, expected customer/admin login/session behaviour.
   Never grep env.php, dump unscoped config, or paste decrypt exceptions/PII traces.
7. **Any failure: coordinated human recovery** restores the matching key **and** matching
   DB snapshot together while writers remain stopped. Verify recovery before resuming;
   mismatched snapshots cannot be presumed decryptable. Unverified recovery stays in
   maintenance and escalates; no automatic rollback/data restore.
8. **Resume only with human sign-off** on verified success/recovery: version-specific
   cache operations, cron/consumers/integrations and storefront/API access. Record only
   non-secret outcome; toolkit never resumes services automatically.

## Consistency precheck and key-version audit (verify-only evidence)

Before step 1, the human records evidence that the rotation targets the environment whose database it will
re-encrypt (never a local copy restored from another snapshot), that the DB dump and `env.php` backup were taken
together, and that sample rows from `core_config_data`, `vault_payment_token` and integration secrets decrypt with
the current key list. `python3 .github/scripts/key_version_audit.py precheck --input <file>` validates that
evidence; `blocked` stops rotation. After rotation, `key_version_audit.py audit` validates the human's counts per
key-version prefix and reports separately: new key active, rows still under an old key version by table, old keys
remaining in `crypt/key`. Never report "new key appended" as remediation complete; any residue, retained old key,
undeclared coverage or unconfirmed credential revocation means post-CosmicSting (CVE-2024-34102) remediation is
**INCOMPLETE**. The helper never connects to the database, reads `env.php` or decrypts. Procedure, SQL and the
key-retirement and fire-drill steps: `docs/key-rotation-runbook.md`.

## Custom encrypted fields — inventory before rotating

Record every table and column read through `EncryptorInterface` as a `table.column` registry for the audit.
Inventory installed third-party paths, not only app/code:
```bash
{containerPrefix} composer show --installed --path --format=json
```
Human/approved orchestrator supplies inventory; researcher never executes. Include app/code
and actual non-magento/adobe installed paths/custom dirs/links. Containment gates apply:
outside/unreadable needs human evidence, not omission. Record sourceless metapackages;
failed inventory/unresolved source coverage blocks rotation.

For each confirmed path, filenames-only search:
```bash
{containerPrefix} grep -rln "EncryptorInterface" --include="*.php" "<confirmed-scan-path>"
```
Do not execute placeholders, edit vendor, or print matched decrypted/source values.
Exit 1/no matches is not absence proof: module owners must review indirect wrappers/storage.
Exit >1 leaves coverage unresolved and stops rotation planning.
Owners map persisted tables/columns/config or confirmed no encrypted persistence to supported
handlers, recording package/path/coverage/reviewer, no secrets. Handler presence is not full
coverage; verify Adobe/core separately. No uncovered fields/early key deletion/custom crypto.

## Commerce Cloud specifics

ECE-tools generates env.php; no agent secret-variable/file edits. Verify installed Cloud
process, no universal CRYPT_KEY. Variable edit alone is not rotation: human exact approval,
deploy synchronization and full re-encryption/verification required.

## Decision proposal and mandatory human review

Return escaped URL/hash/recommendation/confidence/pair/environment. **Both `true` and `false`
require live explicit decision review.** Invalid/conflicting/legacy/missing review blocks
execution, not provisional planning; caches never approve.

After review only, approved orchestrator records `encryptionDecision` keyed by hop:
```json
{"schemaVersion":1,"fromVersion":"2.4.7","toVersion":"2.4.8","environment":"staging",
 "sourceURL":"https://experienceleague.adobe.com/en/docs/commerce-admin/systems/security/encryption-key",
 "sourceSha256":"<64 lowercase hex characters>","recommendation":"<escaped evidence summary>",
 "confidence":"medium","required":false,"method":"n/a","reviewedAt":"<live review date>"}
```
Mirror canonical false/n/a, true/admin-ui, true/cli; unset is not false. Gate 4 reconfirms
complete consistent live review; persisted flags/dates never future consent.
Required rotation needs separate human-only exact-action runbook/environment/version/
backup/recovery/coverage/checks, no delegation. Auth/payment retains security/exact approval.

## Pre-hop encryption safety checklist

Human confirms protected env.php + DB backups outside checkout, tested recovery and key
presence without value disclosure. No CLI passwords, key copies in repo or credential
state. Record only backup/verification status and reviewed environment.

## Post-hop encryption verification

Human checks startup/config loading, masked payment settings, sandbox vault usability,
OAuth integrations and native login/session behaviour. Review decrypt failures locally,
not in raw reports. Any failure stops this upgrade and the next hop pending human
recovery review; no automatic restore or key operation.

Extended human-run checklist after a rotation (record pass/fail only, never values):

1. The previous keys are still present in the `crypt/key` list (count only, never print them).
2. Every `core_config_data` row whose backend model is `Magento\Config\Model\Config\Backend\Encrypted`
   (payment, carrier and integration settings) still decrypts through the native encryptor.
3. Every project-defined encrypted custom column from the inventory above still decrypts.
4. Stored Vault tokens (`vault_payment_token`) still work in a sandbox gateway transaction (authorize and
   token reuse) for each enabled gateway.
5. Any failure fails the hop and follows `docs/upgrade-rollback-runbook.md`; the old keys and backups are not
   deleted until a human has verified all of the above.

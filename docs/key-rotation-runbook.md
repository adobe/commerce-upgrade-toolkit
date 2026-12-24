# Encryption key rotation and CosmicSting key-retirement runbook

This runbook is for the **human operator**. The toolkit never rotates keys: agents are blocked from running
`bin/magento encryption:key:change`, `encryption:data:re-encrypt` and `crypt:key:rotate` (deny rules in
`.claude/settings.json`, the `guard-tool-use` hook, and the `ENC_AGENT_KEY_ROTATION` CI check), and never write
`crypt/key` in `app/etc/env.php`. Gate 4 of `/upgrade-hop-execute` is **verify-only**: it consumes the evidence
described here and never performs rotation.

Why this matters (Commerce-specific failure modes):

- **Lock-out.** Rotating against a database that does not match the `env.php` backup, or leaving third-party
  encrypted columns un-re-encrypted (core `encryption:key:change` does not cover them), makes vault tokens and
  payment-provider credentials undecryptable.
- **False sense of remediation.** Appending a new key does not re-encrypt data that was protected by a key exposed
  through CosmicSting (CVE-2024-34102), and the old key stays valid while it remains in `crypt/key`.

Official references (public):
- https://experienceleague.adobe.com/en/docs/commerce-admin/systems/security/encryption-key
- https://developer.adobe.com/commerce/php/development/security/data-encryption

The evidence helper `key_version_audit.py` never connects to a database, never reads `env.php` or key material and
never decrypts. A human runs read-only counts, supplies the numbers as JSON, and the helper validates them and
writes evidence under `.commerce-upgrade/review/`. Passing a check is never permission to rotate.

## 1. Before rotation: consistency precheck (blocking)

1. Rotate on the **same environment whose database will be re-encrypted**. On Commerce Cloud that is the
   Platform.sh/Upsun environment (the key comes from `env.php` or the `CRYPT_KEY` variable). Never rotate a local
   Warden or Cloud Docker copy that was restored from a different snapshot.
2. Quiesce all writers (see the human-only runbook in the `encryption-and-passwords` skill).
3. Take a **fresh database dump and an `env.php` backup together**, store both outside the repository and docroot,
   and record non-secret references only (vault/ticket id or an absolute path outside the project).
4. Confirm that the current key list decrypts a **sample** of rows from `core_config_data` (Encrypted backend
   fields), `vault_payment_token` and integration/OAuth secrets, using the native decrypt path and masked output.
   If any sample fails, **stop**.
5. Record the evidence and validate it:

   ```bash
   python3 .claude/scripts/key_version_audit.py precheck --input /path/outside/repo/precheck.json
   ```

   Input shape (non-secret only):

   ```json
   {"schemaVersion": 1, "environment": "staging",
    "target": {"environment": "staging", "localCopy": false},
    "backupPair": {"environment": "staging", "dbDumpRef": "ticket:OPS-123/db", "envBackupRef": "vault:rotation/env",
                   "takenTogether": true,
                   "sampleDecrypt": {"core_config_data": true, "vault_payment_token": true, "integration_secrets": true}}}
   ```

   `blocked` (exit 2) names the failed condition: `environment-mismatch`, `local-copy`, `pair-not-taken-together`
   or `sample-decrypt-not-confirmed:<check>`.

## 2. Inventory third-party encrypted columns

List every table and column read through `Magento\Framework\Encryption\EncryptorInterface` for the payment
modules and extensions in the hop plan (PSP and payment-gateway extensions, custom `Encrypted` config backends).
Method: the filenames-only search in the `encryption-and-passwords` skill, plus module-owner review. Keep the
result as `table.column` pairs; the auditor requires counts for each declared pair, so an undeclared column
cannot silently be skipped.

## 3. Rotate and re-encrypt (human-run, on the target environment, in maintenance mode)

Order: backup pair, native key change, re-encrypt all core **and** third-party data, decrypt smoke tests,
`setup:upgrade`, DI compile, static content deploy, deploy. The commands themselves are in the human-only
runbook of the `encryption-and-passwords` skill; they are not repeated here so that no agent-readable procedure
contains an executable key command.

Run the **payment-gateway credentials decrypt** smoke test (vault token authorize and reuse, PSP credentials,
integration/OAuth connections) on **staging**, not production, as a blocking gate. If it fails, restore the paired
database dump and `env.php` backup together **before** `setup:upgrade`, DI compile and static content deploy
continue (see `docs/upgrade-rollback-runbook.md`, Scenario 2).

## 4. After rotation: key-version residue audit

Print the read-only counts-only SQL (add each declared third-party column):

```bash
python3 .claude/scripts/key_version_audit.py sql --column acme_psp.api_secret
```

A human runs it on the target environment (add the configured table prefix) and records the counts per key
version prefix. Ciphertext is `<keyVersion>:<cipherVersion>:<data>`; the output is counts only, never row values.
Supply `cryptKeyCount` as a **number** (never the keys), `activeKeyVersion` (the highest index, `count - 1`), and
whether each revocation in section 5 is done:

```bash
python3 .claude/scripts/key_version_audit.py audit --input /path/outside/repo/audit.json
```

```json
{"schemaVersion": 1, "environment": "staging", "activeKeyVersion": 1, "cryptKeyCount": 2,
 "tables": [{"table": "core_config_data", "column": "value", "byKeyVersion": {"1": 41}},
            {"table": "vault_payment_token", "column": "gateway_token", "byKeyVersion": {"0": 3, "1": 120}}],
 "thirdPartyColumns": [{"table": "acme_psp", "column": "api_secret"}],
 "revocations": {"webApiTokens": false, "oauthIntegrationTokens": false, "pspCredentials": false}}
```

Gate 4 reports **three separate statuses**, and "new key appended" is never "remediation complete":

1. whether a new key is active;
2. how many encrypted rows still carry an old (or unversioned) key prefix, **by table**;
3. whether old keys remain in `crypt/key`.

While (2) is above zero, (3) is true, a required table or declared column has no counts (`UNVERIFIED`), or the
credential revocations in section 5 are not confirmed, the merchant's post-CosmicSting (CVE-2024-34102)
remediation is reported **INCOMPLETE** and points here and to the security fire-drill and incident-response
guidance. Only an audit of `REMEDIATED` may be reported as remediated.

## 5. CosmicSting key retirement

1. Re-encrypt every ciphertext still under a compromised key version (core and third-party), then re-run the
   audit until residue is zero.
2. Only then, after human security sign-off, remove the compromised key from `crypt/key` in `env.php` (or the
   Cloud `CRYPT_KEY` variable) through your normal deployment; never edit it through an agent or a commit.
3. Revoke what the old key protected: admin and customer Web API tokens (JWT), OAuth and integration tokens, and
   PSP API credentials (rotate at the PSP itself). Record each as confirmed in the audit evidence.
4. Re-run the audit. Only `REMEDIATED` closes the remediation.

If the key itself was committed to git, also follow `docs/key-exposure-runbook.md`.

## 6. Fire-drill scenarios

Add both to the incident-readiness plan and exercise them quarterly on a cloned staging environment with sandbox
payment credentials. Severity and response time follow your Commerce vulnerability-prioritisation policy.

| Scenario | Trigger | Response |
|---|---|---|
| A. Vault or PSP data undecryptable after rotation | Smoke test fails, checkout/payment errors | Stop writers; restore the paired DB dump and `env.php` backup together; verify with the extended checklist; keep writers stopped until sign-off (`docs/upgrade-rollback-runbook.md`, Scenario 2). |
| B. Compromised key left in `crypt/key` | Audit reports old keys remain or residual rows after rotation | Treat remediation as INCOMPLETE; complete section 5, then re-audit. |

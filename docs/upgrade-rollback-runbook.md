# Rollback and incident runbook for bad AI-generated upgrade changes

Human-run. The toolkit never executes these steps. Use the commands that match your installed Commerce version
and hosting profile; see the Adobe Commerce upgrade and Cloud documentation on Experience League.

## Before each sensitive hop

- Database snapshot and external `env.php` backup, stored outside the project (Gates 1 and 2).
- Writers stopped (Writers quiesced gate), kept stopped through recovery.
- Previous crypt keys confirmed present in the `crypt/key` list (count only).

## Scenario 1: destructive `db_schema.xml` change

1. Stop writers, enable maintenance mode.
2. Revert the offending commit(s) (find them by the `AI-Generated: gate-record=` trailer).
3. If columns or tables were dropped, run `bin/magento setup:upgrade --safe-mode=1` before the destructive
   change next time. To restore data captured by safe mode, run `bin/magento setup:upgrade --data-restore=1`.
4. If safe mode was not used, restore the database snapshot.
5. Compare row counts and columns of `sales_*`, `vault_payment_token`, `quote_payment` and `core_config_data`
   with the pre-hop snapshot.

## Scenario 2: key rotation left encrypted data unreadable

1. Stop writers; do not delete any old key.
2. Restore the external `env.php` backup and the database snapshot together (they must match).
3. Verify with the extended checklist in the `encryption-and-passwords` skill (decrypt all `Encrypted` config
   values and custom columns, sandbox Vault token reuse).
4. Keep writers stopped until a human security reviewer signs off.
5. Restore the pair **before** `setup:upgrade`, DI compile and static content deploy continue. Key retirement and
   the key-version audit are in `docs/key-rotation-runbook.md`.

## Scenario 3: weakened authorization or payment change merged

1. Revert the affected commits by trailer: `git log --grep "AI-Generated: gate-record="`.
2. Re-run the Web API and GraphQL checks with unauthenticated and under-privileged tokens.
3. Review access logs for the exposure window.

## Notifications

If payment data or API authorization was affected, notify the merchant security contact and follow the Adobe
Commerce incident-response process. Record timeline, commits, gate records and restored artefacts.

## Fire drills (deployment-side)

Practise Scenario 1 and Scenario 2 (and the two key scenarios in `docs/key-rotation-runbook.md`) on a cloned staging environment with sandbox payment credentials, and add them
to the team's incident-readiness programme.

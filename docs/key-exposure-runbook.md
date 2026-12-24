# Commerce encryption key exposure runbook

Human-run. The toolkit never rotates keys, edits `.gitignore`, untracks files or rewrites git history. Use the
commands that match your installed Commerce version and hosting profile; confirm them against the Adobe
Commerce documentation on Experience League before running anything.

## Why this matters

`app/etc/env.php` holds the crypt key that encrypts payment vault tokens, integration and OAuth secrets and
encrypted configuration values, and the database credentials. If a copy of that file, or a backup of it, is
committed and the repository is pushed or shared, everyone with read access can recover the key with ordinary git
commands. Removing it from history is hard, and a key rotation is a separate human-only operation, so a leaked
key tends to stay valid. Treat a committed `env.php` as a key exposure, not as a cleanup task.

## What the toolkit does and does not do

| Control | Behaviour |
|---|---|
| env.php backups | Gate 1 accepts only a reference to a backup held **outside** the project (an absolute path outside the repository, a URI, or a `vault:`/`ticket:` id). A path inside the repository is refused. The toolkit never writes a backup into the working tree and never records backup contents. |
| Git repository | The toolkit never runs `git init`, `git add` or `git commit`, and agents cannot (the guard hook blocks git mutations). Gate 3 reads `git status` only; a human commits. |
| Gate 1 / Gate 3 hygiene check | `node .claude/scripts/check-secret-commit.mjs hygiene .` (use `.github/scripts/` for Copilot) blocks the hop when the directory is not a git repository, when `app/etc/env.php` is not ignored, or when a secret path is tracked. It lists the human commands to fix it and changes nothing. |
| Ignore rules | Setup and update write `/app/etc/env.php`, `/app/etc/env.php*`, `/app/etc/env.*.php`, `/.commerce-upgrade/`, `/var/commerce-upgrade/` and `/auth.json` into the toolkit block of the project's `.gitignore`. |
| Commit and push guard | Optional `pre-commit.sh` and `pre-push.sh` hooks reject `env.php`, its backups (`env.php.bak`, `env.php~`, `env.bak.php`), `auth.json`, `.env*`, keys, toolkit state directories, and content shaped like a crypt key or database credential block. They print paths and rule ids only, never values. |
| CI | The CI job `Test and security` runs the same guard over every commit of the pull request, `security_gate.py changed-scan` fails on a secret path in the range, and `check-encryption-changes.mjs` treats env.php backup names like `env.php`. |

The hooks and CI checks are detective and preventive guards, not a proof that no secret was committed: a project
that was not scanned, a `--no-verify` commit and secrets in other file shapes are not covered.

## Before running a hop (human, 15-30 minutes per project)

1. Make sure the ignore rules exist. In a project with no git repository, write them **before** `git init` so
   the first commit cannot contain the key. Add the entries listed above to `.gitignore`, or to
   `.git/info/exclude` when the project's `.gitignore` cannot change.
2. Verify, from the project root:
   - `git check-ignore -v app/etc/env.php` must print the matching ignore rule.
   - `git ls-files app/etc/env.php` must print nothing. If it prints the path, run
     `git rm --cached app/etc/env.php` and commit that removal. The file stays on disk.
3. Install the optional hooks once per clone:
   `cp .claude/hooks/pre-commit.sh .git/hooks/pre-commit && cp .claude/hooks/pre-push.sh .git/hooks/pre-push && chmod +x .git/hooks/pre-commit .git/hooks/pre-push`
   (use `.github/hooks/` for Copilot).
4. Run the hygiene check and keep the output with the hop record:
   `node .claude/scripts/check-secret-commit.mjs hygiene .`
5. Do not push agent working branches to a shared remote until a human has reviewed `git show --stat` for every
   commit made during the session. On Adobe Commerce Cloud (PaaS), `env.php` is generated at deploy time and
   must never appear in a commit.

## Check projects where the toolkit already ran

1. For each project and each remote, look for `app/etc/env.php` and any backup copy anywhere in history:
   `git log --all --full-history --name-only --format=%H -- 'app/etc/env.php*' 'app/etc/env.*.php'`
2. Scan every ref with a secret scanner such as gitleaks, looking for the crypt key and `db` connection
   password blocks of an `env.php`:
   `gitleaks detect --source . --log-opts="--all" --redact`
3. Run `node .claude/scripts/check-secret-commit.mjs range <first-commit-sha> HEAD .` from the project root to
   test every commit against the toolkit's own rules.
4. If a match was pushed to any customer, partner or internal remote, or the working copy was shared, treat the
   crypt key and the database credentials as compromised and continue with the next section. A match that never
   left the local clone still needs the history purge below before the repository is shared.

## If a key was committed

Work with your incident-response owner and open the incident through your normal process first.

1. **Contain.** Restrict read access to the repository and to any fork or mirror. Stop pushing. Note every
   remote, fork and clone that received the commits.
2. **Rotate the database credentials** in the database and in the deployment configuration. Update
   `app/etc/env.php` through your normal deployment, not through a commit.
3. **Rotate the crypt key** with the native Commerce command, as a human, after a database snapshot and an
   external `env.php` backup, with writers stopped. From 2.4.8 the key is rotated with
   `bin/magento encryption:key:change` (CLI only); on earlier versions follow the version-specific Admin or CLI
   procedure. Keep the previous key in the `crypt/key` list until every encrypted value has been re-encrypted
   and verified. Do not delete an old key before a human security reviewer signs off. See the
   `encryption-and-passwords` skill and `docs/upgrade-rollback-runbook.md` (Scenario 2), and the Adobe
   encryption-key documentation: https://experienceleague.adobe.com/en/docs/commerce-admin/systems/security/encryption-key
   Run the precheck and the key-version audit in `docs/key-rotation-runbook.md`; a retained old key means the
   remediation is incomplete.
4. **Re-encrypt and rotate secrets that were readable with the old key:** payment vault tokens (re-tokenize or
   re-verify with the payment provider as that provider requires), integration and OAuth secrets and tokens,
   encrypted system configuration values and any custom encrypted columns.
5. **On Cloud (PaaS)** update the deploy-time crypt key setting and redeploy rather than editing a committed
   `env.php`.
6. **Purge history** only after rotation, because a purge does not make an already-copied key safe. Rewrite
   history with `git filter-repo --path app/etc/env.php --invert-paths` (repeat for each backup path found),
   force-push every affected ref, and ask every collaborator to re-clone. Ask remote owners to delete forks and
   to run garbage collection or contact the hosting provider to expire cached views and pull-request refs.
7. **Notify** affected merchants or partners as your contracts and incident process require, and record the
   timeline.
8. **Prevent recurrence:** the ignore rules, hooks and hygiene check above must pass before the next hop.

Exercise this runbook at least once a year as part of the fire drill.

## Known issue note

Before this guard existed, a project could end up with `env.php`, an `env.php` backup or the toolkit's state
directories in git history if its ignore rules did not cover them and a human committed them. Upgrade the
toolkit, re-run setup so the ignore rules are written, then follow "Check projects where the toolkit already ran".

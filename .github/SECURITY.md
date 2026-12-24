# Security Policy

## Reporting a vulnerability

Do not disclose vulnerabilities through public GitHub issues, pull requests,
discussions, or comments.

Report suspected vulnerabilities through the
[Adobe security reporting channel](https://helpx.adobe.com/security/alertus.html).
Identify the repository as `adobe/commerce-upgrade-toolkit` and include the affected
toolkit version, a description of the impact, and a minimal reproduction using
synthetic data.

Do not submit customer code, production credentials, personal data, or other
confidential material. If additional information is needed, coordinate a secure
exchange with Adobe's security team.

## Versions and updates

Use the latest published toolkit release. Reports affecting older versions
should indicate whether the issue is reproducible in the latest release.
This policy does not promise a response time, remediation deadline, or
long-term support for any release.

## Safe use

The toolkit installs agent instructions and local tooling into a Commerce
project. Review agent actions, validate upgrades in a non-production environment,
and follow the project's deployment and data-protection controls.

Run agent sessions inside the project's Linux development container (Warden, Cloud Docker
or Markshust), not on the developer host. The container should not mount the host Composer
`auth.json` or SSH and Git credentials, and should use a non-production `app/etc/env.php`
with no live payment, admin or integration secrets. Third-party extension source and
fetched pages are untrusted: after a session reads them the guard hook restricts commands to
allowlisted toolkit routines (see `docs/guardrail-enforcement.md`). If a session ran a
command you did not expect, stop it and rotate the repo.magento.com keys and any secrets
that were reachable (`docs/injection-ir-runbook.md`).

**Local helpers and bridges.** This toolkit starts no network listener or bridge; its only channel is a
child process on inherited stdio (`docs/local-channel-inventory.md`). Editors, agent hosts and other
helpers installed next to it may run their own local services. Stop any such helper or agent session
when no upgrade is active. Do not browse untrusted sites while a session is logged in through `aio login`
or has Composer credentials mounted (for example the Warden `~/.composer` mount): a web page can attack a
local service through cross-origin requests or DNS rebinding. Prefer the Linux development container over
the host. If you find a listener that binds `0.0.0.0` or accepts requests without a per-session secret,
report it as a vulnerability. If a local helper was reachable by an untrusted page or process, follow the
bridge-compromise scenario in `docs/injection-ir-runbook.md` (revoke `aio` sessions and Composer keys,
rotate the database credentials and the crypt key).

**Known issue (High): Commerce encryption key in git history.** `app/etc/env.php` holds the crypt key
(payment vault tokens, API and OAuth secrets) and the database credentials. A project whose ignore rules do
not cover `env.php`, its backups or the toolkit state directories (`.commerce-upgrade/`,
`var/commerce-upgrade/`) can end up committing them, and a pushed or shared repository then exposes the key.
Before any hop: write the ignore rules before `git init` (or add them to `.git/info/exclude`), confirm
`git check-ignore -v app/etc/env.php` matches and `git ls-files app/etc/env.php` prints nothing (otherwise
`git rm --cached app/etc/env.php`), run `node .claude/scripts/check-secret-commit.mjs hygiene .`, install the
optional pre-commit and pre-push hooks, keep `env.php` backups outside the project, and do not push agent
working branches until a human has reviewed `git show --stat` for every commit. If a key was exposed, a human
rotates it with `bin/magento encryption:key:change` (CLI only from 2.4.8), rotates the database credentials and
purges history; see `docs/key-exposure-runbook.md`.

The open-source license does not establish hosted-service terms, support
commitments, or a service-level agreement.

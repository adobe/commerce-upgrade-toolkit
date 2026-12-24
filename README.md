# Adobe Commerce Upgrade Toolkit

AI-guided, developer-approved upgrades for Adobe Commerce on cloud infrastructure (PaaS).

Use GitHub Copilot or Claude Code to plan upgrade hops, assess compatibility, review fixes,
and prepare deployment. This toolkit is for version upgrades, not Adobe Commerce as a Cloud
Service (SaaS) extension development.

## Prerequisites

| Requirement | Details |
| --- | --- |
| Development environment | Node.js 22+ and npm, either on your host (macOS, Linux, or Windows through WSL) or inside the project's Linux development container. Setup on the host keeps your Commerce container as it is. Magento, Composer and UCT commands run in your project's existing development environment (Warden, Cloud Docker, Markshust, another Docker setup, or a plain Linux shell), which the agent detects. Windows runs through WSL. |
| Commerce project | An existing local/development checkout with `composer.json` and `bin/magento`, writable by the normal development user. If you run setup on the host (Option A), its path must not contain symbolic links. |
| Coding agent | [GitHub Copilot](https://github.com/features/copilot) or [Claude Code](https://claude.com/claude-code), installed and authenticated. |
| Documentation research | Python 3 with a trusted CA store and curl, available where the coding agent runs research. |
| Compatibility assessment | Working Upgrade Compatibility Tool (UCT), successful required scans and supported normalization. Toolkit installation and planning-only roadmaps work without UCT. |

Use a local/development environment without production access or credentials. Run setup
as your normal user.

## Installation

The toolkit plugin provides `aio commerce upgrade tools-setup`; it is the only plugin you
need.

Choose where to run setup. Both options give the same result: setup only downloads the
toolkit from npm and copies its workflow files into your project folder. Use **Option A**
(the host) if you work on macOS or your development container cannot reach npm; use
**Option B** if you prefer to work inside the container. See the
[setup guide](docs/setup-guide.md) for where each part runs.

### Option A: From your host terminal (macOS, Linux or WSL)

Run these in your host terminal. Your Commerce container stays as it is.

**1. Check Node.js**

```bash
node --version
npm --version
```

Confirm Node.js 22+ before continuing.

**2. Install Adobe I/O CLI**

```bash
npm install --global @adobe/aio-cli
aio --version
```

If `aio` is already installed, skip the install and verify it with `aio --version`. If the
install fails with `EACCES`, use the user-home install in Option B step 2 instead of `sudo`.

**3. Install the toolkit plugin**

```bash
aio plugins:install @adobe/commerce-upgrade-toolkit
```

Install it only from the `@adobe` npm scope. Do not install Commerce upgrade plugins from a
personal or look-alike scope (for example `@<user>/aio-cli-plugin-<name>`): an `aio` plugin runs in your
Commerce project and can reach `app/etc/env.php`, `auth.json` and your Composer, Cloud and `aio` credentials.
Pin a release with `aio plugins:install @adobe/commerce-upgrade-toolkit@<version>`.

If the plugin is already installed, run `aio plugins:update` to get the latest version
first. Plugin versions before 1.0.9 refuse macOS hosts.

**4. Set up the Commerce project**

```bash
cd /path/to/commerce/project
ls composer.json bin/magento
aio commerce upgrade tools-setup
```

Use the project's path on your host, which must not contain symbolic links. Choose
**GitHub Copilot** or **Claude Code** when prompted.

### Option B: Inside the Linux development container

Start your project's development environment, then enter its Linux shell from the host
terminal with your environment's documented command (see the
[setup guide](docs/setup-guide.md#development-shell-commands-for-human-run-steps)).
Run the following **inside that shell**:

**1. Check the shell and Node.js**

```bash
uname -s
node --version
npm --version
```

Confirm `Linux` and Node.js 22+. The container must be able to reach the npm registry.

**2. Install Adobe I/O CLI into your user's home**

```bash
export PATH="$HOME/.local/bin:$PATH"
npm install --global --prefix "$HOME/.local" @adobe/aio-cli
aio --version
```

Persist the PATH line in the user's shell startup file. If `aio` is already installed for
this user, skip installation. No `sudo` is needed.

**3. Install the toolkit plugin**

```bash
aio plugins:install @adobe/commerce-upgrade-toolkit
```

**4. Set up the Commerce project**

```bash
cd /path/to/commerce/project/in/container
ls composer.json bin/magento
aio commerce upgrade tools-setup
```

Use the container's path, not a host path such as `/Users/...`. Choose **GitHub Copilot** or
**Claude Code** when prompted. The `aio` home directory often is not persisted across
container rebuilds, so expect to repeat steps 2 and 3 after one.

### What setup does

Setup downloads the toolkit from npm, installs the selected workflows, and verifies their
installed version and integrity. Your project's npm dependencies and lock file stay as they
are, and UCT is set up separately when you need it.

| Agent | Installed files |
| --- | --- |
| GitHub Copilot | `.github/` instructions, agents, skills and helpers |
| Claude Code | `.claude/` workflows and helpers, plus `CLAUDE.md` |

Continue only after setup reports completion. If it fails, see the
[setup guide](docs/setup-guide.md#troubleshooting).

### Open the project in your coding agent

Open the Commerce project and restart or reload the agent session. The agent can run on the
host as long as the installed files are visible in the same checkout. It detects your
environment (Warden, Cloud Docker, Markshust, another Docker setup, or a plain Linux shell)
and runs `bin/magento`, Composer and UCT commands inside your existing container, for
example through `warden shell --`.

In **agent chat, not the terminal**, run:

```text
/upgrade-hop
```

This starts with a read-only compatibility assessment (edition and target first, or a
recommended target). Run it again for each next phase. See the commands below for execution.

## Basic usage

Replace `<version>` with the target version you have reviewed. These commands are choices
for different tasks, not a script to paste as a mandatory sequence.

| Command | Purpose |
| --- | --- |
| `/upgrade-hop [version] [--require component=minimum]` | Assess, then Plan, then Analyze, one read-only phase per run. A bare run does the next phase; the first is a read-only compatibility assessment (HTML report only). Asks for the edition and target, or recommends a version. `--require mariadb=10.6` finds the lowest release that meets a service requirement. |
| `/upgrade-hop-execute [version]` | Apply approved changes for one hop, with validation and safety gates. After every hop is complete its Deploy phase produces readiness checks and a human-operated runbook; it does not deploy. |
| `/upgrade-help [topic]` | Read-only guide: shows where your upgrade stands, the exact next command, and answers how-to questions from the [runbook](docs/upgrade-runbook.md). |

Complete and validate each approved hop separately. The current agent session runs approved
scans and normalization; the documentation agent composes reports. See the
[workflow guide](docs/upgrade-workflow.md) for details.

### Natural-language prompts

You can drive the whole upgrade by describing what you want in the agent chat. GitHub Copilot can
select the matching skill from plain language; in Claude Code the slash command is the most reliable
trigger, so use it if the workflow does not start. The toolkit always attempts the direct upgrade,
recommends but never selects a target for you, and every approval gate still applies.

**Give the agent the full picture in your first message.** Every answer you include is a question
the agent does not have to stop and ask:

```text
Assess upgrading this project to Adobe Commerce 2.4.9.
It is Adobe Commerce Cloud, a local development checkout with no production access.
Read source only through the toolkit's controlled reader and never open auth.json, .env files,
env.php or keys. If something cannot be read that way, mark it not assessed and keep going.
Run UCT in the project container if it is available; if it is missing, tell me the exact install
step and I will approve it.
```

Not sure of the target? Say so: "I want to upgrade but don't know which version. Recommend one."

#### The journey in plain language

| Step | You say | What happens | Your part |
| --- | --- | --- | --- |
| 1. Assess | "Assess upgrading to 2.4.9" (or the first-message example above) | `/upgrade-hop`: read-only compatibility, services, third-party and patch assessment with an HTML report | Confirm edition and target if you did not give them |
| 2. Review | "Which third-party modules and patches will cause problems?" / "What are the High complexity items and why?" | Answers from the assessment report; nothing runs | Read the answer |
| 3. Plan | "The assessment looks right. Build the task list." | `/upgrade-hop`: an ordered task list derived from the assessment | None |
| 4. Analyze | "Continue with the upgrade." | `/upgrade-hop`: the next read-only phase (UCT findings), then it stops | None |
| 5. Status | "Where do things stand, and what should I do next?" | `/upgrade-help`: read-only status and the exact next step | None |
| 6. Execute | "The analysis looks good. Start the next task." | `/upgrade-hop-execute`: pre-execution gates, then one task at a time | Confirm the backup, approve each exact change |
| 7. Resume | "Continue with the next task." | `/upgrade-hop-execute`: the next runnable task, never skipping a dependency | Approvals as above |
| 8. Deploy | "Everything is fixed. Prepare the deployment runbook." | `/upgrade-hop-execute`: readiness checks and a runbook you run yourself; deploys nothing | Run the runbook |

#### Approvals you may be asked for during Assess

The assessment is read-only, but a few steps write into the project's `var/commerce-upgrade/` area and
stop for your approval of the exact commands. A plain-language prompt cannot approve them in advance:

| Stop | Why | If you decline |
| --- | --- | --- |
| Install UCT (only when it is missing) | Standalone copy in `var/commerce-upgrade/uct-standalone`; the agent re-probes afterward | You choose to pause, or continue incomplete with UCT marked **Not assessed** |
| Patch dry-run tree | Two Composer commands that build a throwaway target-version tree | Patch rows stay **Not assessed** |
| Third-party resolution | Composer resolution against the target PHP platform | Third-party Composer columns stay **Not assessed** |

Install UCT once before the first run and the first stop disappears for later runs.

#### Other things you can ask

| You say | What it starts |
| --- | --- |
| "Upgrade straight to 2.4.9. Tell me if that is not possible." | Direct path; asks once, with evidence, only if it is blocked or unpublished |
| "Adobe says our MariaDB is too old. What is the smallest upgrade that gets us to 10.6 or later?" | `/upgrade-hop --require mariadb=10.6`: lowest compliant release, or a services-only upgrade if your release already complies |
| "We must be on MariaDB 10.6 by 2026-12-31. Will that be a problem on Cloud?" | The same compliance mode; the report warns when a deadline is overdue or inside the two-business-day Cloud service-change notice |
| "How do I approve a sensitive change?" | `/upgrade-help approvals`: the exact `APPROVE <12 hex>` phrase you type yourself |
| "How do I set up UCT?" | `/upgrade-help uct`: the runbook steps |

#### When the agent stops to ask

Reply with only the decision. For example, if it asks how it may read source files:

```text
Use the controlled reader for reviewed source paths, no secrets. Mark anything unreadable as not
assessed and continue.
```

Saying "it is a local instance" tells the agent there is no production access, but it cannot replace
verified read exclusions for the agent's own file tools; the toolkit will still ask. Naming the
controlled-reader route up front avoids the question. A step that cannot be completed is listed under
the report's gaps as **Not assessed**, **Unknown** or **Blocked**, never reported as passed.

Never put credentials, keys or tokens in a prompt. A request in plain language is not an approval:
backups, exact diffs, key rotation and production deployment stay human-confirmed steps.

## UCT assessment requirement

**A complete compatibility assessment requires working UCT, successful required captures,
and supported normalization.** The assessment phase of `/upgrade-hop` runs one UCT scan with
`--ignore-current-version-compatibility-issues` (or a baseline and target pair when the
installed UCT lacks that flag).
A successful installation or version probe alone does not complete an assessment.

Third-party extensions are assessed against the release Composer can install alongside the
target Adobe Commerce version (resolved with the target PHP platform override, which needs a
separate exact-action approval). The report shows Composer resolution, Adobe Commerce (UCT)
compatibility and PHP (PHPStan) compatibility as three separate columns. Reports use the full
page width.

The shared prerequisite checks Magento, Composer and reviewed standalone executables before
offering setup. If UCT is missing, the agent can install it into the project (`var/commerce-upgrade/uct-standalone`)
after you explicitly approve the exact commands; in-project Composer changes and dependency repair
stay human-run, and the agent re-probes afterward. Missing tools, execution failures and unsupported normalization
require different recovery actions, not automatic reinstallation.

If UCT evidence is unavailable, explicitly choose **manual setup**, **continue incomplete**,
or **stop**. An incomplete report shows **UCT: Not assessed**, the reason and follow-up.
Unavailable counts remain null, not zero. Quarantined records remain visible human-review
blockers; a roadmap or incomplete report never authorizes remediation.

PHP compatibility uses PHPStan configured for the target PHP version, independently of
UCT's Commerce findings. Missing PHPStan may be installed only in the explicitly approved
isolated `var/commerce-upgrade/tools/phpstan/` directory; project Composer files are unchanged.
Magento2 PHPCS remains a remediation coding-standard/security gate, not the PHP
compatibility scanner.

## Safety and limitations

- Approve the environment, hop plan and exact changes before applying fixes.
- Back up the database and `app/etc/env.php`, including the encryption key, before each hop.
- Core/vendor changes are flagged, not applied. Frontend analysis produces a review checklist.
- Guardrails are labelled as technically enforced or instruction-only in [docs/guardrail-enforcement.md](docs/guardrail-enforcement.md). Keep production customer data (`customer_entity`, `sales_order` dumps) out of the local database an agent can query.
- Run agent sessions inside the project's Linux development container, not on your host, without mounting host `~/.composer/auth.json` or SSH/Git credentials, and with a non-production `env.php`. Rotate the repo.magento.com keys if a session ran a command you did not expect.
- Keep `app/etc/env.php`, its backups, `auth.json` and the toolkit state directories (`.commerce-upgrade/`, `var/commerce-upgrade/`) out of git. Setup writes the ignore rules into the project's `.gitignore`; for a project with no repository, add them before `git init`. Gate 1 and Gate 3 run `node .claude/scripts/check-secret-commit.mjs hygiene .` and block the hop if `env.php` is not ignored or a secret path is tracked. Optional pre-commit and pre-push hooks and the CI check reject commits that add these paths or crypt-key and database-credential content. Do not push agent working branches until a human has reviewed `git show --stat` for every commit. If a key may have been committed, follow [docs/key-exposure-runbook.md](docs/key-exposure-runbook.md) (High severity; rotation with `bin/magento encryption:key:change`, CLI only from 2.4.8, is human-run).
- Production deployment, infrastructure changes and encryption-key operations remain human-controlled.
- The toolkit starts no network listener or bridge: its only channel is a child process on your terminal ([docs/local-channel-inventory.md](docs/local-channel-inventory.md)). For any local helper, editor extension or agent host you run beside it, stop it when no upgrade is active and do not browse untrusted sites while logged in through `aio login` or with Composer credentials mounted (for example the Warden `~/.composer` mount); a web page can reach local services through cross-origin requests or DNS rebinding.
- Reports and successful scans are not proof of compatibility or production readiness.

Reports are self-contained local files in your Commerce project. Read the [security guidance](docs/security-migration.md)
before using the toolkit or resuming a preserved installation.

## Documentation and support

- [Upgrade runbook (step-by-step guide for end users)](docs/upgrade-runbook.md)
- [Detailed setup, updates and troubleshooting](docs/setup-guide.md)
- [Upgrade workflows and reports](docs/upgrade-workflow.md)
- [Commerce upgrade guide](https://experienceleague.adobe.com/en/docs/commerce-operations/upgrade-guide/overview)
- [Report an issue](https://github.com/adobe/commerce-upgrade-toolkit/issues)

Do not include customer code, credentials, personal data or confidential material in public
issues. Report suspected vulnerabilities through
[Adobe's security reporting channel](https://helpx.adobe.com/security/alertus.html).

## License

Copyright 2026 Adobe. Licensed under [Apache-2.0](LICENSE); see [COPYRIGHT](COPYRIGHT).
Third-party components retain their own licenses and notices. Previously distributed
MIT-licensed versions retain their original license rights.

The toolkit license does not cover Adobe Commerce or external AI services, or establish
hosted-service terms or support commitments.

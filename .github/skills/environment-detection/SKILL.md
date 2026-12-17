---
name: environment-detection
user-invocable: false
description: "Canonical Docker/root/edition/runtime/service discovery for hop/execution/deploy-prep and commerce-installation. Verify identity before project execution."
---

# Skill: environment-detection

Canonical Docker/root/edition/runtime/service discovery for hop/execution/deploy-prep and
commerce-installation. Verify identity before project execution.

Read @.github/instructions/write-scope.instructions.md
Read @.github/instructions/untrusted-data.instructions.md

## Planning fallback

No-argument roadmap discovery is optional. Without live routine approval, do not probe
Docker, execute project tools or inspect an unreviewed checkout; use supplied non-secret
facts labelled provisional, unknown runtime fields and `status: incomplete`.
Within approved discovery, empty/unavailable Docker, ambiguous containers or unresolved
project roots must not select guessed host execution or invoke bootstrap routing.
Collect unresolved choices once; unanswered intake returns incomplete evidence and human
verification guidance. For analysis/execution, unresolved identity still blocks project commands.
Never inspect credential files; this fallback grants neither completion nor guessed execution.

## Step 1 — Single-pass container detection

Approved single listing; distinguish failure from empty:
```bash
docker ps --format '{{.Names}}\t{{.Image}}' 2>/dev/null
```
Reuse captured output for all classification/services; no second `docker ps`/`warden env ps`.
Save the listing to a scratch file and classify it deterministically (image names are the primary
evidence, so Warden is recognised from `wardenenv/*` images even without `.warden/warden-env.yml`):
```bash
node .github/scripts/assess_tools.mjs docker-flavor <listing-file> [--warden-env-file yes|no] [--markshust-compose yes|no]
```
Use its `dockerType`, `containerPrefix` hint and `candidates`; `custom` still goes to Step 1a.
Empty Docker does not prove plain; host/root must be confirmed. Failure/unknown stays incomplete.

Global-only traefik/dnsmasq/mailhog/phpmyadmin/portainer without project .env/warden config
→ No running environment at all after human selection, not app-container disambiguation.

| Evidence from captured list + project files | dockerType | Prefix hint |
|---|---|---|
| php-fpm and `.warden/warden-env.yml` | warden | `warden shell --` |
| phpfpm/php-fpm and `docker-compose.yml` identifies markshust | markshust | `docker compose exec phpfpm` |
| Other project containers | custom | Resolve Step 1a |
| Confirmed host execution/root, no project containers | plain | empty |

Prefixes are display metadata; reconstruct live-approved argv, no cached strings.

### Step 1a — Resolving custom

Shortlist captured names/images containing `php`, `fpm`, `app`, `web`, `magento`; never guess
Cloud/custom layout from Warden markers. Inspect only known candidates:
```bash
docker inspect --format '{{.Name}}: image={{.Config.Image}} cmd={{.Config.Cmd}} entrypoint={{.Config.Entrypoint}}' <candidate>
docker inspect --format '{{.Name}}: {{json .NetworkSettings.Ports}}' <candidate>
```
php-fpm/magento command or port 9000 supports match, tag is hint. One → reviewed real exec
prefix; zero/multiple → human resolution/incomplete. Non-interactive argv must not require TTY.

## Step 2 — Service detection (reuse Step 1 output)

Locate DB/search/broker in captured list; approved actual versions, not image tags:
```bash
{containerPrefix} php --version | head -1
{containerPrefix} mysql --version 2>/dev/null
```
Verify DB server separately from client; search/broker through confirmed service queries.
Plain uses approved host checks, not another Docker listing. Unverified/unreachable = unknown.

**Cloud upgrade evidence is separate from the local validation runtime.** For Cloud service
planning, use reviewed non-secret project declarations: PHP `type` and any declared Composer
build dependency in `.magento.app.yaml`, and its `relationships` mapped to service
types/versions in `.magento/services.yaml`. Label them project-declared, not live-verified,
and compare them with the Adobe Commerce on Cloud infrastructure system-requirements matrix
for the exact target release, distinguishing required from recommended versions. Keep local
container/host measurements and image hints separate; they cannot fill missing Cloud
declarations or justify a Cloud `upgrade` / `migration` / `none` decision. Missing/unreadable
Cloud fields stay `UNKNOWN`; `.magento.env.yaml` tuning is not service-version evidence.

### Step 2b — Is `var/` shared with the host?

Check once and record `varSharedWithHost` in state. Write a marker under the project's `var/` from the
host, then look for it in the container (`{containerPrefix} ls var/<marker>`), and remove it afterwards.
Not visible means `false` (typical for Warden volume-mounted projects): then UCT capture, PHPStan and
Composer resolve cannot rely on files written on the host. Use `composer_probe.py --on-host`, the isolated
UCT runner (`uct-install` Step 3b) or an explicit copy-in/copy-out step; do not hand-create directories in
the container or retry the same file-mode capture.

**Composer prefix and users.** `composer_probe.py` accepts a plain non-root account in the prefix
(`-u www-data`, `--user app`) but rejects root, numeric ids and `user:group`. Build prefixes with a named
non-root user, never `-u root` or `-u 0`.

## Step 3 — Magento version and edition

Verify root: Warden/markshust /app or /var/www/html are hints, plain is confirmed checkout.
Custom inspects first:
```bash
docker inspect --format '{{.Config.WorkingDir}}' <resolved-name>
docker inspect --format '{{json .Mounts}}' <resolved-name>
```
Use confirmed app WorkingDir/project bind Destination, never credential mounts. Note ambient
Composer/SSH mounts in approval without opening/listing/reading them; no .Config.Env.
Ambient presence alone is not boundary failure.
Only if inspection is unusable may `/app`, `/var/www/html`, `/var/www/magento`, `/srv/magento`
be verification candidates; unsuccessful candidates require human root resolution.

At the verified root inspect **all** edition/package lines (never `head -1`):
```bash
{containerPrefix} grep -E '"magento/(magento2-base|product-(community|enterprise)-edition|magento-cloud-metapackage)"' <verified-root>/composer.json
```
Resolve installed versions from lock/installed metadata; manifest constraints alone are
not exact installed versions. Confirm with approved `bin/magento --version` when available.
Edition priority: Cloud metapackage → `cloud`; otherwise product-community → `community`;
product-enterprise → `enterprise`. `magento2-base` alone establishes base version, not
enterprise licensing; unresolved edition stays unknown.
Cloud retains separate `metapackageVersion`, `magentoVersion`/`editionVersion`, and divergence.
Live versions override tags/path guesses; preserve discrepancies, no silent merging.

**A Cloud metapackage pin that differs from the installed product is not an environment
mismatch.** The `composer.lock` metapackage version and the installed product/CLI version can
legitimately differ (for example metapackage 2.4.7 vs product 2.4.7-p3). Record it as
`versionDivergence: metapackage {X} vs installed {Y}` (informational). The installed version is the
locked `magento/product-enterprise-edition` (or `product-community-edition`) version, never the
metapackage: run `node .github/scripts/assess_tools.mjs installed-version . --cli <bin/magento --version>`.
Exit 0 is `resolved`; `review` (lock and live CLI differ, or both products locked) goes to the human and
neither value is silently chosen. List reconciling the pin as a follow-up for the human. It never goes in `envMismatches` and never makes `status` incomplete or blocks planning.

## Step 4 — Cloud runtime and template (live, not just composer.json)

Cloud package is not hosting evidence. Approved named identity vars only, no broad env dump:
```bash
{containerPrefix} printenv MAGENTO_CLOUD_ENVIRONMENT MAGENTO_CLOUD_PROJECT MAGENTO_CLOUD_APPLICATION_NAME
```
Present named values support runtimeDetected/name/projectId/applicationName; no invented
MAGENTO_CLOUD_ENVIRONMENT_TYPE/MODE.
Branch heuristic: production/master/main → production; staging → staging; other known
branch → integration. Label `cloudEnvironmentType` **inferred**, not live-read authority;
never use a heuristic to waive production safety/attestation.

Absent vars + Cloud edition → `cloudRuntimeDetected: false`, name
`n/a — Cloud edition package, not running on Cloud/Cloud-parity infra`.
Absent vars + non-Cloud edition → false/n/a, not an error.
Present vars + non-Cloud package → mismatch requiring review, not silent precedence.
Read reviewed non-secret `.magento.app.yaml` fields when present: top-level `name:` as
`cloudTemplateName`, PHP `type`, any declared Composer build dependency, and `relationships`.
Map relationships to reviewed service types/versions in `.magento/services.yaml` for Cloud
service planning; keep these project declarations separate from live runtime identity and
local validation-runtime versions. Do not read or emit credential-bearing fields.
Mismatch with live application name goes in `envMismatches`; retain live reported identity.
Reference:
https://experienceleague.adobe.com/en/docs/commerce-cloud-service/user-guide/configure/env/stage/variables-cloud

## Fallback and validity rule

Unverified = unknown, not default/cache. Required unknowns/mismatches → incomplete, block
readiness pending human resolution (`versionDivergence` is informational and excluded). Optional service/Cloud detail may be omitted by narrower
callers, never required identity. Legitimate local Cloud absence is n/a, not creation instruction.

## Output schema

Approved persistence: context/upgrade-state.md Environment detection/Cloud runtime identity,
no independent memory cache:
```text
dockerType: warden | markshust | custom | plain | unknown
containerPrefix: reviewed display prefix or empty for confirmed plain
phpVersion: detected | unknown
magentoVersion: resolved installed | unknown
editionVersion: resolved edition version | unknown
editionType: community | enterprise | cloud | unknown
metapackageVersion: resolved Cloud version | unknown | n/a
versionDivergence: none | "metapackage {X} vs installed {Y}" (informational, never blocks)
mysqlVersion: verified server version | unknown
searchEngine: opensearch | elasticsearch | unknown, with verified version
rabbitMQVersion: detected | unknown
cloudRuntimeDetected: true | false | unknown
cloudEnvironmentName: live name | unknown | n/a
cloudEnvironmentType: production | staging | integration | unknown | n/a (inferred)
cloudProjectId: live | unknown | n/a
cloudApplicationName: live | unknown | n/a
cloudTemplateName: static name | unknown | n/a
envMismatches: [non-secret mismatch summaries]
status: complete | incomplete
```

## No running environment at all (bootstrap case)

Empty/global-only without confirmed host remains incomplete. Human selects environment;
commerce-installation Environment bootstrap needs separate approval, never guessed execution.
After bootstrap begin new verified discovery pass, no repeat listing in original pass.

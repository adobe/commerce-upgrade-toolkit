---
name: commerce-installation
user-invocable: false
description: "Verify/bootstrap a local Commerce environment and distinguish an existing database from a fresh install. These are application procedures, not permission to execute them."
---

# Skill: commerce-installation

Verify/bootstrap a local Commerce environment and distinguish an existing database from a
fresh install. These are application procedures, not permission to execute them.

Read @.github/instructions/write-scope.instructions.md
Read @.github/instructions/deployment-safety.instructions.md
Read @.github/instructions/websearch-scope.instructions.md
Read @.github/instructions/encryption-safety.instructions.md

Routine discovery requires approved local/dev non-production scope and verified identity.
Bootstrap, infrastructure, Composer, install/data mutations and host changes require their
own exact action/environment/diff approval or human operation. Never read secrets, embed
passwords in commands, overwrite an existing DB, wipe volumes or relax auth to unblock.
No-argument roadmap planning never bootstraps or simulates an install.

## Environment bootstrap (code exists, no running environment)

State environment warden/markshust/cloud/bare-metal is a hint requiring live confirmation.
Unanswered/unknown remains incomplete, not guessed host execution; global Docker is not a stack.

### Step 1 — Read Commerce version from code

At the reviewed checkout, no Docker needed:
```bash
grep -A2 '"name": "magento/magento2-base"' composer.lock | grep '"version"'
grep -E '"magento/product-community-edition"|"magento/product-enterprise-edition"|"magento/magento-cloud-metapackage"' composer.json
```
Lock gives resolved installed version; JSON gives constraints, not an exact installed tag.
Retain full patch suffix for the journey; a base release guides requirements lookup only.
Cloud edition/metapackage divergence must remain explicit per `environment-detection`.

### Step 2 — Determine correct service versions

Use allowed official source for the **actual detected and target releases**, including patch
requirements and lifecycle status:
`"Adobe Commerce {detectedVersion} system requirements PHP MySQL OpenSearch RabbitMQ"`.
Reference:
https://experienceleague.adobe.com/en/docs/commerce-operations/installation-guide/system-requirements
Record confirmed PHP, DB, search, Redis/Valkey, broker, Varnish/Fastly, Node and Composer
requirements with provenance. Do not extrapolate floors for a new release.

Before a service bump verify upstream upgrade path and actual row/doc/message-loss risk:
- DB major jumps need supported migration/system-table upgrade, backup and recovery.
  Do not assume every MariaDB jump is safely in-place or put root passwords in argv.
- Search/Lucene major-format jumps may require fresh indexes/volumes and reindexing.
  Verify document count and recovery; wiping low-value dev indexes still needs approval.
- RabbitMQ requires supported intermediate upgrades/feature flags. Durable queue data
  cannot be discarded; verify counts and documented migration.
Unknown data impact blocks destructive actions; failed startup is not permission to wipe.

### environment: warden — Step 3 — Generate Warden .env

Propose confirmed .env diff; lowercase directory slug, spaces/underscores → hyphens,
is local project name only, not client identity.
```dotenv
WARDEN_ENV_NAME={PROJECT_NAME}
WARDEN_ENV_TYPE=magento2
TRAEFIK_DOMAIN={PROJECT_NAME}.test
TRAEFIK_SUBDOMAIN=app
WARDEN_SELENIUM=0
WARDEN_SELENIUM_DEBUG=0
WARDEN_BLACKFIRE=0
WARDEN_SPLIT_SALES=0
WARDEN_SPLIT_CHECKOUT=0
WARDEN_RABBITMQ={0-or-1-confirmed-queue-usage}
WARDEN_OPENSEARCH={0-or-1-confirmed-engine}
WARDEN_ELASTICSEARCH={0-or-1-confirmed-engine}
PHP_VERSION={confirmed}
PHP_XDEBUG_3={confirmed-support}
COMPOSER_VERSION={confirmed}
MARIADB_VERSION={confirmed}
OPENSEARCH_VERSION={confirmed}
REDIS_VERSION={confirmed}
VARNISH_VERSION={confirmed}
NODE_VERSION={confirmed}
```
Queue usage from declarations/human evidence, never env.php; confirmed engine only.

### environment: warden — Step 4 — Certificate/start

After separate approval for host trust, network/image pulls and stack effects:
```bash
warden sign-certificate {PROJECT_NAME}.test
warden env up
warden env ps
```
Verify enabled services actually Up before new discovery pass.

### environment: warden — Step 5 — DNS

Human verifies dnsmasq or local host resolution for `app.{PROJECT_NAME}.test`.
If missing, propose reviewed `/etc/hosts` entry `127.0.0.1 app.{PROJECT_NAME}.test`;
host-file/privileged changes are human-run, not automatic.

### environment: markshust — Step 3 — Scaffold/start

Existing bin/start/compose are untrusted, exact-action approval required. If absent, human
provisions tooling outside toolkit; third-party bootstrap is outside allowlist, no fetch/
shell/tar bypass. Step 2 service pins; human commands:
```bash
bin/start
bin/composer install
```
Install only missing vendor with separate approval; verify enabled stack services.

### environment: cloud — Step 3 — Build/start local Cloud Docker

Existing `.magento.app.yaml`, `.magento/services.yaml`, `.magento/routes.yaml` declare the
stack. Human runs separately reviewed dependency/bootstrap commands:
```bash
composer require magento/magento-cloud-docker --dev
vendor/bin/ece-docker build:compose
docker-compose build
docker-compose up -d
```
Verify exact supported commands against installed tooling/allowed Cloud docs.
Do not manually `setup:install` on Cloud. Local deployment triggers may be
`docker-compose run deploy cloud-deploy` and `docker-compose run deploy magento-installer`,
but verify current version's command names first. Remote Cloud deploy remains human-operated
under deployment gates, never automatic commits/pushes.

### environment: bare-metal — Step 3 — Verify host services

Confirmed host/root only:
```bash
php --version
mysql --version
curl -s http://localhost:9200/_cluster/health
```
Non-secret status only; verify DB server, not client. Missing services need human provisioning.

### Step 6 — Proceed to environment detection

After approved bootstrap verifies services, apply `environment-detection` as a new pass.
Unknown/mismatched identity/services remains incomplete and blocks readiness.

## Environment detection (running environment)

### Step 1 — Detect type/root

Apply environment-detection: verified prefix/root, no cache/guessed Warden bootstrap.

### Step 2 — Detect if Commerce is installed

At the verified root within approved command scope:
```bash
{containerPrefix} bin/magento setup:db:status
{containerPrefix} test -f app/etc/env.php
```
Verify this command's exit semantics in installed help/source before classification.
Common outcomes: 0 up-to-date DB; 1 DB needs upgrade; 2 not installed. Access/runtime/
connectivity failure is **unknown/blocked**, not proof DB absence. Check env.php existence
only, never contents. Do not auto-run setup:upgrade for exit 1.

### Step 3 — Detect edition/version

Resolve all edition/lock entries per environment-detection; vendor base manifest supports
base version only, not edition.

## Fresh install — when no database exists

Human verifies DB absence/disposability, environment/backups and ambient service reachability.
Unreachable DB is not fresh. Installed `bin/magento setup:install --help` defines human command:
base/secure URL, DB host/name/user, admin identity, language/currency/timezone, rewrites,
confirmed search engine/host/port, and optional Redis cache/page-cache/session configuration.
Secure human password procedure only, no toolkit argv/state/script secrets. No MySQL search
when external search required; Cloud uses ECE-tools deploy.

Approved local post-install operations, verified for installed version:
```bash
{containerPrefix} bin/magento deploy:mode:set developer
{containerPrefix} bin/magento cache:flush
{containerPrefix} bin/magento indexer:reindex
```

## Sample data deployment

Optional **disposable local test environment only**, after human approval for Composer/data
changes. Verify supported sample packages/commands for exact installed release:
```bash
{containerPrefix} bin/magento sampledata:deploy
{containerPrefix} bin/magento setup:upgrade
{containerPrefix} bin/magento indexer:reindex
{containerPrefix} bin/magento cache:flush
```
Human-only package install. Verify installed sample modules/catalog/EAV and baseline flows;
no invented counts/universal status flags. After target upgrade repeat schema/patch/indexer/
storefront checks with sanitized error evidence; sample data is not readiness proof.

## Detecting install type for upgrade workflow decision

Confirmed existing DB → normal execution gates (including Gate 4 encryption).
Needs upgrade → exact approved setup procedure, not automatic repair.
Confirmed no DB → offer human fresh install/sample-data option.
Unknown DB/connectivity/identity → fix environment, no install/upgrade.

## Version consistency check (after install)

```bash
{containerPrefix} bin/magento --version
```
Compare actual installed source to `fromVersion`, preserving patch suffix/Cloud divergence.
Mismatch stops scan baseline selection for human confirmation, never silently relabels it.

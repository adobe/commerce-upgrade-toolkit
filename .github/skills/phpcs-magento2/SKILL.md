---
name: phpcs-magento2
user-invocable: false
description: "Magento2 PHPCS coding standards and PHPStan type review, not a separate PHP compatibility scanner. Run installed tooling only in approved environment; auto-fix/baseline changes need exact diff approval and must not suppress new upgrade f..."
---

# Skill: phpcs-magento2

Magento2 PHPCS coding standards and PHPStan type review, not a separate PHP compatibility
scanner. Run installed tooling only in approved environment; auto-fix/baseline changes need
exact diff approval and must not suppress new upgrade failures.

## Commands
```bash
vendor/bin/phpcs --standard=Magento2 app/code/Vendor/Module/
vendor/bin/phpcs --standard=Magento2 --report=checkstyle app/code/ > phpcs-report.xml
vendor/bin/phpcbf --standard=Magento2 app/code/Vendor/Module/
vendor/bin/phpstan analyse app/code/Vendor/Module/ --level=8
```
Scope module/file first; full app/code only when warranted. Review target-PHP assessment
separately per `upgrade-assessment`, not every strict PHPStan type error as compatibility.

## Common findings

DiscouragedFunction → supported variadics/API; XssTemplate → correct-context escaping;
RawQuery → bound/query-builder values, not string SQL; LiteralNamespaces → `::class`;
LineLength → readable wrapping.
PHPStan mixed model/DataObject → native typed interfaces/accessors or validated narrowing.
False-positive suppressions must be narrow, evidence-backed and reviewed, especially XSS.

## PHPStan configuration
```neon
parameters:
    level: 8
    paths:
        - app/code
    bootstrapFiles:
        - vendor/autoload.php
```
Select supported target config and relevant tests/setup paths; no blanket ignore hiding
remediation. Existing reviewed baseline can separate old noise, never certify a clean runtime.

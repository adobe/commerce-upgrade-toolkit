---
name: remediation-order
user-invocable: false
description: "Sequence verified findings by blocking severity and module dependencies; never process quarantined records as accepted fixes. Exact diffs/security/execution approvals still apply."
---

# Skill: remediation-order

Sequence verified findings by blocking severity and module dependencies; never process
quarantined records as accepted fixes. Exact diffs/security/execution approvals still apply.

## Fix sequencing

| Order | Finding | Reason |
|---|---|---|
| 1 CRITICAL | DB_SCHEMA_CHANGES | setup:upgrade blocker |
| 2 CRITICAL | API_CHANGES in Api/service interfaces | Fix stable contract before dependents |
| 3 CRITICAL | Removed DEPRECATED_CLASS | Fatal autoload before DI compile |
| 4 HIGH | PREFERENCE_CONFLICT | Constructor alignment after class removal |
| 5 HIGH | PLUGIN_INTERSECTION | Restore valid target/chain after API changes |
| 6 HIGH | Removed observer/event | Silent business data-flow loss |
| 7 MEDIUM | Template override | Changed output contract |
| 8 MEDIUM | Layout handle/block | Missing UI |
| 9 LOW | Supported deprecation | Future risk only |

Actual business/security impact may elevate UI findings; don't demote fatal checkout breaks.
Within tier: shared framework modules → integrations/external flows → core business →
UI/frontend → admin, using real dependency evidence. Approved reference:
`bin/magento info:dependencies:show-modules Vendor_SharedModule`.
Do not assume this optional command exists or treat a failed inventory as no dependencies.

## Backlog output
```text
#n [SEVERITY] TYPE — Module — relative-file:line — S|M|L
```
S single swap/signature/config; M constructor/template/plugin refactor; L service-contract/
major template/schema work. Relative effort only, not hours or a delivery commitment.

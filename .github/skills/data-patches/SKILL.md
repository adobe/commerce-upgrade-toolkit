---
name: data-patches
user-invocable: false
description: "Forward-migrate data made unreachable by a verified target breaking change, not new-feature setup. Pure schema changes belong to execution Chunk 2. Exact diff/execution approvals apply."
---

# Skill: data-patches (upgrade remediation)

Forward-migrate data made unreachable by a verified target breaking change, not new-feature
setup. Pure schema changes belong to execution Chunk 2. Exact diff/execution approvals apply.

## DataPatchInterface pattern
```php
<?php
namespace Vendor\Module\Setup\Patch\Data;

use Magento\Framework\Setup\Patch\DataPatchInterface;
use Magento\Framework\Setup\ModuleDataSetupInterface;

class MigrateRemovedCoreAttribute implements DataPatchInterface
{
    public function __construct(
        private readonly ModuleDataSetupInterface $moduleDataSetup
    ) {}

    public function apply(): self
    {
        $this->moduleDataSetup->startSetup();
        try {
            // Inject repositories/config writers for the reviewed migration.
        } finally {
            $this->moduleDataSetup->endSetup();
        }
        return $this;
    }

    public static function getDependencies(): array { return []; }
    public function getAliases(): array { return []; }
}
```
Use installed-PHP-supported syntax. Class names globally unique; dependencies list required
predecessors, aliases former class names. Native patch registration prevents normal replay,
but code must have staged idempotency evidence. Repositories/config models for data,
ResourceConnection for schema; no ObjectManager or legacy InstallData/UpgradeData.
Trace exact finding ID in patch docblock. Verify available dry-run/setup flags in installed
help before proposing `bin/magento setup:upgrade`; do not assume universal dry-run support.

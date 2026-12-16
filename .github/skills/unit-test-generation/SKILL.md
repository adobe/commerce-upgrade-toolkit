---
name: unit-test-generation
user-invocable: false
description: "Generate focused regression tests for approved upgrade behavior; match installed PHP/PHPUnit syntax. Test diffs and execution retain application approval gates."
---

# Skill: unit-test-generation

Generate focused regression tests for approved upgrade behavior; match installed PHP/PHPUnit
syntax. Test diffs and execution retain application approval gates.

## Pattern
```php
namespace Vendor\Module\Test\Unit\Model;

use PHPUnit\Framework\TestCase;
use Vendor\Module\Api\EntityRepositoryInterface;
use Vendor\Module\Model\OrderProcessor;
use Psr\Log\LoggerInterface;

class OrderProcessorTest extends TestCase
{
    public function testProcess_withMissingOrder_throwsException(): void
    {
        $repository = $this->createMock(EntityRepositoryInterface::class);
        $repository->method('getById')->willThrowException(
            new \Magento\Framework\Exception\NoSuchEntityException(__('Missing entity'))
        );
        $subject = new OrderProcessor($repository, $this->createMock(LoggerInterface::class));
        $this->expectException(\Magento\Framework\Exception\NoSuchEntityException::class);
        $subject->process(999);
    }
}
```
Also test valid input/result with expected dependency call count/arguments and returned
entity, plus changed boundary cases. Mock constructor collaborators/external DB/HTTP/filesystem
via interfaces; never mock subject, simple value DTOs or stdlib.
Name `test{Method}_{scenario}_{expectedOutcome}`. Parameterize invalid null/empty/negative
cases only when behavior requires them, using installed-version-supported providers.

## Commands
```bash
vendor/bin/phpunit dev/tests/unit/testsuite/Vendor/Module/Test/Unit/Model/OrderProcessorTest.php
vendor/bin/phpunit -c dev/tests/unit/phpunit.xml.dist
vendor/bin/phpunit --coverage-text dev/tests/unit/testsuite/Vendor/
```
Use actual test path/config, smallest affected selector first. Coverage requires existing
Xdebug/PCOV; do not install tooling or claim tests passed without actual results.

---
name: plugin-patterns
user-invocable: false
description: "Intercept supported public non-final/non-static methods; not constructors or final classes. Prefer before/after over preference/around. Constructor config uses DI VirtualType; observers can be cheaper for reactions. Verify target signatu..."
---

# Skill: plugin-patterns

Intercept supported public non-final/non-static methods; not constructors or final classes.
Prefer before/after over preference/around. Constructor config uses DI VirtualType; observers
can be cheaper for reactions. Verify target signature, interception rules and existing chain.

## Before / after / around
```php
public function beforeMethodName(SubjectClass $subject, ArgumentType $arg): ?array
{
    return [$arg]; // null leaves arguments unchanged
}

public function afterMethodName(
    SubjectClass $subject, ReturnType $result, ArgumentType $arg
): ReturnType {
    return $result;
}

public function aroundMethodName(
    SubjectClass $subject, callable $proceed, ArgumentType $arg
): ReturnType {
    return $proceed($arg);
}
```
Match subject argument defaults/nullability/order and result types. After may read original
args; return result. Around must proceed unless intentionally reviewed short-circuiting;
use only justified skip/transaction/cache wrapping, not avoidable overhead.
Do not mutate subject state or assume plugins can make a final class interceptable.

## Declaration / ordering
```xml
<type name="Magento\Catalog\Model\Product">
  <plugin name="vendor_module_product_plugin" type="Vendor\Module\Plugin\ProductPlugin"
          sortOrder="10" disabled="false"/>
</type>
```
Default sortOrder 0; lower/negative first. Set explicit ordering only against a known chain.
Approved `bin/magento dev:di:info 'Magento\Catalog\Model\Product'` supports inspection.
Verify interface/concrete target semantics against installed Commerce rather than blindly
retargeting every interface. Avoid final plugin class; exact diffs/execution retain approval.

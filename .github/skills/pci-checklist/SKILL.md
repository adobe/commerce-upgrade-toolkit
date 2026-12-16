---
name: pci-checklist
user-invocable: false
description: "Review payment plugins/observers, payment-bearing order/quote models, admin views and APIs for cardholder-data exposure. Hosted/tokenized payment reduces scope only when correctly implemented and confirmed by the security reviewer; it is..."
---

# Skill: pci-checklist

Review payment plugins/observers, payment-bearing order/quote models, admin views and APIs
for cardholder-data exposure. Hosted/tokenized payment reduces scope only when correctly
implemented and confirmed by the security reviewer; it is not automatic out-of-scope proof.

## Data boundary

Never store/log full PAN, CVV/CVC, magnetic-stripe data, PIN/PIN block. Native last-four/
brand metadata is not permission to copy sensitive records. Verify permitted retention
against applicable PCI requirements; don't assume expiry or tokens are risk-free.

## Review patterns
```php
echo $block->escapeHtml($payment->getCcLast4());
$this->logger->debug('Payment processed', ['order_id' => $orderId, 'method' => $method]);

protected function _isAllowed(): bool
{
    return $this->_authorization->isAllowed('Vendor_Module::payment_view');
}
```
Never log payment arrays or expose PAN in output. Verify even logging metadata is permitted
and non-PII. Required admin ACL and authenticated scoped API:
```xml
<resource id="Vendor_Module::payment_view" title="View Payment Information"/>
<route url="/V1/vendor/orders/:orderId/payment" method="GET">
  <service class="Vendor\Module\Api\PaymentInfoInterface" method="get"/>
  <resources><resource ref="Magento_Sales::sales"/></resources>
</route>
```
No anonymous payment/order routes; ACL alone also needs ownership/resource checks.
Verify HTTPS `web/secure/use_in_frontend`/`use_in_adminhtml` in production without config
dumps. Payment dependency sequence changes must identify PCI review need.

## Crypto / security gate

EncryptorInterface, payment DI, vault/OAuth/token or env.php-related changes require full
`encryption-safety` (no custom crypto/Encryptor override/key logging) plus PCI review.
Hand PCI/auth findings to `commerce-security-reviewer` before done, including like-for-like
rotation/re-encryption proposals. Key operations/secrets are human-only with exact approval;
this checklist is not certification or authority to execute.

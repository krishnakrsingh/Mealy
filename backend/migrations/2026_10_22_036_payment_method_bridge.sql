-- ---------------------------------------------------------------------------
-- Bridge the legacy `payment_types` table to `payment_methods`.
--
-- The register still loads its tender buttons from `/pos/init`, which reads
-- `payment_types`. The authoritative checkout (`createPosCheckoutDB`) prices
-- payments by `payment_methods.id`, so every legacy row needs a canonical
-- counterpart. `payment_methods.legacy_payment_type_id` (added in 013) points
-- back at the legacy row and is what the checkout uses to translate an id the
-- browser sent from the old endpoint.
--
-- The backfill is idempotent: a legacy row that already has a linked method is
-- skipped, so the migration can be replayed against a database that already
-- has methods created through `payment.service`.
-- ---------------------------------------------------------------------------

INSERT INTO `payment_methods`
  (`tenant_id`, `title`, `code`, `method_type`, `icon`, `is_active`,
   `legacy_payment_type_id`)
SELECT
  pt.`tenant_id`,
  COALESCE(NULLIF(TRIM(pt.`title`), ''), CONCAT('Payment type ', pt.`id`)),
  CONCAT('legacy-', pt.`id`),
  CASE LOWER(TRIM(COALESCE(pt.`title`, '')))
    WHEN 'cash' THEN 'cash'
    WHEN 'card' THEN 'card'
    WHEN 'credit card' THEN 'card'
    WHEN 'debit card' THEN 'card'
    WHEN 'upi' THEN 'upi'
    WHEN 'gpay' THEN 'upi'
    WHEN 'google pay' THEN 'upi'
    WHEN 'phonepe' THEN 'upi'
    WHEN 'paytm' THEN 'upi'
    WHEN 'netbanking' THEN 'netbanking'
    WHEN 'net banking' THEN 'netbanking'
    WHEN 'wallet' THEN 'wallet'
    WHEN 'gift card' THEN 'gift_card'
    WHEN 'gift_card' THEN 'gift_card'
    WHEN 'credit' THEN 'credit'
    WHEN 'online' THEN 'online'
    WHEN 'aggregator' THEN 'aggregator'
    ELSE 'other'
  END,
  pt.`icon`,
  COALESCE(pt.`is_active`, 1),
  pt.`id`
FROM `payment_types` pt
LEFT JOIN `payment_methods` pm
  ON pm.`tenant_id` = pt.`tenant_id`
 AND pm.`legacy_payment_type_id` = pt.`id`
WHERE pt.`tenant_id` IS NOT NULL
  AND pm.`id` IS NULL;

-- One canonical method per legacy row. NULLs are allowed by MySQL unique keys,
-- so methods created through `payment.service` (which have no legacy link) are
-- unaffected.
ALTER TABLE `payment_methods`
  ADD UNIQUE KEY `uq_payment_method_legacy` (`tenant_id`, `legacy_payment_type_id`);

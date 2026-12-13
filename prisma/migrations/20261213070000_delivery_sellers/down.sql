-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- Reverses 20261213070000_delivery_sellers.
REVOKE ALL ON TABLE "delivery"."seller_profiles" FROM "drive_app";
DROP TABLE "delivery"."seller_profiles";

DROP INDEX "delivery"."activity_market_id_delivery_id_credit_requested_key";

DROP INDEX "delivery"."deliveries_market_id_seller_key_created_at_idx";
ALTER TABLE "delivery"."deliveries" DROP COLUMN "seller_key";

ALTER TABLE "delivery"."deliveries"
  DROP CONSTRAINT "deliveries_checkout_fee_amount_check",
  DROP COLUMN "checkout_fee_amount";

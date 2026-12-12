-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- Reverses 20261213040000_delivery_admin_operations.
REVOKE ALL ON TABLE "delivery"."activity" FROM "drive_app";
REVOKE ALL ON TABLE "delivery"."number_counters" FROM "drive_app";
REVOKE UPDATE ("dropoff", "attempt") ON TABLE "delivery"."deliveries" FROM "drive_app";

DROP TABLE "delivery"."activity";

DROP INDEX "delivery"."deliveries_market_id_window_start_idx";
DROP INDEX "delivery"."deliveries_market_id_created_at_idx";
ALTER TABLE "delivery"."deliveries"
  DROP COLUMN "seller_name",
  DROP COLUMN "dropoff_phone_digits",
  DROP COLUMN "search_text";

DROP INDEX "delivery"."deliveries_market_id_tenant_id_number_key";
ALTER TABLE "delivery"."deliveries"
  DROP CONSTRAINT "deliveries_number_check",
  DROP CONSTRAINT "deliveries_attempt_check",
  DROP COLUMN "attempt",
  DROP COLUMN "number";

DROP TABLE "delivery"."number_counters";

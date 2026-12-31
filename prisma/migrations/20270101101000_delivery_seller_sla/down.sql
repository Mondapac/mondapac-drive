-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- Reverses 20270101101000_delivery_seller_sla.
REVOKE UPDATE ("ready_at", "pickup_cold_breach_at") ON TABLE "delivery"."deliveries" FROM "drive_app";

ALTER TABLE "delivery"."deliveries"
  DROP CONSTRAINT "deliveries_ready_by_check",
  DROP CONSTRAINT "deliveries_prep_minutes_check",
  DROP COLUMN "pickup_cold_breach_at",
  DROP COLUMN "ready_at",
  DROP COLUMN "ready_by",
  DROP COLUMN "prep_minutes";

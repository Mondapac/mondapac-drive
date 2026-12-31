-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- Package 101 (seller SLA and the order-ready signal), delivery part. Beside the delivery, never
-- part of its version or history:
-- - prep_minutes: the prep time promised at booking (or the Market's default), minutes;
-- - ready_by: when the order is expected ready (created_at + prep_minutes), written at insert;
-- - ready_at: when the seller said the order is ready, written once (the update keeps it when set);
-- - pickup_cold_breach_at: the first pickup reading over the cold-chain limit, written once.
ALTER TABLE "delivery"."deliveries"
  ADD COLUMN "prep_minutes" INTEGER,
  ADD COLUMN "ready_by" TIMESTAMPTZ(6),
  ADD COLUMN "ready_at" TIMESTAMPTZ(6),
  ADD COLUMN "pickup_cold_breach_at" TIMESTAMPTZ(6),
  ADD CONSTRAINT "deliveries_prep_minutes_check" CHECK ("prep_minutes" IS NULL OR "prep_minutes" BETWEEN 0 AND 240),
  ADD CONSTRAINT "deliveries_ready_by_check" CHECK (("ready_by" IS NULL) = ("prep_minutes" IS NULL));

-- Grants (database-designer): the API writes the two one-time instants; prep and ready_by are
-- written at insert only (covered by the table's INSERT grant).
GRANT UPDATE ("ready_at", "pickup_cold_breach_at") ON TABLE "delivery"."deliveries" TO "drive_app";

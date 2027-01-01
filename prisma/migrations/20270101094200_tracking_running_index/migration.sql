-- The geofence sweep (package 94) reads the running deliveries every few seconds. CONCURRENTLY
-- cannot run in a transaction, so this is the file's only statement. Partial indexes are not in
-- prisma/schema.
CREATE INDEX CONCURRENTLY IF NOT EXISTS "tracked_deliveries_market_id_delivery_id_running_idx"
  ON "tracking"."tracked_deliveries" ("market_id", "delivery_id")
  WHERE "ended_at" IS NULL AND "courier_id" IS NOT NULL
    AND "status" IN ('ASSIGNED', 'AT_PICKUP', 'PICKED_UP', 'AT_DROPOFF');

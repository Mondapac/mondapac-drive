-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- Reverses 20261213050000_dispatch_routes. Fails while a route exists: data is never dropped by
-- a down migration. The planner facts on waiting jobs are planning copies of delivery data and
-- go with their columns.
DO $refuse$
BEGIN
  IF EXISTS (SELECT FROM "dispatch"."routes") THEN
    RAISE EXCEPTION 'dispatch holds routes; the down migration does not drop them';
  END IF;
END
$refuse$;

REVOKE UPDATE ("dropoff_lat", "dropoff_lng", "state", "delivery_version", "pickup_seq", "dropoff_seq") ON TABLE "dispatch"."route_stops" FROM "drive_app";
REVOKE SELECT, INSERT, DELETE ON TABLE "dispatch"."route_stops" FROM "drive_app";
REVOKE UPDATE ("vehicle", "courier_id", "status", "released_at", "started_at", "done_at", "version") ON TABLE "dispatch"."routes" FROM "drive_app";
REVOKE SELECT, INSERT, DELETE ON TABLE "dispatch"."routes" FROM "drive_app";
REVOKE UPDATE ("window_start", "window_end", "plan_dropoff_lat", "plan_dropoff_lng", "route_id") ON TABLE "dispatch"."jobs" FROM "drive_app";
DROP TABLE "dispatch"."route_stops";
DROP TABLE "dispatch"."routes";
DROP INDEX "dispatch"."jobs_market_id_status_window_start_idx";
ALTER TABLE "dispatch"."jobs"
  DROP CONSTRAINT "jobs_route_check",
  DROP CONSTRAINT "jobs_plan_check";
ALTER TABLE "dispatch"."jobs"
  DROP COLUMN "route_id",
  DROP COLUMN "plan_dropoff_lng",
  DROP COLUMN "plan_dropoff_lat",
  DROP COLUMN "window_end",
  DROP COLUMN "window_start";

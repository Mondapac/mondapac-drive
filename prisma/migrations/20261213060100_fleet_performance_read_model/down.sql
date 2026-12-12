-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- Reverses 20261213060100_fleet_performance_read_model. Fails while a row exists: data is never
-- dropped by a down migration.
DO $refuse$
BEGIN
  IF EXISTS (SELECT FROM "fleet"."delivery_activity")
    OR EXISTS (SELECT FROM "fleet"."offer_activity")
    OR EXISTS (SELECT FROM "fleet"."demand_hours") THEN
    RAISE EXCEPTION 'fleet holds performance data; the down migration does not drop it';
  END IF;
END
$refuse$;

REVOKE UPDATE ("bookings") ON TABLE "fleet"."demand_hours" FROM "drive_app";
REVOKE SELECT, INSERT, DELETE ON TABLE "fleet"."demand_hours" FROM "drive_app";
REVOKE UPDATE ("sent_at", "outcome", "outcome_at") ON TABLE "fleet"."offer_activity" FROM "drive_app";
REVOKE SELECT, INSERT, DELETE ON TABLE "fleet"."offer_activity" FROM "drive_app";
REVOKE UPDATE ("courier_account_id", "assigned_at", "picked_up_at", "delivered_at", "failed_at", "promised_end", "pickup_seconds", "drop_seconds", "on_time", "status_version", "revision") ON TABLE "fleet"."delivery_activity" FROM "drive_app";
REVOKE SELECT, INSERT, DELETE ON TABLE "fleet"."delivery_activity" FROM "drive_app";
DROP TABLE "fleet"."demand_hours";
DROP TABLE "fleet"."offer_activity";
DROP TABLE "fleet"."delivery_activity";

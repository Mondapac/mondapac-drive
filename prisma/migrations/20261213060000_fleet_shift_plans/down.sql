-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- Reverses 20261213060000_fleet_shift_plans. Fails while a plan exists: data is never dropped by a
-- down migration.
DO $refuse$
BEGIN
  IF EXISTS (SELECT FROM "fleet"."planned_shifts") OR EXISTS (SELECT FROM "fleet"."shift_plan_weeks") THEN
    RAISE EXCEPTION 'fleet holds shift plans; the down migration does not drop them';
  END IF;
END
$refuse$;

REVOKE UPDATE ("published_at", "changed_at", "dirty", "snapshot") ON TABLE "fleet"."shift_plan_weeks" FROM "drive_app";
REVOKE SELECT, INSERT ON TABLE "fleet"."shift_plan_weeks" FROM "drive_app";
REVOKE UPDATE ("start_minute", "minutes", "service_area_code", "vehicle_id", "version") ON TABLE "fleet"."planned_shifts" FROM "drive_app";
REVOKE SELECT, INSERT, DELETE ON TABLE "fleet"."planned_shifts" FROM "drive_app";
DROP TABLE "fleet"."shift_plan_weeks";
DROP TABLE "fleet"."planned_shifts";

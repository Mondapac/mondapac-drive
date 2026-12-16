-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- Reverses 20261216100000_dispatch_smart. Fails while a job holds a direct assignment (the old
-- check refuses it) or a pause exists: data is never dropped by a down migration. Suggestions,
-- ETAs and holds are working copies and go with their columns.
DO $refuse$
BEGIN
  IF EXISTS (SELECT FROM "dispatch"."jobs" WHERE "assignment_method" = 'direct') THEN
    RAISE EXCEPTION 'dispatch holds direct assignments; the down migration does not rewrite them';
  END IF;
  IF EXISTS (SELECT FROM "dispatch"."pauses") THEN
    RAISE EXCEPTION 'dispatch holds pauses; the down migration does not drop them';
  END IF;
  IF EXISTS (SELECT FROM "dispatch"."jobs" WHERE "boost_percent" IS NOT NULL)
    OR EXISTS (SELECT FROM "dispatch"."offers" WHERE "boost_percent" IS NOT NULL) THEN
    RAISE EXCEPTION 'dispatch holds pay boosts; the down migration does not drop them';
  END IF;
END
$refuse$;

REVOKE SELECT, INSERT, DELETE ON TABLE "dispatch"."courier_holds" FROM "drive_app";
REVOKE UPDATE ("ended_by", "ended_at") ON TABLE "dispatch"."pauses" FROM "drive_app";
REVOKE SELECT, INSERT ON TABLE "dispatch"."pauses" FROM "drive_app";
REVOKE UPDATE ("manual_only", "suggestion_kind", "suggestion", "released_courier_id", "assigned_eta_seconds", "boost_percent", "boost_cap_minor") ON TABLE "dispatch"."jobs" FROM "drive_app";
DROP TABLE "dispatch"."courier_holds";
DROP TABLE "dispatch"."pauses";
DROP INDEX "dispatch"."jobs_market_id_status_service_area_code_idx";
ALTER TABLE "dispatch"."offers"
  DROP CONSTRAINT "offers_boost_check",
  DROP CONSTRAINT "offers_eta_seconds_check";
ALTER TABLE "dispatch"."offers"
  DROP COLUMN "boost_cap_minor",
  DROP COLUMN "boost_percent",
  DROP COLUMN "eta_seconds";
ALTER TABLE "dispatch"."jobs"
  DROP CONSTRAINT "jobs_assignment_extras_check",
  DROP CONSTRAINT "jobs_assisted_parked_check",
  DROP CONSTRAINT "jobs_suggestion_check",
  DROP CONSTRAINT "jobs_assignment_check",
  ADD CONSTRAINT "jobs_assignment_check" CHECK (
    ("status" IN ('ASSIGNED', 'COLLECTED') AND "assigned_courier_id" IS NOT NULL
      AND "assigned_vehicle" IS NOT NULL AND "assignment_method" IN ('offer', 'manual')
      AND "assigned_at" IS NOT NULL)
    OR ("status" <> 'ASSIGNED' AND "assigned_courier_id" IS NULL AND "assigned_vehicle" IS NULL
      AND "assignment_method" IS NULL AND "assigned_at" IS NULL)
  );
ALTER TABLE "dispatch"."jobs"
  DROP COLUMN "boost_cap_minor",
  DROP COLUMN "boost_percent",
  DROP COLUMN "assigned_eta_seconds",
  DROP COLUMN "released_courier_id",
  DROP COLUMN "suggestion",
  DROP COLUMN "suggestion_kind",
  DROP COLUMN "manual_only";

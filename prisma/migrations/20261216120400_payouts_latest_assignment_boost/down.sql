-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- Reverses 20261216120400_payouts_latest_assignment_boost. Fails while an assignment without a
-- boost is recorded, or a courier has two assignments of one delivery: the old key and columns
-- cannot hold them, and data is never dropped by a down migration.
DO $refuse$
BEGIN
  IF EXISTS (SELECT FROM "payouts"."assignment_boosts" WHERE "percent" IS NULL)
    OR EXISTS (
      SELECT FROM "payouts"."assignment_boosts"
       GROUP BY "market_id", "delivery_id", "courier_id" HAVING count(*) > 1
    ) THEN
    RAISE EXCEPTION 'payouts holds assignments the old table cannot hold; the down migration keeps them';
  END IF;
END
$refuse$;

ALTER TABLE "payouts"."assignment_boosts"
  DROP CONSTRAINT "assignment_boosts_version_check",
  DROP CONSTRAINT "assignment_boosts_boost_check",
  DROP CONSTRAINT "assignment_boosts_pkey",
  ADD CONSTRAINT "assignment_boosts_pkey" PRIMARY KEY ("market_id","delivery_id","courier_id"),
  ALTER COLUMN "percent" SET NOT NULL,
  ALTER COLUMN "cap_minor" SET NOT NULL,
  DROP COLUMN "assignment_version",
  DROP COLUMN "assigned_at";

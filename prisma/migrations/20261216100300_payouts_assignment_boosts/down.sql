-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- Reverses 20261216100300_payouts_assignment_boosts. Fails while a boost is recorded: data is
-- never dropped by a down migration.
DO $refuse$
BEGIN
  IF EXISTS (SELECT FROM "payouts"."assignment_boosts") THEN
    RAISE EXCEPTION 'payouts holds assignment boosts; the down migration does not drop them';
  END IF;
END
$refuse$;

REVOKE ALL ON TABLE "payouts"."assignment_boosts" FROM "drive_app";
DROP TABLE "payouts"."assignment_boosts";

-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- Reverses 20270101099000_integrity. Fails while a row exists: data is never dropped by a down
-- migration.
DO $refuse$
BEGIN
  IF EXISTS (SELECT FROM "integrity"."signals")
    OR EXISTS (SELECT FROM "integrity"."cases")
    OR EXISTS (SELECT FROM "integrity"."observations")
    OR EXISTS (SELECT FROM "integrity"."inbox") THEN
    RAISE EXCEPTION 'integrity holds review data; the down migration does not drop it';
  END IF;
END
$refuse$;

REVOKE ALL ON TABLE "integrity"."inbox" FROM "drive_app";
REVOKE ALL ON TABLE "integrity"."observations" FROM "drive_app";
REVOKE ALL ON TABLE "integrity"."cases" FROM "drive_app";
REVOKE ALL ON TABLE "integrity"."signals" FROM "drive_app";
REVOKE USAGE ON SCHEMA "integrity" FROM "drive_app";
DROP TABLE "integrity"."inbox";
DROP TABLE "integrity"."observations";
DROP TABLE "integrity"."cases";
DROP TABLE "integrity"."signals";
DROP SCHEMA "integrity";

-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- Reverses 20261213110000_reporting_read_model. Fails while a row exists: data is never dropped
-- by a down migration.
DO $refuse$
BEGIN
  IF EXISTS (SELECT FROM "reporting"."delivery_facts")
    OR EXISTS (SELECT FROM "reporting"."dispatch_facts")
    OR EXISTS (SELECT FROM "reporting"."courier_costs")
    OR EXISTS (SELECT FROM "reporting"."inbox") THEN
    RAISE EXCEPTION 'reporting holds report data; the down migration does not drop it';
  END IF;
END
$refuse$;

REVOKE ALL ON TABLE "reporting"."inbox" FROM "drive_app";
REVOKE ALL ON TABLE "reporting"."courier_costs" FROM "drive_app";
REVOKE ALL ON TABLE "reporting"."dispatch_facts" FROM "drive_app";
REVOKE ALL ON TABLE "reporting"."delivery_facts" FROM "drive_app";
REVOKE USAGE ON SCHEMA "reporting" FROM "drive_app";
DROP TABLE "reporting"."inbox";
DROP TABLE "reporting"."courier_costs";
DROP TABLE "reporting"."dispatch_facts";
DROP TABLE "reporting"."delivery_facts";
DROP SCHEMA "reporting";

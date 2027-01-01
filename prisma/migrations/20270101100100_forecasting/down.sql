-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- Reverses 20270101100100_forecasting. Fails while a row exists: data is never dropped by a
-- down migration.
DO $refuse$
BEGIN
  IF EXISTS (SELECT FROM "forecasting"."demand")
    OR EXISTS (SELECT FROM "forecasting"."snapshots")
    OR EXISTS (SELECT FROM "forecasting"."open_shifts")
    OR EXISTS (SELECT FROM "forecasting"."open_shift_claims")
    OR EXISTS (SELECT FROM "forecasting"."inbox") THEN
    RAISE EXCEPTION 'forecasting holds data; the down migration does not drop it';
  END IF;
END
$refuse$;

REVOKE ALL ON TABLE "forecasting"."inbox" FROM "drive_app";
REVOKE ALL ON TABLE "forecasting"."open_shift_claims" FROM "drive_app";
REVOKE ALL ON TABLE "forecasting"."open_shifts" FROM "drive_app";
REVOKE ALL ON TABLE "forecasting"."snapshots" FROM "drive_app";
REVOKE ALL ON TABLE "forecasting"."demand" FROM "drive_app";
REVOKE USAGE ON SCHEMA "forecasting" FROM "drive_app";
DROP TABLE "forecasting"."inbox";
DROP TABLE "forecasting"."open_shift_claims";
DROP TABLE "forecasting"."open_shifts";
DROP TABLE "forecasting"."snapshots";
DROP TABLE "forecasting"."demand";
DROP SCHEMA "forecasting";

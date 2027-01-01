-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- Reverses 20270101109810_forecasting_tiers_outbox. Fails while a row exists: data is never
-- dropped by a down migration.
DO $refuse$
BEGIN
  IF EXISTS (SELECT FROM "forecasting"."courier_tiers") OR EXISTS (SELECT FROM "forecasting"."outbox") THEN
    RAISE EXCEPTION 'forecasting holds tier or outbox data; the down migration does not drop it';
  END IF;
END
$refuse$;

REVOKE ALL ON TABLE "forecasting"."outbox" FROM "drive_app";
REVOKE ALL ON TABLE "forecasting"."courier_tiers" FROM "drive_app";
DROP TABLE "forecasting"."outbox";
DROP TABLE "forecasting"."courier_tiers";

-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- Reverses 20261207054000_tracking_recipient_page. Fails while a delivery holds a reference or
-- a courier name, which is right: data is never dropped by a down migration.
DO $refuse$
BEGIN
  IF EXISTS (
    SELECT FROM "tracking"."tracked_deliveries"
    WHERE "reference" IS NOT NULL OR "courier_first_name" IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'tracking holds recipient page data; the down migration does not drop it';
  END IF;
END
$refuse$;

REVOKE UPDATE ("courier_first_name") ON TABLE "tracking"."tracked_deliveries" FROM "drive_app";
ALTER TABLE "tracking"."tracked_deliveries" DROP CONSTRAINT "tracked_deliveries_courier_first_name_check";
ALTER TABLE "tracking"."tracked_deliveries" DROP COLUMN "courier_first_name";
ALTER TABLE "tracking"."tracked_deliveries" DROP COLUMN "reference";

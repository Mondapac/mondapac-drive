-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- Reverses 20261213060200_fleet_courier_actions. Fails while a message or a forced-offline mark
-- exists: data is never dropped by a down migration.
DO $refuse$
BEGIN
  IF EXISTS (SELECT FROM "fleet"."courier_messages")
    OR EXISTS (SELECT FROM "fleet"."couriers" WHERE "forced_offline_at" IS NOT NULL) THEN
    RAISE EXCEPTION 'fleet holds courier messages or forced-offline marks; the down migration does not drop them';
  END IF;
END
$refuse$;

REVOKE SELECT, INSERT, DELETE ON TABLE "fleet"."courier_messages" FROM "drive_app";
REVOKE UPDATE ("forced_offline_reason", "forced_offline_at") ON TABLE "fleet"."couriers" FROM "drive_app";
DROP TABLE "fleet"."courier_messages";
ALTER TABLE "fleet"."couriers" DROP CONSTRAINT "couriers_forced_offline_check";
ALTER TABLE "fleet"."couriers" DROP COLUMN "forced_offline_at", DROP COLUMN "forced_offline_reason";

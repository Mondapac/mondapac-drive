-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- Reverses 20270101090000_communications. Fails while a message, call, report or relay exists:
-- data is never dropped by a down migration.
DO $refuse$
BEGIN
  IF EXISTS (SELECT FROM "communications"."messages")
    OR EXISTS (SELECT FROM "communications"."calls")
    OR EXISTS (SELECT FROM "communications"."reports")
    OR EXISTS (SELECT FROM "communications"."relays")
    OR EXISTS (SELECT FROM "communications"."sessions")
    OR EXISTS (SELECT FROM "communications"."inbox") THEN
    RAISE EXCEPTION 'communications holds data; the down migration does not drop it';
  END IF;
END
$refuse$;

REVOKE ALL ON TABLE "communications"."inbox" FROM "drive_app";
REVOKE ALL ON TABLE "communications"."relays" FROM "drive_app";
REVOKE ALL ON TABLE "communications"."reports" FROM "drive_app";
REVOKE ALL ON TABLE "communications"."calls" FROM "drive_app";
REVOKE ALL ON TABLE "communications"."messages" FROM "drive_app";
REVOKE ALL ON TABLE "communications"."sessions" FROM "drive_app";
REVOKE USAGE ON SCHEMA "communications" FROM "drive_app";
DROP TABLE "communications"."inbox";
DROP TABLE "communications"."relays";
DROP TABLE "communications"."reports";
DROP TABLE "communications"."calls";
DROP TABLE "communications"."messages";
DROP TABLE "communications"."sessions";
DROP SCHEMA "communications";

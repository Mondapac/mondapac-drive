-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- Reverses 20270101098000_incentives. Fails while a row exists: data is never dropped by a down
-- migration.
DO $refuse$
BEGIN
  IF EXISTS (SELECT FROM "incentives"."inbox")
    OR EXISTS (SELECT FROM "incentives"."outbox")
    OR EXISTS (SELECT FROM "incentives"."courier_tiers")
    OR EXISTS (SELECT FROM "incentives"."bookings")
    OR EXISTS (SELECT FROM "incentives"."online_sessions")
    OR EXISTS (SELECT FROM "incentives"."deliveries")
    OR EXISTS (SELECT FROM "incentives"."awards")
    OR EXISTS (SELECT FROM "incentives"."campaigns") THEN
    RAISE EXCEPTION 'incentives holds data; the down migration does not drop it';
  END IF;
END
$refuse$;

REVOKE ALL ON TABLE "incentives"."inbox" FROM "drive_app";
REVOKE ALL ON TABLE "incentives"."outbox" FROM "drive_app";
REVOKE ALL ON TABLE "incentives"."courier_tiers" FROM "drive_app";
REVOKE ALL ON TABLE "incentives"."bookings" FROM "drive_app";
REVOKE ALL ON TABLE "incentives"."online_sessions" FROM "drive_app";
REVOKE ALL ON TABLE "incentives"."deliveries" FROM "drive_app";
REVOKE ALL ON TABLE "incentives"."awards" FROM "drive_app";
REVOKE ALL ON TABLE "incentives"."campaigns" FROM "drive_app";
REVOKE USAGE ON SCHEMA "incentives" FROM "drive_app";
DROP TABLE "incentives"."inbox";
DROP TABLE "incentives"."outbox";
DROP TABLE "incentives"."courier_tiers";
DROP TABLE "incentives"."bookings";
DROP TABLE "incentives"."online_sessions";
DROP TABLE "incentives"."deliveries";
DROP TABLE "incentives"."awards";
DROP TABLE "incentives"."campaigns";
DROP SCHEMA "incentives";

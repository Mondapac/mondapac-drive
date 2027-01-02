-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- Reverses 20270101092000_incidents_core: the grants, then the tables with their CHECKs and
-- indexes, then the schema.
REVOKE ALL ON TABLE "incidents"."inbox" FROM "drive_app";
REVOKE ALL ON TABLE "incidents"."outbox" FROM "drive_app";
REVOKE ALL ON TABLE "incidents"."activity" FROM "drive_app";
REVOKE ALL ON TABLE "incidents"."evidence" FROM "drive_app";
REVOKE ALL ON TABLE "incidents"."incidents" FROM "drive_app";
REVOKE USAGE ON SCHEMA "incidents" FROM "drive_app";
DROP TABLE "incidents"."inbox";
DROP TABLE "incidents"."outbox";
DROP TABLE "incidents"."activity";
DROP TABLE "incidents"."evidence";
DROP TABLE "incidents"."incidents";
DROP SCHEMA "incidents";

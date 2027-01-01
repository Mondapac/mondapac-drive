-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- Reverses 20270101095000_feedback_core: the grants, then the tables with their CHECKs and
-- indexes, then the schema.
REVOKE ALL ON TABLE "feedback"."outbox" FROM "drive_app";
REVOKE ALL ON TABLE "feedback"."tips" FROM "drive_app";
REVOKE ALL ON TABLE "feedback"."requests" FROM "drive_app";
REVOKE ALL ON TABLE "feedback"."problems" FROM "drive_app";
REVOKE ALL ON TABLE "feedback"."ratings" FROM "drive_app";
REVOKE ALL ON TABLE "feedback"."preferences" FROM "drive_app";
REVOKE USAGE ON SCHEMA "feedback" FROM "drive_app";
DROP TABLE "feedback"."outbox";
DROP TABLE "feedback"."tips";
DROP TABLE "feedback"."requests";
DROP TABLE "feedback"."problems";
DROP TABLE "feedback"."ratings";
DROP TABLE "feedback"."preferences";
DROP SCHEMA "feedback";

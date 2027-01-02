-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- Reverses 20270101091000_safety_core: the grants, then the tables, then the schema.
REVOKE ALL ON TABLE "safety"."positions" FROM "drive_app";
REVOKE ALL ON TABLE "safety"."contacts" FROM "drive_app";
REVOKE ALL ON TABLE "safety"."zones" FROM "drive_app";
REVOKE ALL ON TABLE "safety"."reports" FROM "drive_app";
REVOKE ALL ON TABLE "safety"."check_ins" FROM "drive_app";
REVOKE ALL ON TABLE "safety"."alerts" FROM "drive_app";
REVOKE USAGE ON SCHEMA "safety" FROM "drive_app";
DROP TABLE "safety"."positions";
DROP TABLE "safety"."contacts";
DROP TABLE "safety"."zones";
DROP TABLE "safety"."reports";
DROP TABLE "safety"."check_ins";
DROP TABLE "safety"."alerts";
DROP SCHEMA "safety";

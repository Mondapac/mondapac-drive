-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- Reverses 20261213090000_settings_changes: the grants, then the table with its CHECKs and
-- indexes, then the schema.
REVOKE ALL ON TABLE "settings"."changes" FROM "drive_app";
REVOKE USAGE ON SCHEMA "settings" FROM "drive_app";
DROP TABLE "settings"."changes";
DROP SCHEMA "settings";

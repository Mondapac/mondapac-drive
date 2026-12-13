-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- Reverses 20261213070100_billing_core: the grants, then the tables with their CHECKs and
-- indexes, then the schema.
REVOKE ALL ON TABLE "billing"."inbox" FROM "drive_app";
REVOKE ALL ON TABLE "billing"."outbox" FROM "drive_app";
REVOKE ALL ON TABLE "billing"."statements" FROM "drive_app";
REVOKE ALL ON TABLE "billing"."fee_lines" FROM "drive_app";
REVOKE USAGE ON SCHEMA "billing" FROM "drive_app";
DROP TRIGGER "statements_issued_immutable" ON "billing"."statements";
DROP TRIGGER "fee_lines_taken_immutable" ON "billing"."fee_lines";
DROP FUNCTION "billing"."statements_refuse_issued_change"();
DROP FUNCTION "billing"."fee_lines_refuse_taken_change"();
DROP TABLE "billing"."inbox";
DROP TABLE "billing"."outbox";
DROP TABLE "billing"."statements";
DROP TABLE "billing"."fee_lines";
DROP SCHEMA "billing";

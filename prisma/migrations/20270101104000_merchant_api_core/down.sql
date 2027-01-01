-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- Reverses 20270101104000_merchant_api_core: the grants, then the tables with their CHECKs and
-- indexes, then the schema.
REVOKE ALL ON TABLE "merchant_api"."idempotency_keys" FROM "drive_app";
REVOKE ALL ON TABLE "merchant_api"."key_profiles" FROM "drive_app";
REVOKE USAGE ON SCHEMA "merchant_api" FROM "drive_app";
DROP TABLE "merchant_api"."idempotency_keys";
DROP TABLE "merchant_api"."key_profiles";
DROP SCHEMA "merchant_api";

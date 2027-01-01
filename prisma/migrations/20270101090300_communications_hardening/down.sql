-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- Reverses 20270101090300_communications_hardening. The wrong-code counts matter for a minute
-- and the provider ids for a webhook's retries, so both go with their table and column.
REVOKE ALL ON TABLE "communications"."code_failures" FROM "drive_app";
DROP TABLE "communications"."code_failures";
REVOKE UPDATE ("provider_call_id") ON TABLE "communications"."calls" FROM "drive_app";
DROP INDEX "communications"."calls_market_id_provider_call_id_key";
ALTER TABLE "communications"."calls" DROP COLUMN "provider_call_id";

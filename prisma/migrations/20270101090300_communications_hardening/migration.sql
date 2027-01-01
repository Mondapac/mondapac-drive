-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- Security review of handoff 90: each phone call's provider id (a repeated webhook changes
-- nothing) and the wrong call codes typed on a pool number (its budget against guessing).

ALTER TABLE "communications"."calls" ADD COLUMN "provider_call_id" VARCHAR(64);
CREATE UNIQUE INDEX "calls_market_id_provider_call_id_key" ON "communications"."calls"("market_id", "provider_call_id");
GRANT UPDATE ("provider_call_id") ON TABLE "communications"."calls" TO "drive_app";

CREATE TABLE "communications"."code_failures" (
    "id" UUID NOT NULL,
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "pool_number" VARCHAR(16) NOT NULL,
    "failed_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "code_failures_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "code_failures_market_id_pool_number_failed_at_idx" ON "communications"."code_failures"("market_id", "pool_number", "failed_at");

ALTER TABLE "communications"."code_failures"
  ADD CONSTRAINT "code_failures_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "code_failures_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$');

GRANT SELECT, INSERT, DELETE ON TABLE "communications"."code_failures" TO "drive_app";

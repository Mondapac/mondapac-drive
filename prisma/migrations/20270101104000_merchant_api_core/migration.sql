-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- The public merchant API v1 (package 104): the profiles of merchant API keys (scopes and
-- request limit) and the idempotency keys of unsafe requests with their first answer.

-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "merchant_api";

-- CreateTable
CREATE TABLE "merchant_api"."key_profiles" (
    "id" UUID NOT NULL,
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "key_id" UUID NOT NULL,
    "merchant_id" UUID NOT NULL,
    "scopes" VARCHAR(32)[],
    "requests_per_minute" INTEGER,
    "updated_by" VARCHAR(64) NOT NULL,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "key_profiles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "merchant_api"."idempotency_keys" (
    "id" UUID NOT NULL,
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "merchant_id" UUID NOT NULL,
    "key" VARCHAR(255) NOT NULL,
    "fingerprint" CHAR(64) NOT NULL,
    "answer_status" SMALLINT,
    "answer_body" JSONB,
    "created_at" TIMESTAMPTZ(6) NOT NULL,
    "expires_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "idempotency_keys_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "key_profiles_market_id_merchant_id_idx" ON "merchant_api"."key_profiles"("market_id", "merchant_id");

-- CreateIndex
CREATE UNIQUE INDEX "key_profiles_market_id_key_id_key" ON "merchant_api"."key_profiles"("market_id", "key_id");

-- CreateIndex
CREATE INDEX "idempotency_keys_market_id_expires_at_idx" ON "merchant_api"."idempotency_keys"("market_id", "expires_at");

-- CreateIndex
CREATE UNIQUE INDEX "idempotency_keys_market_id_merchant_id_key_key" ON "merchant_api"."idempotency_keys"("market_id", "merchant_id", "key");

-- Hand-written CHECKs (Prisma cannot express them). Scopes are the domain's closed list.
ALTER TABLE "merchant_api"."key_profiles"
  ADD CONSTRAINT "key_profiles_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "key_profiles_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "key_profiles_scopes_check" CHECK (
    "scopes" IS NOT NULL
    AND cardinality("scopes") BETWEEN 1 AND 16
    AND "scopes" <@ ARRAY['quotes:write', 'deliveries:read', 'deliveries:write', 'webhooks:read', 'webhooks:write']::VARCHAR(32)[]
  ),
  ADD CONSTRAINT "key_profiles_requests_per_minute_check" CHECK ("requests_per_minute" IS NULL OR "requests_per_minute" BETWEEN 1 AND 10000);

ALTER TABLE "merchant_api"."idempotency_keys"
  ADD CONSTRAINT "idempotency_keys_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "idempotency_keys_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "idempotency_keys_key_check" CHECK ("key" ~ '^[!-~]{1,255}$'),
  ADD CONSTRAINT "idempotency_keys_fingerprint_check" CHECK ("fingerprint" ~ '^[0-9a-f]{64}$'),
  ADD CONSTRAINT "idempotency_keys_answer_check" CHECK (
    ("answer_status" IS NULL AND "answer_body" IS NULL)
    OR ("answer_status" BETWEEN 200 AND 599 AND "answer_body" IS NOT NULL)
  ),
  ADD CONSTRAINT "idempotency_keys_expiry_check" CHECK ("expires_at" > "created_at");

-- The API's role: profiles are kept (no delete); idempotency keys are replaced when expired.
GRANT USAGE ON SCHEMA "merchant_api" TO "drive_app";
GRANT SELECT, INSERT ON TABLE "merchant_api"."key_profiles" TO "drive_app";
GRANT UPDATE ("scopes", "requests_per_minute", "updated_by", "updated_at") ON TABLE "merchant_api"."key_profiles" TO "drive_app";
GRANT SELECT, INSERT, DELETE ON TABLE "merchant_api"."idempotency_keys" TO "drive_app";
GRANT UPDATE ("answer_status", "answer_body", "expires_at") ON TABLE "merchant_api"."idempotency_keys" TO "drive_app";

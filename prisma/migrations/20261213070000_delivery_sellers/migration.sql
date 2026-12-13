-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- Package 67 (marketplace sellers and settlement), delivery part.

-- 1. What the marketplace charged the customer for delivery at checkout (minor units of the
--    Market's currency), when it reports it at booking; null means "not reported". Billing
--    reconciles it with the fee. Written once, at insert.
ALTER TABLE "delivery"."deliveries"
  ADD COLUMN "checkout_fee_amount" BIGINT,
  ADD CONSTRAINT "deliveries_checkout_fee_amount_check" CHECK ("checkout_fee_amount" IS NULL OR "checkout_fee_amount" >= 0);

-- 2. What operations keep about one seller (a pickup point): opening hours and handover notes.
--    The key is the lower-case trimmed pickup contact name.
CREATE TABLE "delivery"."seller_profiles" (
    "id" UUID NOT NULL,
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "seller_key" VARCHAR(120) NOT NULL,
    "hours" VARCHAR(200),
    "handover_notes" VARCHAR(1000),
    "updated_by" VARCHAR(64) NOT NULL,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "version" INTEGER NOT NULL,

    CONSTRAINT "seller_profiles_pkey" PRIMARY KEY ("market_id","tenant_id","seller_key")
);

CREATE UNIQUE INDEX "seller_profiles_market_id_id_key" ON "delivery"."seller_profiles"("market_id", "id");

ALTER TABLE "delivery"."seller_profiles"
  ADD CONSTRAINT "seller_profiles_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "seller_profiles_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "seller_profiles_seller_key_check" CHECK (char_length("seller_key") >= 1),
  ADD CONSTRAINT "seller_profiles_version_check" CHECK ("version" >= 1);

-- The seller key of a delivery: the pickup contact name, trimmed and in lower case (the
-- `seller_name` column of package 64 is lower case but not trimmed, so an exact match on the key
-- needs its own column). The seller read model narrows a read to one seller by equality on it,
-- within a booking window.
ALTER TABLE "delivery"."deliveries"
  ADD COLUMN "seller_key" TEXT GENERATED ALWAYS AS (lower(btrim(COALESCE((pickup ->> 'contactName'::text), ''::text)))) STORED;

CREATE INDEX "deliveries_market_id_seller_key_created_at_idx" ON "delivery"."deliveries"("market_id", "seller_key", "created_at");

-- One credit request per delivery, in the database (two requests racing past the timeline read
-- cannot both win). Invisible to Prisma.
CREATE UNIQUE INDEX "activity_market_id_delivery_id_credit_requested_key" ON "delivery"."activity" ("market_id", "delivery_id") WHERE "kind" = 'credit-requested';

-- Grants (database-designer): a profile is created and then only its text, who and when and the
-- version change; nothing is deleted. The checkout fee is written at insert only.
GRANT SELECT, INSERT ON TABLE "delivery"."seller_profiles" TO "drive_app";
GRANT UPDATE ("hours", "handover_notes", "updated_by", "updated_at", "version") ON TABLE "delivery"."seller_profiles" TO "drive_app";

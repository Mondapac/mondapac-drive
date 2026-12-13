-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- Reverses 20261213160100_agents_driver_recruiting: the shop-referral tables of
-- 20261207060100_agents_hub come back empty (with their CHECKs, indexes and grants); driver
-- referrals, deliveries, commission lines and statements are dropped or emptied.
REVOKE ALL ON TABLE "agents"."inbox" FROM "drive_app";
DROP TABLE "agents"."inbox";

ALTER TABLE "agents"."threads" RENAME CONSTRAINT "threads_courier_id_check" TO "threads_shop_id_check";
ALTER TABLE "agents"."threads" RENAME COLUMN "courier_id" TO "shop_id";

DELETE FROM "agents"."statements";
REVOKE UPDATE ("payout_error") ON TABLE "agents"."statements" FROM "drive_app";
ALTER TABLE "agents"."statements" DROP CONSTRAINT "statements_payout_error_check";
ALTER TABLE "agents"."statements" DROP COLUMN "payout_error";

REVOKE ALL ON TABLE "agents"."commission_lines" FROM "drive_app";
REVOKE ALL ON TABLE "agents"."deliveries" FROM "drive_app";
REVOKE ALL ON TABLE "agents"."courier_activity" FROM "drive_app";
REVOKE ALL ON TABLE "agents"."referrals" FROM "drive_app";
DROP TABLE "agents"."commission_lines";
DROP TABLE "agents"."deliveries";
DROP TABLE "agents"."courier_activity";
DROP TABLE "agents"."referrals";

REVOKE UPDATE ("payout_account_id", "payout_ready") ON TABLE "agents"."agents" FROM "drive_app";
DROP INDEX "agents"."agents_market_id_referral_code_key";
ALTER TABLE "agents"."agents"
  DROP CONSTRAINT "agents_referral_code_check",
  DROP CONSTRAINT "agents_payout_account_id_check",
  DROP CONSTRAINT "agents_payout_ready_check",
  DROP COLUMN "referral_code",
  DROP COLUMN "payout_account_id",
  DROP COLUMN "payout_ready";

-- The tables of 20261207060100_agents_hub, as it made them.
CREATE TABLE "agents"."referrals" (
    "id" UUID NOT NULL,
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "agent_id" UUID NOT NULL,
    "shop_id" VARCHAR(64) NOT NULL,
    "starts_at" TIMESTAMPTZ(6) NOT NULL,
    "created_by_account_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL,
    "ended_at" TIMESTAMPTZ(6),
    "end_reason" VARCHAR(16),
    "ended_by_account_id" UUID,
    "version" INTEGER NOT NULL,

    CONSTRAINT "referrals_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "agents"."sales" (
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "id" VARCHAR(100) NOT NULL,
    "shop_id" VARCHAR(64) NOT NULL,
    "order_id" VARCHAR(100),
    "period" VARCHAR(21),
    "net_amount" BIGINT NOT NULL,
    "currency" VARCHAR(3) NOT NULL,
    "occurred_at" TIMESTAMPTZ(6) NOT NULL,
    "received_at" TIMESTAMPTZ(6) NOT NULL,
    "source" VARCHAR(8) NOT NULL,
    "content_hash" BYTEA NOT NULL,

    CONSTRAINT "sales_pkey" PRIMARY KEY ("market_id","id")
);

CREATE TABLE "agents"."commission_lines" (
    "id" UUID NOT NULL,
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "sale_id" VARCHAR(100) NOT NULL,
    "agent_id" UUID NOT NULL,
    "referral_id" UUID NOT NULL,
    "shop_id" VARCHAR(64) NOT NULL,
    "order_id" VARCHAR(100),
    "net_amount" BIGINT NOT NULL,
    "rate_bps" INTEGER NOT NULL,
    "commission_amount" BIGINT NOT NULL,
    "currency" VARCHAR(3) NOT NULL,
    "occurred_at" TIMESTAMPTZ(6) NOT NULL,
    "recorded_at" TIMESTAMPTZ(6) NOT NULL,
    "statement_id" UUID,

    CONSTRAINT "commission_lines_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "referrals_market_id_shop_id_starts_at_idx" ON "agents"."referrals"("market_id", "shop_id", "starts_at");
CREATE INDEX "referrals_market_id_agent_id_idx" ON "agents"."referrals"("market_id", "agent_id");
CREATE INDEX "sales_market_id_shop_id_occurred_at_idx" ON "agents"."sales"("market_id", "shop_id", "occurred_at");
CREATE INDEX "commission_lines_market_id_agent_id_occurred_at_idx" ON "agents"."commission_lines"("market_id", "agent_id", "occurred_at");
CREATE INDEX "commission_lines_market_id_statement_id_idx" ON "agents"."commission_lines"("market_id", "statement_id");
CREATE UNIQUE INDEX "commission_lines_market_id_sale_id_key" ON "agents"."commission_lines"("market_id", "sale_id");

ALTER TABLE "agents"."referrals"
  ADD CONSTRAINT "referrals_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "referrals_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "referrals_shop_id_check" CHECK ("shop_id" ~ '^[A-Za-z0-9._:-]{1,64}$'),
  ADD CONSTRAINT "referrals_ended_check" CHECK (
    ("ended_at" IS NULL) = ("end_reason" IS NULL)
    AND ("ended_at" IS NULL) = ("ended_by_account_id" IS NULL)),
  ADD CONSTRAINT "referrals_end_reason_check" CHECK ("end_reason" IN ('ended', 'reassigned')),
  ADD CONSTRAINT "referrals_ended_at_check" CHECK ("ended_at" >= "starts_at"),
  ADD CONSTRAINT "referrals_version_check" CHECK ("version" >= 1);

CREATE UNIQUE INDEX "referrals_market_id_shop_id_active_key" ON "agents"."referrals" ("market_id", "shop_id") WHERE "ended_at" IS NULL;

ALTER TABLE "agents"."sales"
  ADD CONSTRAINT "sales_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "sales_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "sales_id_check" CHECK ("id" ~ '^[A-Za-z0-9._:-]{1,100}$'),
  ADD CONSTRAINT "sales_shop_id_check" CHECK ("shop_id" ~ '^[A-Za-z0-9._:-]{1,64}$'),
  ADD CONSTRAINT "sales_subject_check" CHECK (("order_id" IS NULL) <> ("period" IS NULL)),
  ADD CONSTRAINT "sales_currency_check" CHECK ("currency" ~ '^[A-Z]{3}$'),
  ADD CONSTRAINT "sales_source_check" CHECK ("source" IN ('webhook', 'import')),
  ADD CONSTRAINT "sales_content_hash_check" CHECK (octet_length("content_hash") = 32);

ALTER TABLE "agents"."commission_lines"
  ADD CONSTRAINT "commission_lines_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "commission_lines_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "commission_lines_rate_bps_check" CHECK ("rate_bps" BETWEEN 0 AND 10000),
  ADD CONSTRAINT "commission_lines_currency_check" CHECK ("currency" ~ '^[A-Z]{3}$');

GRANT SELECT, INSERT ON TABLE "agents"."referrals" TO "drive_app";
GRANT UPDATE ("ended_at", "end_reason", "ended_by_account_id", "version") ON TABLE "agents"."referrals" TO "drive_app";
GRANT SELECT, INSERT ON TABLE "agents"."sales" TO "drive_app";
GRANT SELECT, INSERT ON TABLE "agents"."commission_lines" TO "drive_app";
GRANT UPDATE ("statement_id") ON TABLE "agents"."commission_lines" TO "drive_app";

-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- Driver recruiting (2026-12-13): the agent hub stops referring marketplace shops (that moved to
-- the marketplace) and recruits drivers instead. Agents get a referral code and a Stripe Connect
-- account; a referral names a courier and counts its paid deliveries; the net-sales facts give
-- way to the referred drivers' deliveries; commission lines name the delivery; a statement keeps
-- why its last Stripe payment failed; a thread is about a driver; the module gains an inbox for
-- its subscriber. The hub never ran with real data, so shop referrals, sales, commission lines
-- and statements are dropped rather than converted.

-- Statements and lines held only shop commission.
DELETE FROM "agents"."statements";
DROP TABLE "agents"."commission_lines";
DROP TABLE "agents"."sales";
DROP TABLE "agents"."referrals";

-- Agents: the referral code (existing development rows get one from their id) and the payout
-- account.
ALTER TABLE "agents"."agents"
  ADD COLUMN "referral_code" VARCHAR(8),
  ADD COLUMN "payout_account_id" VARCHAR(64),
  ADD COLUMN "payout_ready" BOOLEAN NOT NULL DEFAULT false;
UPDATE "agents"."agents"
  SET "referral_code" = translate(upper(substr(md5("id"::text), 1, 8)), '01', '23');
ALTER TABLE "agents"."agents"
  ALTER COLUMN "referral_code" SET NOT NULL,
  ALTER COLUMN "payout_ready" DROP DEFAULT,
  ADD CONSTRAINT "agents_referral_code_check" CHECK ("referral_code" ~ '^[2-9A-HJKMNP-Z]{8}$'),
  ADD CONSTRAINT "agents_payout_account_id_check" CHECK ("payout_account_id" IS NULL OR "payout_account_id" ~ '^[A-Za-z0-9_]{1,64}$'),
  ADD CONSTRAINT "agents_payout_ready_check" CHECK (NOT "payout_ready" OR "payout_account_id" IS NOT NULL);
CREATE UNIQUE INDEX "agents_market_id_referral_code_key" ON "agents"."agents"("market_id", "referral_code");

-- CreateTable
CREATE TABLE "agents"."referrals" (
    "id" UUID NOT NULL,
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "agent_id" UUID NOT NULL,
    "courier_id" VARCHAR(64) NOT NULL,
    "source" VARCHAR(8) NOT NULL,
    "starts_at" TIMESTAMPTZ(6) NOT NULL,
    "deliveries" INTEGER NOT NULL,
    "qualifying_deliveries" INTEGER NOT NULL,
    "qualified_at" TIMESTAMPTZ(6),
    "commission_ends_at" TIMESTAMPTZ(6),
    "created_by_account_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL,
    "ended_at" TIMESTAMPTZ(6),
    "end_reason" VARCHAR(16),
    "ended_by_account_id" UUID,
    "version" INTEGER NOT NULL,

    CONSTRAINT "referrals_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "agents"."deliveries" (
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "delivery_id" VARCHAR(64) NOT NULL,
    "courier_id" VARCHAR(64) NOT NULL,
    "referral_id" UUID NOT NULL,
    "earning_amount" BIGINT NOT NULL,
    "currency" VARCHAR(3) NOT NULL,
    "occurred_at" TIMESTAMPTZ(6) NOT NULL,
    "recorded_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "deliveries_pkey" PRIMARY KEY ("market_id","delivery_id")
);

-- CreateTable
CREATE TABLE "agents"."courier_activity" (
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "courier_id" VARCHAR(64) NOT NULL,
    "first_delivered_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "courier_activity_pkey" PRIMARY KEY ("market_id","courier_id")
);

CREATE TABLE "agents"."commission_lines" (
    "id" UUID NOT NULL,
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "delivery_id" VARCHAR(64) NOT NULL,
    "agent_id" UUID NOT NULL,
    "referral_id" UUID NOT NULL,
    "courier_id" VARCHAR(64) NOT NULL,
    "earning_amount" BIGINT NOT NULL,
    "rate_bps" INTEGER NOT NULL,
    "commission_amount" BIGINT NOT NULL,
    "currency" VARCHAR(3) NOT NULL,
    "occurred_at" TIMESTAMPTZ(6) NOT NULL,
    "recorded_at" TIMESTAMPTZ(6) NOT NULL,
    "statement_id" UUID,

    CONSTRAINT "commission_lines_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "agents"."inbox" (
    "event_id" UUID NOT NULL,
    "handler" TEXT NOT NULL,
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "processed_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "inbox_pkey" PRIMARY KEY ("event_id","handler")
);

-- CreateIndex
CREATE INDEX "referrals_market_id_courier_id_starts_at_idx" ON "agents"."referrals"("market_id", "courier_id", "starts_at");

-- CreateIndex
CREATE INDEX "referrals_market_id_agent_id_idx" ON "agents"."referrals"("market_id", "agent_id");

-- CreateIndex
CREATE INDEX "deliveries_market_id_referral_id_idx" ON "agents"."deliveries"("market_id", "referral_id");

-- CreateIndex
CREATE INDEX "commission_lines_market_id_agent_id_occurred_at_idx" ON "agents"."commission_lines"("market_id", "agent_id", "occurred_at");

-- CreateIndex
CREATE INDEX "commission_lines_market_id_statement_id_idx" ON "agents"."commission_lines"("market_id", "statement_id");

-- CreateIndex
CREATE UNIQUE INDEX "commission_lines_market_id_delivery_id_key" ON "agents"."commission_lines"("market_id", "delivery_id");

-- Hand-written CHECKs (Prisma cannot express them).
ALTER TABLE "agents"."referrals"
  ADD CONSTRAINT "referrals_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "referrals_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "referrals_courier_id_check" CHECK ("courier_id" ~ '^[A-Za-z0-9._:-]{1,64}$'),
  ADD CONSTRAINT "referrals_source_check" CHECK ("source" IN ('code', 'admin')),
  ADD CONSTRAINT "referrals_deliveries_check" CHECK ("deliveries" >= 0 AND "qualifying_deliveries" >= 1),
  ADD CONSTRAINT "referrals_qualified_check" CHECK (("qualified_at" IS NULL) = ("commission_ends_at" IS NULL)
    AND ("commission_ends_at" IS NULL OR "commission_ends_at" > "qualified_at")),
  ADD CONSTRAINT "referrals_ended_check" CHECK (
    ("ended_at" IS NULL) = ("end_reason" IS NULL)
    AND ("ended_at" IS NULL) = ("ended_by_account_id" IS NULL)),
  ADD CONSTRAINT "referrals_end_reason_check" CHECK ("end_reason" IN ('ended', 'reassigned')),
  ADD CONSTRAINT "referrals_ended_at_check" CHECK ("ended_at" >= "starts_at"),
  ADD CONSTRAINT "referrals_version_check" CHECK ("version" >= 1);

-- One active referral per driver and Market. Invisible to Prisma.
CREATE UNIQUE INDEX "referrals_market_id_courier_id_active_key" ON "agents"."referrals" ("market_id", "courier_id") WHERE "ended_at" IS NULL;

ALTER TABLE "agents"."deliveries"
  ADD CONSTRAINT "deliveries_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "deliveries_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "deliveries_earning_amount_check" CHECK ("earning_amount" > 0),
  ADD CONSTRAINT "deliveries_currency_check" CHECK ("currency" ~ '^[A-Z]{3}$');

ALTER TABLE "agents"."commission_lines"
  ADD CONSTRAINT "commission_lines_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "commission_lines_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "commission_lines_rate_bps_check" CHECK ("rate_bps" BETWEEN 0 AND 10000),
  ADD CONSTRAINT "commission_lines_amounts_check" CHECK ("earning_amount" > 0 AND "commission_amount" >= 0),
  ADD CONSTRAINT "commission_lines_currency_check" CHECK ("currency" ~ '^[A-Z]{3}$');

ALTER TABLE "agents"."inbox"
  ADD CONSTRAINT "inbox_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "inbox_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "inbox_handler_check" CHECK ("handler" ~ '^agents\.[a-z0-9-]+$');

-- Statements: why the last Stripe payment failed.
ALTER TABLE "agents"."statements"
  ADD COLUMN "payout_error" VARCHAR(64),
  ADD CONSTRAINT "statements_payout_error_check" CHECK ("payout_error" IS NULL OR ("status" = 'approved' AND "payout_error" ~ '^[a-z0-9._-]{1,64}$'));

-- Threads: about a driver instead of a shop.
ALTER TABLE "agents"."threads" RENAME COLUMN "shop_id" TO "courier_id";
ALTER TABLE "agents"."threads" RENAME CONSTRAINT "threads_shop_id_check" TO "threads_courier_id_check";

-- Grants (database-designer): a delivery is written once; a referral changes in its counters
-- and its end; a commission line only joins a statement; the inbox is append-only but for its
-- retention purge.
GRANT UPDATE ("payout_account_id", "payout_ready") ON TABLE "agents"."agents" TO "drive_app";
GRANT SELECT, INSERT ON TABLE "agents"."referrals" TO "drive_app";
GRANT UPDATE ("deliveries", "qualified_at", "commission_ends_at", "ended_at", "end_reason", "ended_by_account_id", "version") ON TABLE "agents"."referrals" TO "drive_app";
GRANT SELECT, INSERT ON TABLE "agents"."deliveries" TO "drive_app";
GRANT SELECT, INSERT ON TABLE "agents"."courier_activity" TO "drive_app";
GRANT SELECT, INSERT ON TABLE "agents"."commission_lines" TO "drive_app";
GRANT UPDATE ("statement_id") ON TABLE "agents"."commission_lines" TO "drive_app";
GRANT UPDATE ("payout_error") ON TABLE "agents"."statements" TO "drive_app";
GRANT SELECT, INSERT, DELETE ON TABLE "agents"."inbox" TO "drive_app";

ALTER TABLE "agents"."courier_activity"
  ADD CONSTRAINT "courier_activity_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "courier_activity_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$');

-- Couriers paid for a delivery before this table existed cannot be linked either.
INSERT INTO "agents"."courier_activity" ("market_id", "tenant_id", "courier_id", "first_delivered_at")
SELECT "market_id", min("tenant_id"), "courier_id", min("occurred_at")
FROM "payouts"."ledger_entries"
WHERE "kind" = 'earning'
GROUP BY "market_id", "courier_id";

-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- Incentives (handoff 98): campaigns and their awards, the delivered deliveries, online time and
-- recent bookings campaigns and the demand map are worked out from (fed by subscribers to
-- delivery's and fleet's events, each handled once through incentives.inbox; no recipient data),
-- couriers' tiers, and the module's outbox.

-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "incentives";

-- CreateTable
CREATE TABLE "incentives"."campaigns" (
    "id" UUID NOT NULL,
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "kind" VARCHAR(12) NOT NULL,
    "name" VARCHAR(60) NOT NULL,
    "status" VARCHAR(10) NOT NULL,
    "rule" JSONB NOT NULL,
    "areas" VARCHAR(64)[],
    "from_date" DATE NOT NULL,
    "to_date" DATE NOT NULL,
    "daily_from_minute" SMALLINT,
    "daily_to_minute" SMALLINT,
    "weekdays" SMALLINT[],
    "starts_at" TIMESTAMPTZ(6) NOT NULL,
    "ends_at" TIMESTAMPTZ(6) NOT NULL,
    "budget_minor" BIGINT NOT NULL,
    "currency" CHAR(3) NOT NULL,
    "created_by" VARCHAR(64) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL,
    "decided_by" VARCHAR(64),
    "decided_at" TIMESTAMPTZ(6),
    "decision_note" VARCHAR(200),
    "cancelled_by" VARCHAR(64),
    "cancelled_at" TIMESTAMPTZ(6),
    "version" INTEGER NOT NULL,

    CONSTRAINT "campaigns_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "incentives"."awards" (
    "id" UUID NOT NULL,
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "campaign_id" UUID NOT NULL,
    "courier_id" VARCHAR(64) NOT NULL,
    "reason" VARCHAR(80) NOT NULL,
    "amount_minor" BIGINT NOT NULL,
    "currency" CHAR(3) NOT NULL,
    "mode" VARCHAR(8) NOT NULL,
    "local_date" DATE NOT NULL,
    "recorded_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "awards_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "incentives"."deliveries" (
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "delivery_id" UUID NOT NULL,
    "courier_id" VARCHAR(64) NOT NULL,
    "service_area_code" VARCHAR(64) NOT NULL,
    "delivered_at" TIMESTAMPTZ(6) NOT NULL,
    "local_date" DATE NOT NULL,
    "local_minute" SMALLINT NOT NULL,
    "pay_status" VARCHAR(8) NOT NULL,
    "earning_minor" BIGINT,
    "recorded_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "deliveries_pkey" PRIMARY KEY ("market_id","delivery_id")
);

-- CreateTable
CREATE TABLE "incentives"."online_sessions" (
    "id" UUID NOT NULL,
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "courier_id" VARCHAR(64) NOT NULL,
    "started_at" TIMESTAMPTZ(6) NOT NULL,
    "ended_at" TIMESTAMPTZ(6),

    CONSTRAINT "online_sessions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "incentives"."bookings" (
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "delivery_id" UUID NOT NULL,
    "service_area_code" VARCHAR(64) NOT NULL,
    "booked_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "bookings_pkey" PRIMARY KEY ("market_id","delivery_id")
);

-- CreateTable
CREATE TABLE "incentives"."courier_tiers" (
    "id" UUID NOT NULL,
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "courier_id" VARCHAR(64) NOT NULL,
    "rank" SMALLINT NOT NULL,
    "deliveries" INTEGER NOT NULL,
    "published_rank" SMALLINT,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "version" INTEGER NOT NULL,

    CONSTRAINT "courier_tiers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "incentives"."outbox" (
    "event_id" UUID NOT NULL,
    "type" TEXT NOT NULL,
    "occurred_at" TIMESTAMPTZ(6) NOT NULL,
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "aggregate_type" TEXT NOT NULL,
    "aggregate_id" UUID NOT NULL,
    "aggregate_version" INTEGER NOT NULL,
    "correlation_id" TEXT NOT NULL,
    "causation_id" UUID,
    "payload" JSONB NOT NULL,
    "published_at" TIMESTAMPTZ(6),

    CONSTRAINT "outbox_pkey" PRIMARY KEY ("event_id")
);

-- CreateTable
CREATE TABLE "incentives"."inbox" (
    "event_id" UUID NOT NULL,
    "handler" TEXT NOT NULL,
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "processed_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "inbox_pkey" PRIMARY KEY ("event_id","handler")
);

-- CreateIndex
CREATE INDEX "campaigns_market_id_status_ends_at_idx" ON "incentives"."campaigns"("market_id", "status", "ends_at");

-- CreateIndex
CREATE INDEX "campaigns_market_id_created_at_idx" ON "incentives"."campaigns"("market_id", "created_at");

-- CreateIndex
CREATE INDEX "awards_market_id_local_date_idx" ON "incentives"."awards"("market_id", "local_date");

-- CreateIndex
CREATE INDEX "awards_market_id_courier_id_local_date_idx" ON "incentives"."awards"("market_id", "courier_id", "local_date");

-- CreateIndex
CREATE UNIQUE INDEX "awards_market_id_campaign_id_courier_id_reason_key" ON "incentives"."awards"("market_id", "campaign_id", "courier_id", "reason");

-- CreateIndex
CREATE INDEX "deliveries_market_id_delivered_at_idx" ON "incentives"."deliveries"("market_id", "delivered_at");

-- CreateIndex
CREATE INDEX "deliveries_market_id_courier_id_delivered_at_idx" ON "incentives"."deliveries"("market_id", "courier_id", "delivered_at");

-- CreateIndex
CREATE INDEX "deliveries_market_id_pay_status_idx" ON "incentives"."deliveries"("market_id", "pay_status");

-- CreateIndex
CREATE INDEX "online_sessions_market_id_courier_id_started_at_idx" ON "incentives"."online_sessions"("market_id", "courier_id", "started_at");

-- CreateIndex
CREATE INDEX "online_sessions_market_id_started_at_idx" ON "incentives"."online_sessions"("market_id", "started_at");

-- CreateIndex
CREATE INDEX "bookings_market_id_booked_at_idx" ON "incentives"."bookings"("market_id", "booked_at");

-- CreateIndex
CREATE INDEX "courier_tiers_market_id_rank_idx" ON "incentives"."courier_tiers"("market_id", "rank");

-- CreateIndex
CREATE UNIQUE INDEX "courier_tiers_market_id_courier_id_key" ON "incentives"."courier_tiers"("market_id", "courier_id");

-- CreateIndex
CREATE UNIQUE INDEX "outbox_market_id_aggregate_id_aggregate_version_key" ON "incentives"."outbox"("market_id", "aggregate_id", "aggregate_version");

-- Hand-written CHECKs (Prisma cannot express them). Codes are the domain's closed lists.
ALTER TABLE "incentives"."campaigns"
  ADD CONSTRAINT "campaigns_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "campaigns_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "campaigns_kind_check" CHECK ("kind" IN ('peak', 'challenge', 'streak', 'guarantee', 'referral')),
  ADD CONSTRAINT "campaigns_status_check" CHECK ("status" IN ('pending', 'approved', 'rejected', 'cancelled', 'exhausted')),
  ADD CONSTRAINT "campaigns_rule_check" CHECK (jsonb_typeof("rule") = 'object'),
  ADD CONSTRAINT "campaigns_dates_check" CHECK ("to_date" >= "from_date" AND "ends_at" > "starts_at"),
  ADD CONSTRAINT "campaigns_window_check" CHECK (("daily_from_minute" IS NULL) = ("daily_to_minute" IS NULL) AND ("daily_from_minute" IS NULL OR ("daily_from_minute" >= 0 AND "daily_to_minute" <= 1440 AND "daily_to_minute" > "daily_from_minute"))),
  ADD CONSTRAINT "campaigns_weekdays_check" CHECK ("weekdays" <@ ARRAY[1,2,3,4,5,6,7]::smallint[]),
  ADD CONSTRAINT "campaigns_budget_check" CHECK ("budget_minor" > 0),
  ADD CONSTRAINT "campaigns_currency_check" CHECK ("currency" ~ '^[A-Z]{3}$'),
  ADD CONSTRAINT "campaigns_decided_check" CHECK (("decided_by" IS NULL) = ("decided_at" IS NULL)),
  ADD CONSTRAINT "campaigns_cancelled_check" CHECK (("status" = 'cancelled') = ("cancelled_at" IS NOT NULL) AND ("cancelled_by" IS NULL) = ("cancelled_at" IS NULL)),
  ADD CONSTRAINT "campaigns_version_check" CHECK ("version" >= 1);

ALTER TABLE "incentives"."awards"
  ADD CONSTRAINT "awards_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "awards_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "awards_amount_check" CHECK ("amount_minor" >= 0),
  ADD CONSTRAINT "awards_currency_check" CHECK ("currency" ~ '^[A-Z]{3}$'),
  ADD CONSTRAINT "awards_mode_check" CHECK ("mode" IN ('shadow', 'granted')),
  ADD CONSTRAINT "awards_reason_check" CHECK ("reason" ~ '^(challenge|streak|referral|delivery:[0-9a-f-]{36}|day:[0-9]{4}-[0-9]{2}-[0-9]{2})$');

ALTER TABLE "incentives"."deliveries"
  ADD CONSTRAINT "deliveries_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "deliveries_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "deliveries_pay_status_check" CHECK ("pay_status" IN ('pending', 'paid', 'unpaid')),
  ADD CONSTRAINT "deliveries_earning_check" CHECK (("pay_status" = 'paid') = ("earning_minor" IS NOT NULL)),
  ADD CONSTRAINT "deliveries_minute_check" CHECK ("local_minute" BETWEEN 0 AND 1439);

ALTER TABLE "incentives"."online_sessions"
  ADD CONSTRAINT "online_sessions_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "online_sessions_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "online_sessions_span_check" CHECK ("ended_at" IS NULL OR "ended_at" >= "started_at");

ALTER TABLE "incentives"."bookings"
  ADD CONSTRAINT "bookings_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "bookings_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$');

ALTER TABLE "incentives"."courier_tiers"
  ADD CONSTRAINT "courier_tiers_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "courier_tiers_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "courier_tiers_rank_check" CHECK ("rank" BETWEEN 0 AND 20 AND ("published_rank" IS NULL OR "published_rank" BETWEEN 0 AND 20)),
  ADD CONSTRAINT "courier_tiers_deliveries_check" CHECK ("deliveries" >= 0),
  ADD CONSTRAINT "courier_tiers_version_check" CHECK ("version" >= 1);

ALTER TABLE "incentives"."outbox"
  ADD CONSTRAINT "outbox_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "outbox_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "outbox_type_check" CHECK ("type" ~ '^incentives\.[a-z0-9-]+\.v[1-9][0-9]*$'),
  ADD CONSTRAINT "outbox_aggregate_type_check" CHECK ("aggregate_type" ~ '^[a-z][a-z0-9-]*$'),
  ADD CONSTRAINT "outbox_aggregate_version_check" CHECK ("aggregate_version" >= 1),
  ADD CONSTRAINT "outbox_correlation_id_check" CHECK ("correlation_id" ~ '^[A-Za-z0-9._-]{8,128}$'),
  ADD CONSTRAINT "outbox_payload_check" CHECK (jsonb_typeof("payload") = 'object');

-- The relay's claim (platform persistence design 6.1). Invisible to Prisma.
CREATE INDEX "outbox_market_id_event_id_unpublished_idx" ON "incentives"."outbox" ("market_id", "event_id") WHERE "published_at" IS NULL;

ALTER TABLE "incentives"."inbox"
  ADD CONSTRAINT "inbox_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "inbox_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "inbox_handler_check" CHECK ("handler" ~ '^incentives\.[a-z0-9-]+$');

-- Grants (database-designer): a campaign changes only in the columns its state machine moves; an
-- award is inserted once and never changed; a delivery fact changes only its pay; an online span
-- only its end; facts, bookings and closed spans are purged after their use, as is the inbox;
-- a tier row changes its rank, count, publication and version. Nothing else is deleted.
GRANT USAGE ON SCHEMA "incentives" TO "drive_app";
GRANT SELECT, INSERT ON TABLE "incentives"."campaigns" TO "drive_app";
GRANT UPDATE ("status", "decided_by", "decided_at", "decision_note", "cancelled_by", "cancelled_at", "version") ON TABLE "incentives"."campaigns" TO "drive_app";
GRANT SELECT, INSERT ON TABLE "incentives"."awards" TO "drive_app";
GRANT SELECT, INSERT, DELETE ON TABLE "incentives"."deliveries" TO "drive_app";
GRANT UPDATE ("pay_status", "earning_minor") ON TABLE "incentives"."deliveries" TO "drive_app";
GRANT SELECT, INSERT, DELETE ON TABLE "incentives"."online_sessions" TO "drive_app";
GRANT UPDATE ("ended_at") ON TABLE "incentives"."online_sessions" TO "drive_app";
GRANT SELECT, INSERT, DELETE ON TABLE "incentives"."bookings" TO "drive_app";
GRANT SELECT, INSERT ON TABLE "incentives"."courier_tiers" TO "drive_app";
GRANT UPDATE ("rank", "deliveries", "published_rank", "updated_at", "version") ON TABLE "incentives"."courier_tiers" TO "drive_app";
GRANT SELECT, INSERT, UPDATE ("published_at") ON TABLE "incentives"."outbox" TO "drive_app";
GRANT SELECT, INSERT, DELETE ON TABLE "incentives"."inbox" TO "drive_app";

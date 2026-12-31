-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- Forecasting (handoff 100): the bookings counted by area and local quarter hour (fed by
-- subscribers to delivery's events, each handled once through forecasting.inbox; no recipient
-- data), the day-ahead forecasts kept for accuracy, and the open shifts gig couriers take.

CREATE SCHEMA IF NOT EXISTS "forecasting";

-- CreateTable
CREATE TABLE "forecasting"."demand" (
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "delivery_id" UUID NOT NULL,
    "service_area_code" VARCHAR(64) NOT NULL,
    "mode" VARCHAR(12) NOT NULL,
    "demand_at" TIMESTAMPTZ(6) NOT NULL,
    "local_date" DATE NOT NULL,
    "quarter" SMALLINT NOT NULL,
    "cancelled" BOOLEAN NOT NULL,
    "recorded_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "demand_pkey" PRIMARY KEY ("market_id","delivery_id")
);

-- CreateTable
CREATE TABLE "forecasting"."snapshots" (
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "service_area_code" VARCHAR(64) NOT NULL,
    "local_date" DATE NOT NULL,
    "start_quarter" SMALLINT NOT NULL,
    "quarters" SMALLINT NOT NULL,
    "expected_tenths" INTEGER NOT NULL,
    "method" VARCHAR(10) NOT NULL,
    "made_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "snapshots_pkey" PRIMARY KEY ("market_id","service_area_code","local_date","start_quarter","quarters")
);

-- CreateTable
CREATE TABLE "forecasting"."open_shifts" (
    "id" UUID NOT NULL,
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "service_area_code" VARCHAR(64) NOT NULL,
    "local_date" DATE NOT NULL,
    "start_minute" SMALLINT NOT NULL,
    "minutes" SMALLINT NOT NULL,
    "wanted" SMALLINT NOT NULL,
    "status" VARCHAR(10) NOT NULL,
    "created_by" VARCHAR(64) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL,
    "cancelled_at" TIMESTAMPTZ(6),
    "version" INTEGER NOT NULL,

    CONSTRAINT "open_shifts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "forecasting"."open_shift_claims" (
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "open_shift_id" UUID NOT NULL,
    "courier_account_id" VARCHAR(64) NOT NULL,
    "local_date" DATE NOT NULL,
    "claimed_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "open_shift_claims_pkey" PRIMARY KEY ("market_id","open_shift_id","courier_account_id")
);

-- CreateTable
CREATE TABLE "forecasting"."inbox" (
    "event_id" UUID NOT NULL,
    "handler" TEXT NOT NULL,
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "processed_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "inbox_pkey" PRIMARY KEY ("event_id","handler")
);

-- CreateIndex
CREATE INDEX "demand_market_id_local_date_idx" ON "forecasting"."demand"("market_id", "local_date");

-- CreateIndex
CREATE INDEX "snapshots_market_id_local_date_idx" ON "forecasting"."snapshots"("market_id", "local_date");

-- CreateIndex
CREATE INDEX "open_shifts_market_id_local_date_idx" ON "forecasting"."open_shifts"("market_id", "local_date");

-- CreateIndex
CREATE INDEX "open_shift_claims_market_id_courier_account_id_local_date_idx" ON "forecasting"."open_shift_claims"("market_id", "courier_account_id", "local_date");

ALTER TABLE "forecasting"."demand"
  ADD CONSTRAINT "demand_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "demand_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "demand_mode_check" CHECK ("mode" IN ('on_demand', 'scheduled')),
  ADD CONSTRAINT "demand_quarter_check" CHECK ("quarter" BETWEEN 0 AND 95);

ALTER TABLE "forecasting"."snapshots"
  ADD CONSTRAINT "snapshots_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "snapshots_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "snapshots_slot_check" CHECK ("start_quarter" BETWEEN 0 AND 95 AND "quarters" IN (1, 2, 4) AND "start_quarter" + "quarters" <= 96),
  ADD CONSTRAINT "snapshots_expected_check" CHECK ("expected_tenths" >= 0),
  ADD CONSTRAINT "snapshots_method_check" CHECK ("method" IN ('seasonal', 'baseline', 'none'));

ALTER TABLE "forecasting"."open_shifts"
  ADD CONSTRAINT "open_shifts_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "open_shifts_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "open_shifts_time_check" CHECK ("start_minute" >= 0 AND "start_minute" % 15 = 0 AND "minutes" BETWEEN 60 AND 720 AND "minutes" % 15 = 0 AND "start_minute" + "minutes" <= 1440),
  ADD CONSTRAINT "open_shifts_wanted_check" CHECK ("wanted" BETWEEN 1 AND 50),
  ADD CONSTRAINT "open_shifts_status_check" CHECK ("status" IN ('open', 'cancelled')),
  ADD CONSTRAINT "open_shifts_cancelled_check" CHECK (("status" = 'cancelled') = ("cancelled_at" IS NOT NULL)),
  ADD CONSTRAINT "open_shifts_version_check" CHECK ("version" >= 1);

ALTER TABLE "forecasting"."open_shift_claims"
  ADD CONSTRAINT "open_shift_claims_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "open_shift_claims_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$');

ALTER TABLE "forecasting"."inbox"
  ADD CONSTRAINT "inbox_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "inbox_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "inbox_handler_check" CHECK ("handler" ~ '^forecasting\.[a-z0-9-]+$');

-- Grants (database-designer): a booking is counted once and only its cancelled flag changes;
-- a kept forecast is written once; an open shift changes only its status and version; a take
-- is inserted and deleted (let go); the inbox is append-only but for its retention purge.
GRANT USAGE ON SCHEMA "forecasting" TO "drive_app";
GRANT SELECT, INSERT ON TABLE "forecasting"."demand" TO "drive_app";
GRANT UPDATE ("cancelled") ON TABLE "forecasting"."demand" TO "drive_app";
GRANT SELECT, INSERT ON TABLE "forecasting"."snapshots" TO "drive_app";
GRANT SELECT, INSERT ON TABLE "forecasting"."open_shifts" TO "drive_app";
GRANT UPDATE ("status", "cancelled_at", "version") ON TABLE "forecasting"."open_shifts" TO "drive_app";
GRANT SELECT, INSERT, DELETE ON TABLE "forecasting"."open_shift_claims" TO "drive_app";
GRANT SELECT, INSERT, DELETE ON TABLE "forecasting"."inbox" TO "drive_app";

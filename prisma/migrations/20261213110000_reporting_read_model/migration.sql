-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- Reporting's read model (package 71), fed by subscribers to delivery's and dispatch's events
-- (each event handled once through reporting.inbox) and by payouts' record of a delivery's
-- courier pay: one row of facts per delivery, one row of dispatch facts per delivery and one row
-- of courier pay per delivered delivery. No recipient data: the drop-off's suburb only.

CREATE SCHEMA IF NOT EXISTS "reporting";

-- CreateTable
CREATE TABLE "reporting"."delivery_facts" (
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "delivery_id" UUID NOT NULL,
    "delivery_version" INTEGER NOT NULL,
    "number" INTEGER,
    "merchant_id" VARCHAR(64) NOT NULL,
    "seller_name" VARCHAR(200) NOT NULL,
    "service_area_code" VARCHAR(64) NOT NULL,
    "dropoff_suburb" VARCHAR(120),
    "mode" VARCHAR(12) NOT NULL,
    "temperature" VARCHAR(8) NOT NULL,
    "vehicle" VARCHAR(16) NOT NULL,
    "booked_at" TIMESTAMPTZ(6) NOT NULL,
    "window_end" TIMESTAMPTZ(6),
    "status" VARCHAR(20) NOT NULL,
    "courier_account_id" VARCHAR(64),
    "dispatch_opened_at" TIMESTAMPTZ(6),
    "assigned_at" TIMESTAMPTZ(6),
    "picked_up_at" TIMESTAMPTZ(6),
    "delivered_at" TIMESTAMPTZ(6),
    "failed_at" TIMESTAMPTZ(6),
    "cancelled_at" TIMESTAMPTZ(6),
    "failure_reason" VARCHAR(24),
    "cancel_reason" VARCHAR(24),
    "cold_breach" BOOLEAN NOT NULL,
    "fee_amount" BIGINT NOT NULL,
    "currency" VARCHAR(3) NOT NULL,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "delivery_facts_pkey" PRIMARY KEY ("market_id","delivery_id")
);

-- CreateTable
CREATE TABLE "reporting"."dispatch_facts" (
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "delivery_id" UUID NOT NULL,
    "offers_sent" INTEGER NOT NULL,
    "rounds" INTEGER NOT NULL,
    "accepted_round" INTEGER,
    "assign_method" VARCHAR(8),
    "exhausted" BOOLEAN NOT NULL,

    CONSTRAINT "dispatch_facts_pkey" PRIMARY KEY ("market_id","delivery_id")
);

-- CreateTable
CREATE TABLE "reporting"."courier_costs" (
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "delivery_id" UUID NOT NULL,
    "amount" BIGINT NOT NULL,
    "currency" VARCHAR(3) NOT NULL,

    CONSTRAINT "courier_costs_pkey" PRIMARY KEY ("market_id","delivery_id")
);

-- CreateTable
CREATE TABLE "reporting"."inbox" (
    "event_id" UUID NOT NULL,
    "handler" TEXT NOT NULL,
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "processed_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "inbox_pkey" PRIMARY KEY ("event_id","handler")
);

-- CreateIndex
CREATE INDEX "delivery_facts_market_id_booked_at_idx" ON "reporting"."delivery_facts"("market_id", "booked_at");

ALTER TABLE "reporting"."delivery_facts"
  ADD CONSTRAINT "delivery_facts_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "delivery_facts_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "delivery_facts_version_check" CHECK ("delivery_version" >= 1),
  ADD CONSTRAINT "delivery_facts_mode_check" CHECK ("mode" IN ('on_demand', 'scheduled')),
  ADD CONSTRAINT "delivery_facts_temperature_check" CHECK ("temperature" IN ('ambient', 'chilled', 'frozen')),
  ADD CONSTRAINT "delivery_facts_status_check" CHECK ("status" IN ('SCHEDULED', 'DISPATCHING', 'ASSIGNED', 'AT_PICKUP', 'PICKED_UP', 'AT_DROPOFF', 'DELIVERED', 'DELIVERY_FAILED', 'RETURNING', 'RETURNED', 'CANCELLED')),
  ADD CONSTRAINT "delivery_facts_failure_reason_check" CHECK ("failure_reason" IS NULL OR "failure_reason" IN ('recipient-not-home', 'wrong-address', 'recipient-refused', 'no-safe-place', 'damaged', 'other', 'courier-reported')),
  ADD CONSTRAINT "delivery_facts_cancel_reason_check" CHECK ("cancel_reason" IS NULL OR "cancel_reason" IN ('merchant-cancelled', 'operator-cancelled')),
  ADD CONSTRAINT "delivery_facts_fee_check" CHECK ("fee_amount" >= 0),
  ADD CONSTRAINT "delivery_facts_currency_check" CHECK ("currency" ~ '^[A-Z]{3}$');

ALTER TABLE "reporting"."dispatch_facts"
  ADD CONSTRAINT "dispatch_facts_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "dispatch_facts_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "dispatch_facts_counts_check" CHECK ("offers_sent" >= 0 AND "rounds" >= 0 AND COALESCE("accepted_round", 1) >= 1),
  ADD CONSTRAINT "dispatch_facts_method_check" CHECK ("assign_method" IS NULL OR "assign_method" IN ('offer', 'manual'));

ALTER TABLE "reporting"."courier_costs"
  ADD CONSTRAINT "courier_costs_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "courier_costs_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "courier_costs_amount_check" CHECK ("amount" >= 0),
  ADD CONSTRAINT "courier_costs_currency_check" CHECK ("currency" ~ '^[A-Z]{3}$');

ALTER TABLE "reporting"."inbox"
  ADD CONSTRAINT "inbox_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "inbox_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "inbox_handler_check" CHECK ("handler" ~ '^reporting\.[a-z0-9-]+$');

-- Grants (database-designer): facts change only by later events and are never deleted by the
-- application; courier pay is written once; the inbox is append-only but for its retention purge.
GRANT USAGE ON SCHEMA "reporting" TO "drive_app";
GRANT SELECT, INSERT ON TABLE "reporting"."delivery_facts" TO "drive_app";
GRANT UPDATE ("delivery_version", "number", "seller_name", "service_area_code", "dropoff_suburb", "mode", "temperature", "vehicle", "window_end", "status", "courier_account_id", "dispatch_opened_at", "assigned_at", "picked_up_at", "delivered_at", "failed_at", "cancelled_at", "failure_reason", "cancel_reason", "cold_breach", "fee_amount", "currency", "updated_at") ON TABLE "reporting"."delivery_facts" TO "drive_app";
GRANT SELECT, INSERT ON TABLE "reporting"."dispatch_facts" TO "drive_app";
GRANT UPDATE ("offers_sent", "rounds", "accepted_round", "assign_method", "exhausted") ON TABLE "reporting"."dispatch_facts" TO "drive_app";
GRANT SELECT, INSERT ON TABLE "reporting"."courier_costs" TO "drive_app";
GRANT SELECT, INSERT, DELETE ON TABLE "reporting"."inbox" TO "drive_app";

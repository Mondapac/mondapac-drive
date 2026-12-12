-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- Fleet's performance read model (handoff 66), fed by subscribers to delivery's and dispatch's
-- events (each event handled once through fleet.inbox): one row per delivery with the courier who
-- carries it and the times the figures need, one row per dispatch offer with how it ended, and
-- bookings per UTC hour for the shift plan's expected demand. The first two are kept 90 days and
-- the third 8 weeks (the daily fleet.purge-activity job deletes them; DELETE is granted to drive_app, the one application role).

-- CreateTable
CREATE TABLE "fleet"."delivery_activity" (
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "delivery_id" UUID NOT NULL,
    "courier_account_id" VARCHAR(64),
    "assigned_at" TIMESTAMPTZ(6),
    "picked_up_at" TIMESTAMPTZ(6),
    "delivered_at" TIMESTAMPTZ(6),
    "failed_at" TIMESTAMPTZ(6),
    "promised_end" TIMESTAMPTZ(6),
    "pickup_seconds" INTEGER,
    "drop_seconds" INTEGER,
    "on_time" BOOLEAN,
    "status_version" INTEGER NOT NULL,
    "revision" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "delivery_activity_pkey" PRIMARY KEY ("market_id","delivery_id")
);

-- CreateTable
CREATE TABLE "fleet"."offer_activity" (
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "offer_id" UUID NOT NULL,
    "courier_account_id" VARCHAR(64) NOT NULL,
    "sent_at" TIMESTAMPTZ(6),
    "outcome" VARCHAR(12),
    "outcome_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "offer_activity_pkey" PRIMARY KEY ("market_id","offer_id")
);

-- CreateTable
CREATE TABLE "fleet"."demand_hours" (
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "hour_start" TIMESTAMPTZ(6) NOT NULL,
    "bookings" INTEGER NOT NULL,

    CONSTRAINT "demand_hours_pkey" PRIMARY KEY ("market_id","hour_start")
);

-- CreateIndex
CREATE INDEX "delivery_activity_market_id_courier_account_id_delivered_at_idx" ON "fleet"."delivery_activity"("market_id", "courier_account_id", "delivered_at");

-- CreateIndex
CREATE INDEX "delivery_activity_market_id_courier_account_id_failed_at_idx" ON "fleet"."delivery_activity"("market_id", "courier_account_id", "failed_at");

-- CreateIndex
CREATE INDEX "delivery_activity_market_id_courier_account_id_picked_up_at_idx" ON "fleet"."delivery_activity"("market_id", "courier_account_id", "picked_up_at");

-- CreateIndex
CREATE INDEX "delivery_activity_market_id_created_at_idx" ON "fleet"."delivery_activity"("market_id", "created_at");

-- CreateIndex
CREATE INDEX "offer_activity_market_id_courier_account_id_sent_at_idx" ON "fleet"."offer_activity"("market_id", "courier_account_id", "sent_at");

-- CreateIndex
CREATE INDEX "offer_activity_market_id_courier_account_id_outcome_outcome_idx" ON "fleet"."offer_activity"("market_id", "courier_account_id", "outcome", "outcome_at");

-- CreateIndex
CREATE INDEX "offer_activity_market_id_created_at_idx" ON "fleet"."offer_activity"("market_id", "created_at");

ALTER TABLE "fleet"."delivery_activity"
  ADD CONSTRAINT "delivery_activity_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "delivery_activity_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "delivery_activity_versions_check" CHECK ("status_version" >= 0 AND "revision" >= 1),
  ADD CONSTRAINT "delivery_activity_courier_check" CHECK (("courier_account_id" IS NULL) = ("assigned_at" IS NULL)),
  ADD CONSTRAINT "delivery_activity_seconds_check" CHECK (COALESCE("pickup_seconds", 0) >= 0 AND COALESCE("drop_seconds", 0) >= 0);

ALTER TABLE "fleet"."offer_activity"
  ADD CONSTRAINT "offer_activity_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "offer_activity_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "offer_activity_outcome_check" CHECK (("outcome" IS NULL) = ("outcome_at" IS NULL)),
  ADD CONSTRAINT "offer_activity_outcome_value_check" CHECK ("outcome" IS NULL OR "outcome" IN ('accepted', 'declined', 'expired', 'withdrawn'));

ALTER TABLE "fleet"."demand_hours"
  ADD CONSTRAINT "demand_hours_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "demand_hours_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "demand_hours_hour_check" CHECK (EXTRACT(EPOCH FROM "hour_start")::bigint % 3600 = 0),
  ADD CONSTRAINT "demand_hours_bookings_check" CHECK ("bookings" >= 1);

-- Grants (database-designer): rows change only the columns later events fill, and are deleted
-- only by the retention purge.
GRANT SELECT, INSERT, DELETE ON TABLE "fleet"."delivery_activity" TO "drive_app";
GRANT UPDATE ("courier_account_id", "assigned_at", "picked_up_at", "delivered_at", "failed_at", "promised_end", "pickup_seconds", "drop_seconds", "on_time", "status_version", "revision") ON TABLE "fleet"."delivery_activity" TO "drive_app";
GRANT SELECT, INSERT, DELETE ON TABLE "fleet"."offer_activity" TO "drive_app";
GRANT UPDATE ("sent_at", "outcome", "outcome_at") ON TABLE "fleet"."offer_activity" TO "drive_app";
GRANT SELECT, INSERT, DELETE ON TABLE "fleet"."demand_hours" TO "drive_app";
GRANT UPDATE ("bookings") ON TABLE "fleet"."demand_hours" TO "drive_app";

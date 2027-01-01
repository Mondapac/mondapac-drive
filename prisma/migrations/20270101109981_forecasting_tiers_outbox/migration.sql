-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- Forecasting follow-ups (handoff 98): couriers' tiers as incentives publishes them (higher
-- tiers take new open shifts earlier), and forecasting's outbox (a new open shift is offered to
-- the area's gig couriers, one event each, which notifications pushes).

-- CreateTable
CREATE TABLE "forecasting"."courier_tiers" (
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "courier_account_id" VARCHAR(64) NOT NULL,
    "rank" SMALLINT NOT NULL,
    "changed_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "courier_tiers_pkey" PRIMARY KEY ("market_id","courier_account_id")
);

-- CreateTable
CREATE TABLE "forecasting"."outbox" (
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

-- CreateIndex
CREATE UNIQUE INDEX "outbox_market_id_aggregate_id_aggregate_version_key" ON "forecasting"."outbox"("market_id", "aggregate_id", "aggregate_version");

-- Hand-written CHECKs (Prisma cannot express them).
ALTER TABLE "forecasting"."courier_tiers"
  ADD CONSTRAINT "courier_tiers_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "courier_tiers_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "courier_tiers_rank_check" CHECK ("rank" BETWEEN 0 AND 20);

ALTER TABLE "forecasting"."outbox"
  ADD CONSTRAINT "outbox_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "outbox_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "outbox_type_check" CHECK ("type" ~ '^forecasting\.[a-z0-9-]+\.v[1-9][0-9]*$'),
  ADD CONSTRAINT "outbox_aggregate_type_check" CHECK ("aggregate_type" ~ '^[a-z][a-z0-9-]*$'),
  ADD CONSTRAINT "outbox_aggregate_version_check" CHECK ("aggregate_version" >= 1),
  ADD CONSTRAINT "outbox_correlation_id_check" CHECK ("correlation_id" ~ '^[A-Za-z0-9._-]{8,128}$'),
  ADD CONSTRAINT "outbox_payload_check" CHECK (jsonb_typeof("payload") = 'object');

-- The relay's claim (platform persistence design 6.1). Invisible to Prisma.
CREATE INDEX "outbox_market_id_event_id_unpublished_idx" ON "forecasting"."outbox" ("market_id", "event_id") WHERE "published_at" IS NULL;

-- Grants (database-designer): a tier row is inserted once and only its rank and time move; the
-- outbox envelope is append-only but for its publication mark.
GRANT SELECT, INSERT ON TABLE "forecasting"."courier_tiers" TO "drive_app";
GRANT UPDATE ("rank", "changed_at") ON TABLE "forecasting"."courier_tiers" TO "drive_app";
GRANT SELECT, INSERT, UPDATE ("published_at") ON TABLE "forecasting"."outbox" TO "drive_app";

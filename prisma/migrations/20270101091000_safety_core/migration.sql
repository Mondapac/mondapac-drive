-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- Courier safety (package 91): alerts for ops (emergencies, missed check-ins, long stops),
-- check-in timers, courier safety reports, unsafe zones, emergency contacts and the one latest
-- position safety keeps of a courier on a job.
-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "safety";

-- CreateTable
CREATE TABLE "safety"."alerts" (
    "id" UUID NOT NULL,
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "kind" VARCHAR(20) NOT NULL,
    "status" VARCHAR(16) NOT NULL,
    "shadow" BOOLEAN NOT NULL DEFAULT false,
    "courier_id" VARCHAR(64) NOT NULL,
    "delivery_id" UUID,
    "raised_at" TIMESTAMPTZ(6) NOT NULL,
    "answer_by" TIMESTAMPTZ(6),
    "last_lat" DOUBLE PRECISION,
    "last_lng" DOUBLE PRECISION,
    "last_accuracy" DOUBLE PRECISION,
    "last_at" TIMESTAMPTZ(6),
    "courier_safe_at" TIMESTAMPTZ(6),
    "acknowledged_by" VARCHAR(64),
    "acknowledged_at" TIMESTAMPTZ(6),
    "resolved_by" VARCHAR(64),
    "resolved_at" TIMESTAMPTZ(6),
    "resolution_note" VARCHAR(1000),
    "notified_at" TIMESTAMPTZ(6),
    "version" INTEGER NOT NULL,

    CONSTRAINT "alerts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "safety"."check_ins" (
    "id" UUID NOT NULL,
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "courier_id" VARCHAR(64) NOT NULL,
    "delivery_id" UUID,
    "reason" VARCHAR(16) NOT NULL,
    "status" VARCHAR(8) NOT NULL,
    "interval_minutes" INTEGER NOT NULL,
    "due_at" TIMESTAMPTZ(6) NOT NULL,
    "started_at" TIMESTAMPTZ(6) NOT NULL,
    "ended_at" TIMESTAMPTZ(6),
    "version" INTEGER NOT NULL,

    CONSTRAINT "check_ins_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "safety"."reports" (
    "id" UUID NOT NULL,
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "courier_id" VARCHAR(64) NOT NULL,
    "delivery_id" UUID NOT NULL,
    "kind" VARCHAR(24) NOT NULL,
    "stop" VARCHAR(8) NOT NULL,
    "note" VARCHAR(500),
    "address" VARCHAR(500) NOT NULL,
    "place" VARCHAR(120) NOT NULL,
    "service_area_code" VARCHAR(40) NOT NULL,
    "lat" DOUBLE PRECISION NOT NULL,
    "lng" DOUBLE PRECISION NOT NULL,
    "avoid_until" TIMESTAMPTZ(6),
    "status" VARCHAR(10) NOT NULL,
    "flagged_until" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL,
    "reviewed_by" VARCHAR(64),
    "reviewed_at" TIMESTAMPTZ(6),
    "review_note" VARCHAR(1000),
    "version" INTEGER NOT NULL,

    CONSTRAINT "reports_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "safety"."zones" (
    "id" UUID NOT NULL,
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "service_area_code" VARCHAR(40),
    "center_lat" DOUBLE PRECISION,
    "center_lng" DOUBLE PRECISION,
    "radius_metres" INTEGER,
    "reason" VARCHAR(300) NOT NULL,
    "starts_at" TIMESTAMPTZ(6) NOT NULL,
    "until" TIMESTAMPTZ(6) NOT NULL,
    "ended_at" TIMESTAMPTZ(6),
    "created_by" VARCHAR(64) NOT NULL,
    "ended_by" VARCHAR(64),
    "version" INTEGER NOT NULL,

    CONSTRAINT "zones_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "safety"."contacts" (
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "courier_id" VARCHAR(64) NOT NULL,
    "name" VARCHAR(100) NOT NULL,
    "phone" VARCHAR(24) NOT NULL,
    "relation" VARCHAR(40),
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "contacts_pkey" PRIMARY KEY ("market_id","courier_id")
);

-- CreateTable
CREATE TABLE "safety"."positions" (
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "courier_id" VARCHAR(64) NOT NULL,
    "delivery_id" UUID,
    "lat" DOUBLE PRECISION NOT NULL,
    "lng" DOUBLE PRECISION NOT NULL,
    "accuracy" DOUBLE PRECISION,
    "recorded_at" TIMESTAMPTZ(6) NOT NULL,
    "anchor_lat" DOUBLE PRECISION NOT NULL,
    "anchor_lng" DOUBLE PRECISION NOT NULL,
    "still_since" TIMESTAMPTZ(6) NOT NULL,
    "stops" JSONB NOT NULL,
    "long_stop_at" TIMESTAMPTZ(6),

    CONSTRAINT "positions_pkey" PRIMARY KEY ("market_id","courier_id")
);

-- CreateIndex
CREATE INDEX "alerts_market_id_status_raised_at_idx" ON "safety"."alerts"("market_id", "status", "raised_at");

-- CreateIndex
CREATE INDEX "alerts_market_id_courier_id_status_idx" ON "safety"."alerts"("market_id", "courier_id", "status");

-- CreateIndex
CREATE INDEX "check_ins_market_id_status_due_at_idx" ON "safety"."check_ins"("market_id", "status", "due_at");

-- CreateIndex
CREATE INDEX "check_ins_market_id_courier_id_status_idx" ON "safety"."check_ins"("market_id", "courier_id", "status");

-- CreateIndex
CREATE INDEX "reports_market_id_status_created_at_idx" ON "safety"."reports"("market_id", "status", "created_at");

-- CreateIndex
CREATE INDEX "reports_market_id_courier_id_avoid_until_idx" ON "safety"."reports"("market_id", "courier_id", "avoid_until");

-- CreateIndex
CREATE INDEX "reports_market_id_service_area_code_idx" ON "safety"."reports"("market_id", "service_area_code");

-- CreateIndex
CREATE INDEX "zones_market_id_until_idx" ON "safety"."zones"("market_id", "until");

-- CreateIndex
CREATE INDEX "positions_market_id_recorded_at_idx" ON "safety"."positions"("market_id", "recorded_at");


-- Hand-written CHECKs (Prisma cannot express them). Codes are the domain's closed lists.
ALTER TABLE "safety"."alerts"
  ADD CONSTRAINT "alerts_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "alerts_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "alerts_kind_check" CHECK ("kind" IN ('emergency', 'missed-check-in', 'long-stop')),
  ADD CONSTRAINT "alerts_status_check" CHECK ("status" IN ('checking', 'open', 'acknowledged', 'resolved', 'cancelled')),
  ADD CONSTRAINT "alerts_version_check" CHECK ("version" >= 1),
  ADD CONSTRAINT "alerts_point_check" CHECK (("last_lat" IS NULL) = ("last_lng" IS NULL) AND ("last_lat" IS NULL) = ("last_at" IS NULL));
ALTER TABLE "safety"."check_ins"
  ADD CONSTRAINT "check_ins_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "check_ins_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "check_ins_reason_check" CHECK ("reason" IN ('night', 'flagged-address')),
  ADD CONSTRAINT "check_ins_status_check" CHECK ("status" IN ('active', 'ended', 'missed')),
  ADD CONSTRAINT "check_ins_interval_check" CHECK ("interval_minutes" BETWEEN 1 AND 1440),
  ADD CONSTRAINT "check_ins_version_check" CHECK ("version" >= 1);
ALTER TABLE "safety"."reports"
  ADD CONSTRAINT "reports_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "reports_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "reports_kind_check" CHECK ("kind" IN ('aggressive-person', 'harassment', 'dangerous-animal', 'unsafe-access', 'unsafe-area', 'other')),
  ADD CONSTRAINT "reports_stop_check" CHECK ("stop" IN ('pickup', 'dropoff')),
  ADD CONSTRAINT "reports_status_check" CHECK ("status" IN ('new', 'reviewed', 'dismissed')),
  ADD CONSTRAINT "reports_version_check" CHECK ("version" >= 1);
ALTER TABLE "safety"."zones"
  ADD CONSTRAINT "zones_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "zones_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "zones_shape_check" CHECK (
    ("service_area_code" IS NOT NULL AND "center_lat" IS NULL AND "center_lng" IS NULL AND "radius_metres" IS NULL)
    OR ("service_area_code" IS NULL AND "center_lat" IS NOT NULL AND "center_lng" IS NOT NULL AND "radius_metres" BETWEEN 10 AND 50000)),
  ADD CONSTRAINT "zones_version_check" CHECK ("version" >= 1);
ALTER TABLE "safety"."contacts"
  ADD CONSTRAINT "contacts_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "contacts_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$');
ALTER TABLE "safety"."positions"
  ADD CONSTRAINT "positions_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "positions_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "positions_stops_check" CHECK (jsonb_typeof("stops") = 'array');

-- The application's grants: alerts, check-ins, reports and zones are never deleted (ops' record);
-- contacts and positions are the courier's and the retention sweep's to delete.
GRANT USAGE ON SCHEMA "safety" TO "drive_app";
GRANT SELECT, INSERT, UPDATE ON TABLE "safety"."alerts" TO "drive_app";
GRANT SELECT, INSERT, UPDATE ON TABLE "safety"."check_ins" TO "drive_app";
GRANT SELECT, INSERT, UPDATE ON TABLE "safety"."reports" TO "drive_app";
GRANT SELECT, INSERT, UPDATE ON TABLE "safety"."zones" TO "drive_app";
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "safety"."contacts" TO "drive_app";
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "safety"."positions" TO "drive_app";

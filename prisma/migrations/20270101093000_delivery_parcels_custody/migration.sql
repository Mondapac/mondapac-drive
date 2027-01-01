-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- Package 93: parcel labels and the chain of custody.

-- 1. The parcels of a delivery, one row each: the merchant's barcode, or a code Drive made for
--    its own label. Written once at booking; a delivery booked before this has none, and reads
--    as one Drive-labelled parcel.
CREATE TABLE "delivery"."parcels" (
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "delivery_id" UUID NOT NULL,
    "seq" SMALLINT NOT NULL,
    "code" VARCHAR(64) NOT NULL,
    "source" VARCHAR(8) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "parcels_pkey" PRIMARY KEY ("market_id", "delivery_id", "seq")
);

CREATE UNIQUE INDEX "parcels_market_id_delivery_id_code_key" ON "delivery"."parcels"("market_id", "delivery_id", "code");
-- "Which of my other jobs is this parcel for" (stacked and multi-drop routes).
CREATE INDEX "parcels_market_id_code_idx" ON "delivery"."parcels"("market_id", "code");

ALTER TABLE "delivery"."parcels"
  ADD CONSTRAINT "parcels_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "parcels_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "parcels_seq_check" CHECK ("seq" BETWEEN 1 AND 50),
  ADD CONSTRAINT "parcels_code_check" CHECK ("code" ~ '^[!-~]{1,64}$'),
  ADD CONSTRAINT "parcels_source_check" CHECK ("source" IN ('merchant', 'drive')),
  ADD CONSTRAINT "parcels_market_id_delivery_id_fkey" FOREIGN KEY ("market_id", "delivery_id")
    REFERENCES "delivery"."deliveries"("market_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- 2. The custody log: every scan, wrong parcel and dispatcher override, who, when and where.
--    Append-only. The point is the courier's position at the scan, rounded to about a metre.
CREATE TABLE "delivery"."custody_events" (
    "id" UUID NOT NULL,
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "delivery_id" UUID NOT NULL,
    "attempt" INTEGER NOT NULL,
    "step" VARCHAR(16) NOT NULL,
    "stage" VARCHAR(8),
    "code" VARCHAR(64),
    "parcel_seq" SMALLINT,
    "method" VARCHAR(8),
    "reason" VARCHAR(200),
    "actor_kind" VARCHAR(8) NOT NULL,
    "actor_id" VARCHAR(64) NOT NULL,
    "lat" DOUBLE PRECISION,
    "lng" DOUBLE PRECISION,
    "at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "custody_events_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "custody_events_market_id_id_key" ON "delivery"."custody_events"("market_id", "id");
CREATE INDEX "custody_events_market_id_delivery_id_at_idx" ON "delivery"."custody_events"("market_id", "delivery_id", "at");

ALTER TABLE "delivery"."custody_events"
  ADD CONSTRAINT "custody_events_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "custody_events_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "custody_events_attempt_check" CHECK ("attempt" BETWEEN 1 AND 20),
  ADD CONSTRAINT "custody_events_step_check" CHECK ("step" IN ('labelled', 'scanned', 'wrong_parcel', 'override')),
  ADD CONSTRAINT "custody_events_stage_check" CHECK ("stage" IS NULL OR "stage" IN ('pickup', 'dropoff')),
  ADD CONSTRAINT "custody_events_code_check" CHECK ("code" IS NULL OR "code" ~ '^[!-~]{1,64}$'),
  ADD CONSTRAINT "custody_events_method_check" CHECK ("method" IS NULL OR "method" IN ('camera', 'manual')),
  ADD CONSTRAINT "custody_events_actor_kind_check" CHECK ("actor_kind" IN ('courier', 'admin', 'merchant', 'system')),
  ADD CONSTRAINT "custody_events_point_check" CHECK (("lat" IS NULL) = ("lng" IS NULL) AND ("lat" IS NULL OR ("lat" BETWEEN -90 AND 90 AND "lng" BETWEEN -180 AND 180))),
  -- A manual entry and an override always say why.
  ADD CONSTRAINT "custody_events_reason_check" CHECK (("method" IS DISTINCT FROM 'manual' AND "step" <> 'override') OR "reason" IS NOT NULL),
  ADD CONSTRAINT "custody_events_market_id_delivery_id_fkey" FOREIGN KEY ("market_id", "delivery_id")
    REFERENCES "delivery"."deliveries"("market_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- Grants (database-designer): both tables are append-only for the application; only the
-- position of a custody entry is cleared, by the retention job, after the Market's
-- `scanning.pointRetentionDays` (Privacy Act).
GRANT SELECT, INSERT ON TABLE "delivery"."parcels" TO "drive_app";
GRANT SELECT, INSERT ON TABLE "delivery"."custody_events" TO "drive_app";
GRANT UPDATE ("lat", "lng") ON TABLE "delivery"."custody_events" TO "drive_app";

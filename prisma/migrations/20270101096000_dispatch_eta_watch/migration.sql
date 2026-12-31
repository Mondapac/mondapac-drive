-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- The delay watch (handoff 96): one row per watched delivery with its state at the last check
-- (on track, at risk, late), whom it told (once each) and its rescues. Ids, times and minutes
-- only: no position, address or contact. Kept after the delivery ends (closed).

-- CreateTable
CREATE TABLE "dispatch"."eta_watches" (
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "delivery_id" UUID NOT NULL,
    "state" VARCHAR(8) NOT NULL,
    "phase" VARCHAR(16) NOT NULL,
    "due_at" TIMESTAMPTZ(6) NOT NULL,
    "predicted_at" TIMESTAMPTZ(6),
    "courier_id" UUID,
    "temperature" VARCHAR(8) NOT NULL,
    "leg_seconds" INTEGER,
    "since" TIMESTAMPTZ(6),
    "checked_at" TIMESTAMPTZ(6) NOT NULL,
    "notified_recipient" BOOLEAN NOT NULL DEFAULT false,
    "notified_merchant" BOOLEAN NOT NULL DEFAULT false,
    "shadow_courier_id" UUID,
    "shadow_gain_minutes" INTEGER,
    "shadow_at" TIMESTAMPTZ(6),
    "rescue_courier_id" UUID,
    "rescue_method" VARCHAR(9),
    "rescue_at" TIMESTAMPTZ(6),
    "auto_rescues" INTEGER NOT NULL DEFAULT 0,
    "closed" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "eta_watches_pkey" PRIMARY KEY ("market_id","delivery_id")
);

-- CreateIndex
CREATE INDEX "eta_watches_market_id_closed_checked_at_idx" ON "dispatch"."eta_watches"("market_id", "closed", "checked_at");

-- Hand-written: value checks that mirror the domain.
ALTER TABLE "dispatch"."eta_watches"
  ADD CONSTRAINT "eta_watches_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "eta_watches_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "eta_watches_state_check" CHECK ("state" IN ('on-track', 'at-risk', 'late')),
  ADD CONSTRAINT "eta_watches_phase_check"
    CHECK ("phase" IN ('awaiting-courier', 'to-pickup', 'to-dropoff')),
  ADD CONSTRAINT "eta_watches_temperature_check"
    CHECK ("temperature" IN ('ambient', 'chilled', 'frozen')),
  ADD CONSTRAINT "eta_watches_leg_seconds_check" CHECK ("leg_seconds" IS NULL OR "leg_seconds" >= 0),
  ADD CONSTRAINT "eta_watches_shadow_check" CHECK (
    ("shadow_courier_id" IS NULL) = ("shadow_gain_minutes" IS NULL)
    AND ("shadow_courier_id" IS NULL) = ("shadow_at" IS NULL)),
  ADD CONSTRAINT "eta_watches_rescue_check" CHECK (
    ("rescue_courier_id" IS NULL) = ("rescue_method" IS NULL)
    AND ("rescue_courier_id" IS NULL) = ("rescue_at" IS NULL)
    AND ("rescue_method" IS NULL OR "rescue_method" IN ('manual', 'automatic'))),
  ADD CONSTRAINT "eta_watches_auto_rescues_check" CHECK ("auto_rescues" BETWEEN 0 AND 10);

-- Grants (database-designer): a row is added once per delivery and its check columns change;
-- never deleted (its notices must stay told).
GRANT SELECT, INSERT ON TABLE "dispatch"."eta_watches" TO "drive_app";
GRANT UPDATE ("state", "phase", "due_at", "predicted_at", "courier_id", "temperature",
  "leg_seconds", "since", "checked_at", "notified_recipient", "notified_merchant",
  "shadow_courier_id", "shadow_gain_minutes", "shadow_at", "rescue_courier_id", "rescue_method",
  "rescue_at", "auto_rescues", "closed") ON TABLE "dispatch"."eta_watches" TO "drive_app";

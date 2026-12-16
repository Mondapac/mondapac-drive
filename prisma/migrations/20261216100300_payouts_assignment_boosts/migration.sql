-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- Pay boost paid (owner card, 2026-12-16): payouts remembers the boost an assignment carried
-- (from dispatch's courier-assigned event) so the delivered earning can add it. One row per
-- delivery and courier: a courier reassigned away keeps nothing from someone else's boost.
-- Append-only.

-- CreateTable
CREATE TABLE "payouts"."assignment_boosts" (
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "delivery_id" VARCHAR(64) NOT NULL,
    "courier_id" VARCHAR(64) NOT NULL,
    "percent" INTEGER NOT NULL,
    "cap_minor" BIGINT NOT NULL,
    "currency" VARCHAR(3) NOT NULL,
    "recorded_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "assignment_boosts_pkey" PRIMARY KEY ("market_id","delivery_id","courier_id")
);

-- Hand-written: value checks that mirror the domain.
ALTER TABLE "payouts"."assignment_boosts"
  ADD CONSTRAINT "assignment_boosts_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "assignment_boosts_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "assignment_boosts_currency_check" CHECK ("currency" ~ '^[A-Z]{3}$'),
  ADD CONSTRAINT "assignment_boosts_percent_check" CHECK ("percent" BETWEEN 1 AND 100),
  ADD CONSTRAINT "assignment_boosts_cap_check" CHECK ("cap_minor" >= 0);

GRANT SELECT, INSERT ON TABLE "payouts"."assignment_boosts" TO "drive_app";

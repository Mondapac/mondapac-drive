-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- AI gateway lite (handoff 84; lite copy of the marketplace's platform AI usage tables): the
-- usage record of every model call, the budget counters and the budget reservations. No text,
-- person, IP or record id in any table. Platform-table rule: schema platform, prefix ai_,
-- market_id leading every key, access only through platform/persistence/ai-usage/.

CREATE TABLE "platform"."ai_calls" (
    "id" UUID NOT NULL,
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "occurred_at" TIMESTAMPTZ(6) NOT NULL,
    "day" DATE NOT NULL,
    "capability" VARCHAR(100) NOT NULL,
    "provider" VARCHAR(40) NOT NULL,
    "model" VARCHAR(200) NOT NULL,
    "attempt" SMALLINT NOT NULL,
    "input_tokens" INTEGER NOT NULL,
    "output_tokens" INTEGER NOT NULL,
    "cost_micro_usd" BIGINT NOT NULL,
    "latency_ms" INTEGER NOT NULL,
    "outcome" VARCHAR(20) NOT NULL,

    CONSTRAINT "ai_calls_pkey" PRIMARY KEY ("id")
);

-- One UPDATE per reservation and per settle on the same few rows: fillfactor leaves room for HOT
-- updates, and autovacuum runs early.
CREATE TABLE "platform"."ai_budget_counters" (
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "period" VARCHAR(5) NOT NULL,
    "period_start" DATE NOT NULL,
    "scope" VARCHAR(10) NOT NULL,
    "scope_key" VARCHAR(100) NOT NULL,
    "held_micro_usd" BIGINT NOT NULL DEFAULT 0,
    "spent_micro_usd" BIGINT NOT NULL DEFAULT 0,

    CONSTRAINT "ai_budget_counters_pkey" PRIMARY KEY ("market_id","period_start","period","scope","scope_key")
) WITH (fillfactor = 70, autovacuum_vacuum_scale_factor = 0.01);

CREATE TABLE "platform"."ai_budget_reservations" (
    "id" UUID NOT NULL,
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "day" DATE NOT NULL,
    "capability" VARCHAR(100) NOT NULL,
    "estimate_micro_usd" BIGINT NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL,
    "expires_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "ai_budget_reservations_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "ai_calls_market_id_occurred_at_id_idx" ON "platform"."ai_calls"("market_id", "occurred_at", "id");
CREATE INDEX "ai_budget_reservations_market_id_expires_at_id_idx" ON "platform"."ai_budget_reservations"("market_id", "expires_at", "id");

-- Hand-written: closed values and non-negative counts.
ALTER TABLE "platform"."ai_calls"
  ADD CONSTRAINT "ai_calls_capability_check"
    CHECK ("capability" ~ '^[a-z][a-z0-9]*(-[a-z0-9]+)*(\.[a-z][a-z0-9]*(-[a-z0-9]+)*)+$'),
  ADD CONSTRAINT "ai_calls_outcome_check"
    CHECK ("outcome" IN ('ok', 'timeout', 'unavailable', 'rate-limited', 'rejected')),
  ADD CONSTRAINT "ai_calls_attempt_check" CHECK ("attempt" BETWEEN 1 AND 10),
  ADD CONSTRAINT "ai_calls_counts_check" CHECK (
    "input_tokens" >= 0 AND "output_tokens" >= 0 AND "cost_micro_usd" >= 0 AND "latency_ms" >= 0);

ALTER TABLE "platform"."ai_budget_counters"
  ADD CONSTRAINT "ai_budget_counters_period_check" CHECK (
    ("period" = 'day') OR ("period" = 'month' AND EXTRACT(DAY FROM "period_start") = 1)),
  ADD CONSTRAINT "ai_budget_counters_scope_check" CHECK (
    ("scope" = 'market' AND "scope_key" = '')
    OR ("scope" = 'capability'
        AND "scope_key" ~ '^[a-z][a-z0-9]*(-[a-z0-9]+)*(\.[a-z][a-z0-9]*(-[a-z0-9]+)*)+$')),
  -- Settled spend is part of what is held; neither is ever negative.
  ADD CONSTRAINT "ai_budget_counters_amounts_check" CHECK (
    "spent_micro_usd" >= 0 AND "held_micro_usd" >= "spent_micro_usd");

ALTER TABLE "platform"."ai_budget_reservations"
  ADD CONSTRAINT "ai_budget_reservations_capability_check"
    CHECK ("capability" ~ '^[a-z][a-z0-9]*(-[a-z0-9]+)*(\.[a-z][a-z0-9]*(-[a-z0-9]+)*)+$'),
  ADD CONSTRAINT "ai_budget_reservations_estimate_check" CHECK ("estimate_micro_usd" >= 0),
  ADD CONSTRAINT "ai_budget_reservations_expiry_check" CHECK ("expires_at" > "created_at");

-- Grants: only what platform/persistence/ai-usage/ runs. Calls are inserted and purged, never
-- changed; counters are created, counted and purged; reservations are created and deleted.
GRANT SELECT, INSERT, DELETE ON TABLE "platform"."ai_calls" TO "drive_app";
GRANT SELECT, INSERT, DELETE ON TABLE "platform"."ai_budget_counters" TO "drive_app";
GRANT UPDATE ("held_micro_usd", "spent_micro_usd") ON TABLE "platform"."ai_budget_counters" TO "drive_app";
GRANT SELECT, INSERT, DELETE ON TABLE "platform"."ai_budget_reservations" TO "drive_app";

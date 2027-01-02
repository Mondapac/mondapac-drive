-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- Integrity (handoff 99): fraud and integrity signals about couriers, the review queue of cases
-- only a person decides, and the raw observations the counting detectors look back over (each
-- event handled once through integrity.inbox). No name, phone, address or coordinate: evidence
-- is numbers and codes; devices and addresses are keyed hashes. Retention by Market setting.

-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "integrity";

-- CreateTable
CREATE TABLE "integrity"."signals" (
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "id" UUID NOT NULL,
    "courier_account_id" VARCHAR(64) NOT NULL,
    "kind" VARCHAR(32) NOT NULL,
    "mode" VARCHAR(8) NOT NULL,
    "score" INTEGER NOT NULL,
    "delivery_id" UUID,
    "subject_key" VARCHAR(128) NOT NULL,
    "evidence" JSONB NOT NULL,
    "detected_at" TIMESTAMPTZ(6) NOT NULL,
    "case_id" UUID,

    CONSTRAINT "signals_pkey" PRIMARY KEY ("market_id","id")
);

-- CreateTable
CREATE TABLE "integrity"."cases" (
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "id" UUID NOT NULL,
    "courier_account_id" VARCHAR(64) NOT NULL,
    "status" VARCHAR(8) NOT NULL,
    "score" INTEGER NOT NULL,
    "signal_count" INTEGER NOT NULL,
    "opened_at" TIMESTAMPTZ(6) NOT NULL,
    "last_signal_at" TIMESTAMPTZ(6) NOT NULL,
    "decision" VARCHAR(16),
    "reason" VARCHAR(500),
    "decided_by" VARCHAR(64),
    "decided_at" TIMESTAMPTZ(6),
    "photo_proof_until" TIMESTAMPTZ(6),
    "version" INTEGER NOT NULL,

    CONSTRAINT "cases_pkey" PRIMARY KEY ("market_id","id")
);

-- CreateTable
CREATE TABLE "integrity"."observations" (
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "id" UUID NOT NULL,
    "kind" VARCHAR(24) NOT NULL,
    "courier_account_id" VARCHAR(64) NOT NULL,
    "key" VARCHAR(128),
    "delivery_id" UUID,
    "at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "observations_pkey" PRIMARY KEY ("market_id","id")
);

-- CreateTable
CREATE TABLE "integrity"."inbox" (
    "event_id" UUID NOT NULL,
    "handler" TEXT NOT NULL,
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "processed_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "inbox_pkey" PRIMARY KEY ("event_id","handler")
);

-- CreateIndex
CREATE INDEX "signals_market_id_courier_account_id_kind_subject_key_detec_idx" ON "integrity"."signals"("market_id", "courier_account_id", "kind", "subject_key", "detected_at");

-- CreateIndex
CREATE INDEX "signals_market_id_case_id_idx" ON "integrity"."signals"("market_id", "case_id");

-- CreateIndex
CREATE INDEX "signals_market_id_detected_at_idx" ON "integrity"."signals"("market_id", "detected_at");

-- CreateIndex
CREATE INDEX "cases_market_id_status_score_idx" ON "integrity"."cases"("market_id", "status", "score");

-- CreateIndex
CREATE INDEX "cases_market_id_courier_account_id_photo_proof_until_idx" ON "integrity"."cases"("market_id", "courier_account_id", "photo_proof_until");

-- CreateIndex
CREATE INDEX "observations_market_id_kind_courier_account_id_at_idx" ON "integrity"."observations"("market_id", "kind", "courier_account_id", "at");

-- CreateIndex
CREATE INDEX "observations_market_id_kind_key_at_idx" ON "integrity"."observations"("market_id", "kind", "key", "at");

-- CreateIndex
CREATE INDEX "observations_market_id_at_idx" ON "integrity"."observations"("market_id", "at");


-- One open case per courier and Market. Invisible to Prisma.
CREATE UNIQUE INDEX "cases_market_id_courier_account_id_open_key" ON "integrity"."cases" ("market_id", "courier_account_id") WHERE "status" = 'open';

ALTER TABLE "integrity"."signals"
  ADD CONSTRAINT "signals_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "signals_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "signals_kind_check" CHECK ("kind" IN ('mock-location', 'device-tampered', 'impossible-speed', 'far-drop-off', 'no-stop', 'shared-device', 'account-sharing', 'boost-abuse', 'tip-abuse', 'repeated-not-delivered')),
  ADD CONSTRAINT "signals_mode_check" CHECK ("mode" IN ('shadow', 'on')),
  ADD CONSTRAINT "signals_score_check" CHECK ("score" BETWEEN 0 AND 100),
  ADD CONSTRAINT "signals_case_check" CHECK ("mode" = 'on' OR "case_id" IS NULL),
  ADD CONSTRAINT "signals_evidence_check" CHECK (jsonb_typeof("evidence") = 'object' AND octet_length("evidence"::text) <= 2000);

ALTER TABLE "integrity"."cases"
  ADD CONSTRAINT "cases_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "cases_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "cases_status_check" CHECK ("status" IN ('open', 'decided')),
  ADD CONSTRAINT "cases_decision_check" CHECK (("status" = 'open' AND "decision" IS NULL AND "decided_at" IS NULL AND "decided_by" IS NULL) OR ("status" = 'decided' AND "decision" IN ('warn', 'require-photo', 'suspend', 'dismiss') AND "decided_at" IS NOT NULL AND "decided_by" IS NOT NULL AND "reason" IS NOT NULL)),
  ADD CONSTRAINT "cases_photo_check" CHECK ("photo_proof_until" IS NULL OR "decision" = 'require-photo'),
  ADD CONSTRAINT "cases_counts_check" CHECK ("score" >= 0 AND "signal_count" >= 1 AND "version" >= 1);

ALTER TABLE "integrity"."observations"
  ADD CONSTRAINT "observations_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "observations_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "observations_kind_check" CHECK ("kind" IN ('device', 'declined', 'boosted-after-decline', 'failed-at-address'));

ALTER TABLE "integrity"."inbox"
  ADD CONSTRAINT "inbox_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "inbox_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "inbox_handler_check" CHECK ("handler" ~ '^integrity\.[a-z0-9-]+$');

-- Grants (database-designer): signals and observations are written once and deleted only by the
-- retention purge; a case changes by a new signal or a person's decision, and a decided case
-- goes with the purge; the inbox is append-only but for its retention purge.
GRANT USAGE ON SCHEMA "integrity" TO "drive_app";
GRANT SELECT, INSERT, DELETE ON TABLE "integrity"."signals" TO "drive_app";
GRANT SELECT, INSERT, DELETE ON TABLE "integrity"."cases" TO "drive_app";
GRANT UPDATE ("status", "score", "signal_count", "last_signal_at", "decision", "reason", "decided_by", "decided_at", "photo_proof_until", "version") ON TABLE "integrity"."cases" TO "drive_app";
GRANT SELECT, INSERT, DELETE ON TABLE "integrity"."observations" TO "drive_app";
GRANT SELECT, INSERT, DELETE ON TABLE "integrity"."inbox" TO "drive_app";

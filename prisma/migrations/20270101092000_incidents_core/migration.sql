-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- Incidents and claims (handoff 92): incidents, their evidence and timeline (append-only), and
-- the module's outbox and inbox.

-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "incidents";

-- CreateTable
CREATE TABLE "incidents"."incidents" (
    "id" UUID NOT NULL,
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "type" VARCHAR(24) NOT NULL,
    "source" VARCHAR(12) NOT NULL,
    "status" VARCHAR(16) NOT NULL,
    "summary" VARCHAR(1000) NOT NULL,
    "delivery_id" UUID,
    "delivery_number" INTEGER,
    "merchant_id" VARCHAR(64),
    "seller_name" VARCHAR(200),
    "courier_id" VARCHAR(64),
    "reported_by" VARCHAR(64) NOT NULL,
    "reported_at" TIMESTAMPTZ(6) NOT NULL,
    "idempotency_key" VARCHAR(100),
    "due_at" TIMESTAMPTZ(6) NOT NULL,
    "owner_id" VARCHAR(64),
    "resolution" VARCHAR(12),
    "resolution_note" VARCHAR(1000),
    "resolved_by" VARCHAR(64),
    "resolved_at" TIMESTAMPTZ(6),
    "closed_by" VARCHAR(64),
    "closed_at" TIMESTAMPTZ(6),
    "credit_amount" BIGINT,
    "credit_currency" VARCHAR(3),
    "credit_status" VARCHAR(10),
    "credit_id" UUID,
    "credit_proposed_by" VARCHAR(64),
    "credit_decided_by" VARCHAR(64),
    "credit_decided_at" TIMESTAMPTZ(6),
    "adjustment_amount" BIGINT,
    "adjustment_entry_id" UUID,
    "adjusted_by" VARCHAR(64),
    "adjusted_at" TIMESTAMPTZ(6),
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "version" INTEGER NOT NULL,

    CONSTRAINT "incidents_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "incidents"."evidence" (
    "id" UUID NOT NULL,
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "incident_id" UUID NOT NULL,
    "kind" VARCHAR(16) NOT NULL,
    "reference" VARCHAR(300),
    "note" VARCHAR(500),
    "added_by" VARCHAR(64) NOT NULL,
    "added_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "evidence_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "incidents"."activity" (
    "id" UUID NOT NULL,
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "incident_id" UUID NOT NULL,
    "kind" VARCHAR(24) NOT NULL,
    "actor" VARCHAR(64) NOT NULL,
    "note" VARCHAR(1000),
    "data" JSONB,
    "occurred_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "activity_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "incidents"."outbox" (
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

-- CreateTable
CREATE TABLE "incidents"."inbox" (
    "event_id" UUID NOT NULL,
    "handler" TEXT NOT NULL,
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "processed_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "inbox_pkey" PRIMARY KEY ("event_id","handler")
);

-- CreateIndex
CREATE INDEX "incidents_market_id_status_due_at_idx" ON "incidents"."incidents"("market_id", "status", "due_at");

-- CreateIndex
CREATE INDEX "incidents_market_id_reported_at_idx" ON "incidents"."incidents"("market_id", "reported_at");

-- CreateIndex
CREATE INDEX "incidents_market_id_delivery_id_idx" ON "incidents"."incidents"("market_id", "delivery_id");

-- CreateIndex
CREATE UNIQUE INDEX "incidents_market_id_id_key" ON "incidents"."incidents"("market_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "incidents_market_id_reported_by_idempotency_key_key" ON "incidents"."incidents"("market_id", "reported_by", "idempotency_key");

-- CreateIndex
CREATE INDEX "evidence_market_id_incident_id_added_at_idx" ON "incidents"."evidence"("market_id", "incident_id", "added_at");

-- CreateIndex
CREATE INDEX "activity_market_id_incident_id_occurred_at_idx" ON "incidents"."activity"("market_id", "incident_id", "occurred_at");

-- CreateIndex
CREATE UNIQUE INDEX "outbox_market_id_aggregate_id_aggregate_version_key" ON "incidents"."outbox"("market_id", "aggregate_id", "aggregate_version");

-- Hand-written CHECKs (Prisma cannot express them). Codes are the domain's closed lists.
ALTER TABLE "incidents"."incidents"
  ADD CONSTRAINT "incidents_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "incidents_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "incidents_type_check" CHECK ("type" IN ('damaged', 'missing-item', 'not-received', 'late', 'cold-chain-breach', 'courier-conduct', 'recipient-conduct', 'vehicle-accident', 'safety')),
  ADD CONSTRAINT "incidents_source_check" CHECK ("source" IN ('panel', 'courier', 'merchant', 'tracking')),
  ADD CONSTRAINT "incidents_status_check" CHECK ("status" IN ('open', 'investigating', 'resolved', 'closed')),
  ADD CONSTRAINT "incidents_summary_check" CHECK (char_length(btrim("summary")) >= 1),
  ADD CONSTRAINT "incidents_idempotency_key_check" CHECK ("idempotency_key" IS NULL OR "idempotency_key" ~ '^[A-Za-z0-9._:-]{8,100}$'),
  ADD CONSTRAINT "incidents_due_at_check" CHECK ("due_at" > "reported_at"),
  ADD CONSTRAINT "incidents_delivery_number_check" CHECK ("delivery_number" IS NULL OR "delivery_number" >= 1),
  ADD CONSTRAINT "incidents_resolution_check" CHECK (
    ("resolution" IS NULL OR "resolution" IN ('credit', 'no-credit'))
    AND (("status" IN ('resolved', 'closed')) = ("resolution" IS NOT NULL))
    AND (("resolution" IS NULL) = ("resolved_at" IS NULL))
    AND (("resolved_at" IS NULL) = ("resolved_by" IS NULL))),
  ADD CONSTRAINT "incidents_closed_check" CHECK (
    ("status" = 'closed') = ("closed_at" IS NOT NULL)
    AND (("closed_at" IS NULL) = ("closed_by" IS NULL))),
  -- A credit is above zero, in a currency, proposed by someone; decided ones name who decided.
  ADD CONSTRAINT "incidents_credit_check" CHECK (
    ("credit_status" IS NULL AND "credit_amount" IS NULL AND "credit_currency" IS NULL
      AND "credit_id" IS NULL AND "credit_proposed_by" IS NULL
      AND "credit_decided_by" IS NULL AND "credit_decided_at" IS NULL)
    OR ("credit_status" IN ('pending', 'approved', 'rejected') AND "credit_amount" > 0
      AND "credit_currency" ~ '^[A-Z]{3}$' AND "credit_id" IS NOT NULL
      AND "credit_proposed_by" IS NOT NULL
      AND ("credit_status" = 'pending') = ("credit_decided_at" IS NULL)
      AND ("credit_decided_at" IS NULL) = ("credit_decided_by" IS NULL))),
  -- An approved credit is the outcome of a resolved incident with a credit.
  ADD CONSTRAINT "incidents_credit_resolution_check" CHECK (
    COALESCE("resolution" = 'credit', false) = COALESCE("credit_status" = 'approved', false)),
  ADD CONSTRAINT "incidents_adjustment_check" CHECK (
    ("adjustment_amount" IS NULL AND "adjustment_entry_id" IS NULL AND "adjusted_by" IS NULL AND "adjusted_at" IS NULL)
    OR ("adjustment_amount" <> 0 AND "adjustment_entry_id" IS NOT NULL AND "adjusted_by" IS NOT NULL AND "adjusted_at" IS NOT NULL)),
  ADD CONSTRAINT "incidents_version_check" CHECK ("version" >= 1);

-- One credit per delivery (billing books one credit line per delivery): a second incident of the
-- same delivery cannot propose another while one is pending or approved. Invisible to Prisma.
CREATE UNIQUE INDEX "incidents_market_id_delivery_id_credit_key" ON "incidents"."incidents" ("market_id", "delivery_id") WHERE "credit_status" IN ('pending', 'approved');

ALTER TABLE "incidents"."evidence"
  ADD CONSTRAINT "evidence_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "evidence_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "evidence_kind_check" CHECK ("kind" IN ('proof-photo', 'temperature-log', 'gps-trail', 'chat', 'photo', 'document', 'note')),
  ADD CONSTRAINT "evidence_content_check" CHECK ("reference" IS NOT NULL OR "note" IS NOT NULL);

ALTER TABLE "incidents"."activity"
  ADD CONSTRAINT "activity_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "activity_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "activity_kind_check" CHECK ("kind" IN ('reported', 'investigating', 'owner-changed', 'note', 'evidence-added', 'resolved', 'credit-proposed', 'credit-approved', 'credit-rejected', 'courier-adjusted', 'reopened', 'closed')),
  ADD CONSTRAINT "activity_data_check" CHECK ("data" IS NULL OR jsonb_typeof("data") = 'object');

ALTER TABLE "incidents"."outbox"
  ADD CONSTRAINT "outbox_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "outbox_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "outbox_type_check" CHECK ("type" ~ '^incidents\.[a-z0-9-]+\.v[1-9][0-9]*$'),
  ADD CONSTRAINT "outbox_aggregate_type_check" CHECK ("aggregate_type" ~ '^[a-z][a-z0-9-]*$'),
  ADD CONSTRAINT "outbox_aggregate_version_check" CHECK ("aggregate_version" >= 1),
  ADD CONSTRAINT "outbox_correlation_id_check" CHECK ("correlation_id" ~ '^[A-Za-z0-9._-]{8,128}$'),
  ADD CONSTRAINT "outbox_payload_check" CHECK (jsonb_typeof("payload") = 'object');

-- The relay's claim (platform persistence design 6.1). Invisible to Prisma.
CREATE INDEX "outbox_market_id_event_id_unpublished_idx" ON "incidents"."outbox" ("market_id", "event_id") WHERE "published_at" IS NULL;

ALTER TABLE "incidents"."inbox"
  ADD CONSTRAINT "inbox_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "inbox_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "inbox_handler_check" CHECK ("handler" ~ '^incidents\.[a-z0-9-]+$');

-- Grants (database-designer): what was reported (type, source, delivery facts, reporter, time)
-- never changes; the lifecycle, owner, outcome and money columns do. Evidence and the timeline
-- are append-only; the outbox envelope is immutable and the inbox append-only (the retention
-- job also deletes handled inbox rows). Nothing is deleted.
GRANT USAGE ON SCHEMA "incidents" TO "drive_app";
GRANT SELECT, INSERT ON TABLE "incidents"."incidents" TO "drive_app";
GRANT UPDATE ("status", "due_at", "owner_id", "resolution", "resolution_note", "resolved_by", "resolved_at", "closed_by", "closed_at", "credit_amount", "credit_currency", "credit_status", "credit_id", "credit_proposed_by", "credit_decided_by", "credit_decided_at", "adjustment_amount", "adjustment_entry_id", "adjusted_by", "adjusted_at", "updated_at", "version") ON TABLE "incidents"."incidents" TO "drive_app";
GRANT SELECT, INSERT ON TABLE "incidents"."evidence" TO "drive_app";
GRANT SELECT, INSERT ON TABLE "incidents"."activity" TO "drive_app";
GRANT SELECT, INSERT, UPDATE ("published_at") ON TABLE "incidents"."outbox" TO "drive_app";
GRANT SELECT, INSERT, DELETE ON TABLE "incidents"."inbox" TO "drive_app";

-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- Billing (package 67): the settlement of Drive's delivery fees with the marketplace. Fee lines
-- (an append-only ledger of delivery fees, cancellation fees and credits), the statements that
-- gather a period's lines, and the module's outbox and inbox.

-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "billing";

-- CreateTable
CREATE TABLE "billing"."fee_lines" (
    "id" UUID NOT NULL,
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "merchant_id" VARCHAR(64) NOT NULL,
    "delivery_id" UUID NOT NULL,
    "kind" VARCHAR(24) NOT NULL,
    "source_id" VARCHAR(64) NOT NULL,
    "amount" BIGINT NOT NULL,
    "tax" BIGINT NOT NULL,
    "currency" VARCHAR(3) NOT NULL,
    "checkout_fee_amount" BIGINT,
    "delivery_number" BIGINT,
    "external_reference" VARCHAR(128) NOT NULL,
    "seller_name" VARCHAR(120) NOT NULL,
    "occurred_at" TIMESTAMPTZ(6) NOT NULL,
    "statement_id" UUID,
    "capped" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "fee_lines_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "billing"."statements" (
    "id" UUID NOT NULL,
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "merchant_id" VARCHAR(64) NOT NULL,
    "period" VARCHAR(8) NOT NULL,
    "period_start" DATE NOT NULL,
    "period_end" DATE NOT NULL,
    "status" VARCHAR(8) NOT NULL,
    "currency" VARCHAR(3) NOT NULL,
    "net" BIGINT NOT NULL,
    "tax" BIGINT NOT NULL,
    "gross" BIGINT NOT NULL,
    "checkout_total" BIGINT NOT NULL,
    "checkout_reported_count" INTEGER NOT NULL,
    "line_count" INTEGER NOT NULL,
    "prepared_by" VARCHAR(64) NOT NULL,
    "prepared_at" TIMESTAMPTZ(6) NOT NULL,
    "issued_by" VARCHAR(64),
    "issued_at" TIMESTAMPTZ(6),
    "version" INTEGER NOT NULL,

    CONSTRAINT "statements_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "billing"."outbox" (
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
CREATE TABLE "billing"."inbox" (
    "event_id" UUID NOT NULL,
    "handler" TEXT NOT NULL,
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "processed_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "inbox_pkey" PRIMARY KEY ("event_id","handler")
);

-- CreateIndex
CREATE UNIQUE INDEX "fee_lines_market_id_kind_source_id_key" ON "billing"."fee_lines"("market_id", "kind", "source_id");

-- CreateIndex
CREATE INDEX "fee_lines_market_id_merchant_id_statement_id_occurred_at_idx" ON "billing"."fee_lines"("market_id", "merchant_id", "statement_id", "occurred_at");

-- CreateIndex
CREATE INDEX "fee_lines_market_id_statement_id_idx" ON "billing"."fee_lines"("market_id", "statement_id");

-- CreateIndex
CREATE INDEX "fee_lines_market_id_delivery_id_idx" ON "billing"."fee_lines"("market_id", "delivery_id");

-- CreateIndex
CREATE UNIQUE INDEX "statements_market_id_id_key" ON "billing"."statements"("market_id", "id");

-- CreateIndex
CREATE INDEX "statements_market_id_status_period_start_idx" ON "billing"."statements"("market_id", "status", "period_start");

-- CreateIndex
CREATE UNIQUE INDEX "statements_market_id_merchant_id_period_period_start_key" ON "billing"."statements"("market_id", "merchant_id", "period", "period_start");

-- CreateIndex
CREATE UNIQUE INDEX "outbox_market_id_aggregate_id_aggregate_version_key" ON "billing"."outbox"("market_id", "aggregate_id", "aggregate_version");

-- Hand-written CHECKs (Prisma cannot express them). Codes are the domain's closed lists.
ALTER TABLE "billing"."fee_lines"
  ADD CONSTRAINT "fee_lines_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "fee_lines_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "fee_lines_kind_check" CHECK ("kind" IN ('delivery-fee', 'cancellation-fee', 'credit')),
  ADD CONSTRAINT "fee_lines_source_id_check" CHECK ("source_id" ~ '^[A-Za-z0-9._:-]{1,64}$'),
  ADD CONSTRAINT "fee_lines_currency_check" CHECK ("currency" ~ '^[A-Z]{3}$'),
  -- A fee is above zero and a credit below it; the tax is inside the amount, with its sign.
  ADD CONSTRAINT "fee_lines_amount_check" CHECK (
    (("kind" = 'credit') AND "amount" < 0 AND "tax" <= 0 AND "tax" >= "amount")
    OR (("kind" <> 'credit') AND "amount" > 0 AND "tax" >= 0 AND "tax" <= "amount")),
  ADD CONSTRAINT "fee_lines_checkout_fee_check" CHECK (
    "checkout_fee_amount" IS NULL OR ("checkout_fee_amount" >= 0 AND "kind" = 'delivery-fee')),
  ADD CONSTRAINT "fee_lines_capped_check" CHECK (NOT "capped" OR "kind" = 'credit'),
  ADD CONSTRAINT "fee_lines_delivery_number_check" CHECK ("delivery_number" IS NULL OR "delivery_number" >= 1);

-- A delivery is billed one delivery fee, one cancellation fee and one credit at most (the other
-- half of the dedup: the first is (market_id, kind, source_id)); delivery allows one credit
-- request per delivery, and this keeps two racing credit lines out whatever the application does.
-- Invisible to Prisma.
CREATE UNIQUE INDEX "fee_lines_market_id_delivery_id_kind_once_key" ON "billing"."fee_lines" ("market_id", "delivery_id", "kind") WHERE "kind" IN ('delivery-fee', 'cancellation-fee', 'credit');

ALTER TABLE "billing"."statements"
  ADD CONSTRAINT "statements_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "statements_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "statements_period_check" CHECK ("period" IN ('week', 'month')),
  ADD CONSTRAINT "statements_period_end_check" CHECK ("period_end" > "period_start"),
  ADD CONSTRAINT "statements_status_check" CHECK ("status" IN ('draft', 'issued')),
  ADD CONSTRAINT "statements_currency_check" CHECK ("currency" ~ '^[A-Z]{3}$'),
  ADD CONSTRAINT "statements_totals_check" CHECK ("net" = "gross" - "tax"),
  ADD CONSTRAINT "statements_counts_check" CHECK ("line_count" >= 0 AND "checkout_reported_count" >= 0 AND "checkout_total" >= 0),
  ADD CONSTRAINT "statements_issued_check" CHECK (
    ("status" = 'issued') = ("issued_at" IS NOT NULL)
    AND ("issued_at" IS NULL) = ("issued_by" IS NULL)),
  ADD CONSTRAINT "statements_version_check" CHECK ("version" >= 1);

ALTER TABLE "billing"."outbox"
  ADD CONSTRAINT "outbox_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "outbox_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "outbox_type_check" CHECK ("type" ~ '^billing\.[a-z0-9-]+\.v[1-9][0-9]*$'),
  ADD CONSTRAINT "outbox_aggregate_type_check" CHECK ("aggregate_type" ~ '^[a-z][a-z0-9-]*$'),
  ADD CONSTRAINT "outbox_aggregate_version_check" CHECK ("aggregate_version" >= 1),
  ADD CONSTRAINT "outbox_correlation_id_check" CHECK ("correlation_id" ~ '^[A-Za-z0-9._-]{8,128}$'),
  ADD CONSTRAINT "outbox_payload_check" CHECK (jsonb_typeof("payload") = 'object');

-- The relay's claim (platform persistence design 6.1). Invisible to Prisma.
CREATE INDEX "outbox_market_id_event_id_unpublished_idx" ON "billing"."outbox" ("market_id", "event_id") WHERE "published_at" IS NULL;

ALTER TABLE "billing"."inbox"
  ADD CONSTRAINT "inbox_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "inbox_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "inbox_handler_check" CHECK ("handler" ~ '^billing\.[a-z0-9-]+$');

-- Immutability beyond the grants: a line that joined a statement never moves to another, and an
-- issued statement never changes again, whatever statement the application runs.
CREATE FUNCTION "billing"."fee_lines_refuse_taken_change"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD."statement_id" IS NOT NULL THEN
    RAISE EXCEPTION 'billing.fee_lines: a line that joined a statement does not change'
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "fee_lines_taken_immutable" BEFORE UPDATE ON "billing"."fee_lines"
  FOR EACH ROW EXECUTE FUNCTION "billing"."fee_lines_refuse_taken_change"();

CREATE FUNCTION "billing"."statements_refuse_issued_change"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD."status" = 'issued' THEN
    RAISE EXCEPTION 'billing.statements: an issued statement does not change'
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "statements_issued_immutable" BEFORE UPDATE ON "billing"."statements"
  FOR EACH ROW EXECUTE FUNCTION "billing"."statements_refuse_issued_change"();

-- Grants (database-designer): fee lines are append-only and only join a statement; a statement
-- changes in the columns its prepare and issue move; the outbox envelope is immutable and the
-- inbox append-only (the retention job also deletes handled inbox rows).
GRANT USAGE ON SCHEMA "billing" TO "drive_app";
GRANT SELECT, INSERT ON TABLE "billing"."fee_lines" TO "drive_app";
GRANT UPDATE ("statement_id") ON TABLE "billing"."fee_lines" TO "drive_app";
GRANT SELECT, INSERT ON TABLE "billing"."statements" TO "drive_app";
GRANT UPDATE ("status", "net", "tax", "gross", "checkout_total", "checkout_reported_count", "line_count", "prepared_by", "prepared_at", "issued_by", "issued_at", "version") ON TABLE "billing"."statements" TO "drive_app";
GRANT SELECT, INSERT, UPDATE ("published_at") ON TABLE "billing"."outbox" TO "drive_app";
GRANT SELECT, INSERT, DELETE ON TABLE "billing"."inbox" TO "drive_app";

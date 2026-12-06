-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- The agent (marketer) hub (handoff 56): agents and their rate history, the verification codes
-- they join with, the shops they referred, the shops' net sales, the commission lines those
-- sales earned and the statements that gather them, and the module's outbox.

-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "agents";

-- CreateTable
CREATE TABLE "agents"."agents" (
    "id" UUID NOT NULL,
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "account_id" UUID NOT NULL,
    "status" VARCHAR(16) NOT NULL,
    "code_id" UUID NOT NULL,
    "joined_at" TIMESTAMPTZ(6) NOT NULL,
    "status_changed_at" TIMESTAMPTZ(6) NOT NULL,
    "version" INTEGER NOT NULL,

    CONSTRAINT "agents_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "agents"."agent_rates" (
    "id" UUID NOT NULL,
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "agent_id" UUID NOT NULL,
    "rate_bps" INTEGER NOT NULL,
    "effective_from" TIMESTAMPTZ(6) NOT NULL,
    "set_at" TIMESTAMPTZ(6) NOT NULL,
    "set_by_account_id" UUID,

    CONSTRAINT "agent_rates_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "agents"."verification_codes" (
    "id" UUID NOT NULL,
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "code_hash" BYTEA NOT NULL,
    "contact_kind" VARCHAR(8) NOT NULL,
    "contact_hash" BYTEA NOT NULL,
    "contact_hint" VARCHAR(40) NOT NULL,
    "rate_bps" INTEGER,
    "status" VARCHAR(16) NOT NULL,
    "issued_by_account_id" UUID NOT NULL,
    "issued_at" TIMESTAMPTZ(6) NOT NULL,
    "expires_at" TIMESTAMPTZ(6) NOT NULL,
    "reserved_until" TIMESTAMPTZ(6),
    "reservation_id" UUID,
    "redeemed_at" TIMESTAMPTZ(6),
    "agent_id" UUID,
    "revoked_at" TIMESTAMPTZ(6),
    "revoked_by_account_id" UUID,
    "version" INTEGER NOT NULL,

    CONSTRAINT "verification_codes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "agents"."referrals" (
    "id" UUID NOT NULL,
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "agent_id" UUID NOT NULL,
    "shop_id" VARCHAR(64) NOT NULL,
    "starts_at" TIMESTAMPTZ(6) NOT NULL,
    "created_by_account_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL,
    "ended_at" TIMESTAMPTZ(6),
    "end_reason" VARCHAR(16),
    "ended_by_account_id" UUID,
    "version" INTEGER NOT NULL,

    CONSTRAINT "referrals_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "agents"."sales" (
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "id" VARCHAR(100) NOT NULL,
    "shop_id" VARCHAR(64) NOT NULL,
    "order_id" VARCHAR(100),
    "period" VARCHAR(21),
    "net_amount" BIGINT NOT NULL,
    "currency" VARCHAR(3) NOT NULL,
    "occurred_at" TIMESTAMPTZ(6) NOT NULL,
    "received_at" TIMESTAMPTZ(6) NOT NULL,
    "source" VARCHAR(8) NOT NULL,
    "content_hash" BYTEA NOT NULL,

    CONSTRAINT "sales_pkey" PRIMARY KEY ("market_id","id")
);

-- CreateTable
CREATE TABLE "agents"."commission_lines" (
    "id" UUID NOT NULL,
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "sale_id" VARCHAR(100) NOT NULL,
    "agent_id" UUID NOT NULL,
    "referral_id" UUID NOT NULL,
    "shop_id" VARCHAR(64) NOT NULL,
    "order_id" VARCHAR(100),
    "net_amount" BIGINT NOT NULL,
    "rate_bps" INTEGER NOT NULL,
    "commission_amount" BIGINT NOT NULL,
    "currency" VARCHAR(3) NOT NULL,
    "occurred_at" TIMESTAMPTZ(6) NOT NULL,
    "recorded_at" TIMESTAMPTZ(6) NOT NULL,
    "statement_id" UUID,

    CONSTRAINT "commission_lines_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "agents"."statements" (
    "id" UUID NOT NULL,
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "agent_id" UUID NOT NULL,
    "period" VARCHAR(7) NOT NULL,
    "total_amount" BIGINT NOT NULL,
    "currency" VARCHAR(3) NOT NULL,
    "line_count" INTEGER NOT NULL,
    "status" VARCHAR(16) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL,
    "created_by_account_id" UUID NOT NULL,
    "approved_at" TIMESTAMPTZ(6),
    "approved_by_account_id" UUID,
    "paid_at" TIMESTAMPTZ(6),
    "paid_by_account_id" UUID,
    "payment_reference" VARCHAR(100),
    "version" INTEGER NOT NULL,

    CONSTRAINT "statements_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "agents"."outbox" (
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
CREATE UNIQUE INDEX "agents_market_id_id_key" ON "agents"."agents"("market_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "agents_market_id_account_id_key" ON "agents"."agents"("market_id", "account_id");

-- CreateIndex
CREATE INDEX "agent_rates_market_id_agent_id_effective_from_idx" ON "agents"."agent_rates"("market_id", "agent_id", "effective_from");

-- CreateIndex
CREATE INDEX "verification_codes_market_id_issued_at_idx" ON "agents"."verification_codes"("market_id", "issued_at");

-- CreateIndex
CREATE UNIQUE INDEX "verification_codes_market_id_code_hash_key" ON "agents"."verification_codes"("market_id", "code_hash");

-- CreateIndex
CREATE INDEX "referrals_market_id_shop_id_starts_at_idx" ON "agents"."referrals"("market_id", "shop_id", "starts_at");

-- CreateIndex
CREATE INDEX "referrals_market_id_agent_id_idx" ON "agents"."referrals"("market_id", "agent_id");

-- CreateIndex
CREATE INDEX "sales_market_id_shop_id_occurred_at_idx" ON "agents"."sales"("market_id", "shop_id", "occurred_at");

-- CreateIndex
CREATE INDEX "commission_lines_market_id_agent_id_occurred_at_idx" ON "agents"."commission_lines"("market_id", "agent_id", "occurred_at");

-- CreateIndex
CREATE INDEX "commission_lines_market_id_statement_id_idx" ON "agents"."commission_lines"("market_id", "statement_id");

-- CreateIndex
CREATE UNIQUE INDEX "commission_lines_market_id_sale_id_key" ON "agents"."commission_lines"("market_id", "sale_id");

-- CreateIndex
CREATE INDEX "statements_market_id_agent_id_created_at_idx" ON "agents"."statements"("market_id", "agent_id", "created_at");

-- CreateIndex
CREATE INDEX "statements_market_id_status_created_at_idx" ON "agents"."statements"("market_id", "status", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "outbox_market_id_aggregate_id_aggregate_version_key" ON "agents"."outbox"("market_id", "aggregate_id", "aggregate_version");


-- Hand-written CHECKs (Prisma cannot express them). Codes are the domain's closed lists.
ALTER TABLE "agents"."agents"
  ADD CONSTRAINT "agents_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "agents_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "agents_status_check" CHECK ("status" IN ('active', 'suspended')),
  ADD CONSTRAINT "agents_version_check" CHECK ("version" >= 1);

ALTER TABLE "agents"."agent_rates"
  ADD CONSTRAINT "agent_rates_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "agent_rates_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "agent_rates_rate_bps_check" CHECK ("rate_bps" BETWEEN 0 AND 10000);

ALTER TABLE "agents"."verification_codes"
  ADD CONSTRAINT "verification_codes_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "verification_codes_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "verification_codes_code_hash_check" CHECK (octet_length("code_hash") = 32),
  ADD CONSTRAINT "verification_codes_contact_hash_check" CHECK (octet_length("contact_hash") = 32),
  ADD CONSTRAINT "verification_codes_contact_kind_check" CHECK ("contact_kind" IN ('email', 'phone')),
  ADD CONSTRAINT "verification_codes_rate_bps_check" CHECK ("rate_bps" IS NULL OR "rate_bps" BETWEEN 0 AND 10000),
  ADD CONSTRAINT "verification_codes_status_check" CHECK ("status" IN ('issued', 'redeemed', 'revoked')),
  ADD CONSTRAINT "verification_codes_expires_at_check" CHECK ("expires_at" > "issued_at"),
  ADD CONSTRAINT "verification_codes_reservation_check" CHECK (("reserved_until" IS NULL) = ("reservation_id" IS NULL)),
  ADD CONSTRAINT "verification_codes_redeemed_check" CHECK (
    ("status" = 'redeemed') = ("redeemed_at" IS NOT NULL)
    AND ("redeemed_at" IS NULL) = ("agent_id" IS NULL)),
  ADD CONSTRAINT "verification_codes_revoked_check" CHECK (
    ("status" = 'revoked') = ("revoked_at" IS NOT NULL)
    AND ("revoked_at" IS NULL) = ("revoked_by_account_id" IS NULL)),
  ADD CONSTRAINT "verification_codes_version_check" CHECK ("version" >= 1);

ALTER TABLE "agents"."referrals"
  ADD CONSTRAINT "referrals_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "referrals_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "referrals_shop_id_check" CHECK ("shop_id" ~ '^[A-Za-z0-9._:-]{1,64}$'),
  ADD CONSTRAINT "referrals_ended_check" CHECK (
    ("ended_at" IS NULL) = ("end_reason" IS NULL)
    AND ("ended_at" IS NULL) = ("ended_by_account_id" IS NULL)),
  ADD CONSTRAINT "referrals_end_reason_check" CHECK ("end_reason" IN ('ended', 'reassigned')),
  ADD CONSTRAINT "referrals_ended_at_check" CHECK ("ended_at" >= "starts_at"),
  ADD CONSTRAINT "referrals_version_check" CHECK ("version" >= 1);

-- One active referral per shop and Market (handoff 56). Invisible to Prisma.
CREATE UNIQUE INDEX "referrals_market_id_shop_id_active_key" ON "agents"."referrals" ("market_id", "shop_id") WHERE "ended_at" IS NULL;

ALTER TABLE "agents"."sales"
  ADD CONSTRAINT "sales_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "sales_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "sales_id_check" CHECK ("id" ~ '^[A-Za-z0-9._:-]{1,100}$'),
  ADD CONSTRAINT "sales_shop_id_check" CHECK ("shop_id" ~ '^[A-Za-z0-9._:-]{1,64}$'),
  ADD CONSTRAINT "sales_subject_check" CHECK (("order_id" IS NULL) <> ("period" IS NULL)),
  ADD CONSTRAINT "sales_currency_check" CHECK ("currency" ~ '^[A-Z]{3}$'),
  ADD CONSTRAINT "sales_source_check" CHECK ("source" IN ('webhook', 'import')),
  ADD CONSTRAINT "sales_content_hash_check" CHECK (octet_length("content_hash") = 32);

ALTER TABLE "agents"."commission_lines"
  ADD CONSTRAINT "commission_lines_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "commission_lines_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "commission_lines_rate_bps_check" CHECK ("rate_bps" BETWEEN 0 AND 10000),
  ADD CONSTRAINT "commission_lines_currency_check" CHECK ("currency" ~ '^[A-Z]{3}$');

ALTER TABLE "agents"."statements"
  ADD CONSTRAINT "statements_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "statements_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "statements_period_check" CHECK ("period" ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  ADD CONSTRAINT "statements_total_amount_check" CHECK ("total_amount" > 0),
  ADD CONSTRAINT "statements_line_count_check" CHECK ("line_count" >= 1),
  ADD CONSTRAINT "statements_currency_check" CHECK ("currency" ~ '^[A-Z]{3}$'),
  ADD CONSTRAINT "statements_status_check" CHECK ("status" IN ('accrued', 'approved', 'paid')),
  ADD CONSTRAINT "statements_approved_check" CHECK (
    ("status" = 'accrued') = ("approved_at" IS NULL)
    AND ("approved_at" IS NULL) = ("approved_by_account_id" IS NULL)),
  ADD CONSTRAINT "statements_paid_check" CHECK (
    ("status" = 'paid') = ("paid_at" IS NOT NULL)
    AND ("paid_at" IS NULL) = ("paid_by_account_id" IS NULL)
    AND ("paid_at" IS NULL) = ("payment_reference" IS NULL)),
  ADD CONSTRAINT "statements_version_check" CHECK ("version" >= 1);

ALTER TABLE "agents"."outbox"
  ADD CONSTRAINT "outbox_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "outbox_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "outbox_type_check" CHECK ("type" ~ '^agents\.[a-z0-9-]+\.v[1-9][0-9]*$'),
  ADD CONSTRAINT "outbox_aggregate_type_check" CHECK ("aggregate_type" ~ '^[a-z][a-z0-9-]*$'),
  ADD CONSTRAINT "outbox_aggregate_version_check" CHECK ("aggregate_version" >= 1),
  ADD CONSTRAINT "outbox_correlation_id_check" CHECK ("correlation_id" ~ '^[A-Za-z0-9._-]{8,128}$'),
  ADD CONSTRAINT "outbox_payload_check" CHECK (jsonb_typeof("payload") = 'object');

-- The relay's claim (platform persistence design 6.1). Invisible to Prisma.
CREATE INDEX "outbox_market_id_event_id_unpublished_idx" ON "agents"."outbox" ("market_id", "event_id") WHERE "published_at" IS NULL;

-- Grants (database-designer): rates, sales and the outbox envelope are append-only; a code, an
-- agent, a referral and a statement change only in the columns their state machines move; a
-- commission line only joins a statement. Nothing is ever deleted by the application.
GRANT USAGE ON SCHEMA "agents" TO "drive_app";
GRANT SELECT, INSERT ON TABLE "agents"."agents" TO "drive_app";
GRANT UPDATE ("status", "status_changed_at", "version") ON TABLE "agents"."agents" TO "drive_app";
GRANT SELECT, INSERT ON TABLE "agents"."agent_rates" TO "drive_app";
GRANT SELECT, INSERT ON TABLE "agents"."verification_codes" TO "drive_app";
GRANT UPDATE ("status", "reserved_until", "reservation_id", "redeemed_at", "agent_id", "revoked_at", "revoked_by_account_id", "version") ON TABLE "agents"."verification_codes" TO "drive_app";
GRANT SELECT, INSERT ON TABLE "agents"."referrals" TO "drive_app";
GRANT UPDATE ("ended_at", "end_reason", "ended_by_account_id", "version") ON TABLE "agents"."referrals" TO "drive_app";
GRANT SELECT, INSERT ON TABLE "agents"."sales" TO "drive_app";
GRANT SELECT, INSERT ON TABLE "agents"."commission_lines" TO "drive_app";
GRANT UPDATE ("statement_id") ON TABLE "agents"."commission_lines" TO "drive_app";
GRANT SELECT, INSERT ON TABLE "agents"."statements" TO "drive_app";
GRANT UPDATE ("status", "approved_at", "approved_by_account_id", "paid_at", "paid_by_account_id", "payment_reference", "version") ON TABLE "agents"."statements" TO "drive_app";
GRANT SELECT, INSERT, UPDATE ("published_at") ON TABLE "agents"."outbox" TO "drive_app";

-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- Payment gateways (package 105): merchants' payment accounts, saved methods (gateway
-- references, brand and last four only), charges, refunds, prepaid wallets, money changes that
-- wait for a second admin, and the gateway webhook events handled.

CREATE TABLE "billing"."payment_accounts" (
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "id" UUID NOT NULL,
    "merchant_id" VARCHAR(64) NOT NULL,
    "gateway" VARCHAR(12) NOT NULL,
    "customer_ref" VARCHAR(128),
    "currency" VARCHAR(3) NOT NULL,
    "terms" VARCHAR(8) NOT NULL,
    "terms_days" INTEGER NOT NULL,
    "credit_limit" BIGINT NOT NULL,
    "auto_charge" BOOLEAN NOT NULL,
    "default_method_id" UUID,
    "manual_hold" VARCHAR(8) NOT NULL,
    "manual_hold_reason" VARCHAR(500),
    "rule_hold" VARCHAR(16),
    "held" BOOLEAN NOT NULL,
    "held_since" TIMESTAMPTZ(6),
    "reviewed_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "version" INTEGER NOT NULL,

    CONSTRAINT "payment_accounts_pkey" PRIMARY KEY ("market_id","id")
);

CREATE TABLE "billing"."payment_methods" (
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "ref" VARCHAR(128) NOT NULL,
    "kind" VARCHAR(8) NOT NULL,
    "brand" VARCHAR(24),
    "last4" VARCHAR(4),
    "exp_month" INTEGER,
    "exp_year" INTEGER,
    "created_at" TIMESTAMPTZ(6) NOT NULL,
    "removed_at" TIMESTAMPTZ(6),

    CONSTRAINT "payment_methods_pkey" PRIMARY KEY ("market_id","id")
);

CREATE TABLE "billing"."charges" (
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "merchant_id" VARCHAR(64) NOT NULL,
    "purpose" VARCHAR(10) NOT NULL,
    "statement_id" UUID,
    "amount" BIGINT NOT NULL,
    "currency" VARCHAR(3) NOT NULL,
    "via" VARCHAR(8) NOT NULL,
    "gateway" VARCHAR(12),
    "method_id" UUID,
    "status" VARCHAR(12) NOT NULL,
    "attempts" INTEGER NOT NULL,
    "next_attempt_at" TIMESTAMPTZ(6),
    "charge_ref" VARCHAR(128),
    "failure_code" VARCHAR(64),
    "extra_charge_ref" VARCHAR(128),
    "refunded" BIGINT NOT NULL,
    "requested_by" VARCHAR(64) NOT NULL,
    "reference" VARCHAR(120),
    "created_at" TIMESTAMPTZ(6) NOT NULL,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "settled_at" TIMESTAMPTZ(6),
    "version" INTEGER NOT NULL,

    CONSTRAINT "charges_pkey" PRIMARY KEY ("market_id","id")
);

CREATE TABLE "billing"."refunds" (
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "id" UUID NOT NULL,
    "charge_id" UUID NOT NULL,
    "merchant_id" VARCHAR(64) NOT NULL,
    "amount" BIGINT NOT NULL,
    "currency" VARCHAR(3) NOT NULL,
    "status" VARCHAR(10) NOT NULL,
    "refund_ref" VARCHAR(128),
    "failure_code" VARCHAR(64),
    "reason" VARCHAR(500) NOT NULL,
    "requested_by" VARCHAR(64) NOT NULL,
    "approved_by" VARCHAR(64),
    "created_at" TIMESTAMPTZ(6) NOT NULL,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "version" INTEGER NOT NULL,

    CONSTRAINT "refunds_pkey" PRIMARY KEY ("market_id","id")
);

CREATE TABLE "billing"."wallet_entries" (
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "merchant_id" VARCHAR(64) NOT NULL,
    "kind" VARCHAR(10) NOT NULL,
    "amount" BIGINT NOT NULL,
    "currency" VARCHAR(3) NOT NULL,
    "source_id" UUID NOT NULL,
    "occurred_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "wallet_entries_pkey" PRIMARY KEY ("market_id","id")
);

CREATE TABLE "billing"."payment_approvals" (
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "id" UUID NOT NULL,
    "kind" VARCHAR(16) NOT NULL,
    "merchant_id" VARCHAR(64) NOT NULL,
    "target_id" UUID NOT NULL,
    "payload" JSONB NOT NULL,
    "reason" VARCHAR(500) NOT NULL,
    "status" VARCHAR(10) NOT NULL,
    "requested_by" VARCHAR(64) NOT NULL,
    "requested_at" TIMESTAMPTZ(6) NOT NULL,
    "decided_by" VARCHAR(64),
    "decided_at" TIMESTAMPTZ(6),
    "decision_note" VARCHAR(500),
    "version" INTEGER NOT NULL,

    CONSTRAINT "payment_approvals_pkey" PRIMARY KEY ("market_id","id")
);

CREATE TABLE "billing"."provider_events" (
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "gateway" VARCHAR(12) NOT NULL,
    "event_id" VARCHAR(255) NOT NULL,
    "type" VARCHAR(64) NOT NULL,
    "received_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "provider_events_pkey" PRIMARY KEY ("market_id","gateway","event_id")
);

CREATE UNIQUE INDEX "payment_accounts_market_id_merchant_id_key" ON "billing"."payment_accounts"("market_id", "merchant_id");
CREATE INDEX "payment_accounts_market_id_reviewed_at_idx" ON "billing"."payment_accounts"("market_id", "reviewed_at");
CREATE UNIQUE INDEX "payment_methods_market_id_account_id_ref_key" ON "billing"."payment_methods"("market_id", "account_id", "ref");
CREATE INDEX "charges_market_id_status_next_attempt_at_idx" ON "billing"."charges"("market_id", "status", "next_attempt_at");
CREATE INDEX "charges_market_id_merchant_id_created_at_idx" ON "billing"."charges"("market_id", "merchant_id", "created_at");
CREATE INDEX "charges_market_id_statement_id_idx" ON "billing"."charges"("market_id", "statement_id");
CREATE INDEX "charges_market_id_charge_ref_idx" ON "billing"."charges"("market_id", "charge_ref");
CREATE INDEX "refunds_market_id_charge_id_idx" ON "billing"."refunds"("market_id", "charge_id");
CREATE INDEX "refunds_market_id_refund_ref_idx" ON "billing"."refunds"("market_id", "refund_ref");
CREATE UNIQUE INDEX "wallet_entries_market_id_kind_source_id_key" ON "billing"."wallet_entries"("market_id", "kind", "source_id");
CREATE INDEX "wallet_entries_market_id_account_id_occurred_at_idx" ON "billing"."wallet_entries"("market_id", "account_id", "occurred_at");
CREATE INDEX "payment_approvals_market_id_status_requested_at_idx" ON "billing"."payment_approvals"("market_id", "status", "requested_at");
CREATE INDEX "payment_approvals_market_id_target_id_idx" ON "billing"."payment_approvals"("market_id", "target_id");
CREATE INDEX "provider_events_market_id_received_at_idx" ON "billing"."provider_events"("market_id", "received_at");

-- Hand-written (Prisma cannot express them): one charge in flight or paid per statement (the
-- database settles two admins or the job racing), closed lists, signs and shapes.
CREATE UNIQUE INDEX "charges_one_live_per_statement_key" ON "billing"."charges"("market_id", "statement_id")
  WHERE "statement_id" IS NOT NULL AND "status" IN ('scheduled', 'sending', 'processing', 'succeeded');
-- One top-up on its way per account: a double submit never charges twice.
CREATE UNIQUE INDEX "charges_one_open_top_up_key" ON "billing"."charges"("market_id", "account_id")
  WHERE "purpose" = 'top-up' AND "status" IN ('scheduled', 'sending', 'processing');

ALTER TABLE "billing"."payment_accounts"
  ADD CONSTRAINT "payment_accounts_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "payment_accounts_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "payment_accounts_gateway_check" CHECK ("gateway" IN ('stripe', 'square', 'fake')),
  ADD CONSTRAINT "payment_accounts_currency_check" CHECK ("currency" ~ '^[A-Z]{3}$'),
  ADD CONSTRAINT "payment_accounts_terms_check" CHECK ("terms" IN ('prepaid', 'postpaid')),
  ADD CONSTRAINT "payment_accounts_terms_days_check" CHECK ("terms_days" BETWEEN 0 AND 90),
  ADD CONSTRAINT "payment_accounts_credit_limit_check" CHECK ("credit_limit" >= 0),
  ADD CONSTRAINT "payment_accounts_manual_hold_check" CHECK ("manual_hold" IN ('none', 'hold', 'release')),
  ADD CONSTRAINT "payment_accounts_rule_hold_check" CHECK ("rule_hold" IS NULL OR "rule_hold" IN ('credit-limit', 'overdue', 'payment-failed')),
  ADD CONSTRAINT "payment_accounts_held_check" CHECK (("held" AND "held_since" IS NOT NULL) OR (NOT "held" AND "held_since" IS NULL)),
  ADD CONSTRAINT "payment_accounts_version_check" CHECK ("version" >= 1);

ALTER TABLE "billing"."payment_methods"
  ADD CONSTRAINT "payment_methods_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "payment_methods_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "payment_methods_kind_check" CHECK ("kind" IN ('card', 'becs')),
  ADD CONSTRAINT "payment_methods_last4_check" CHECK ("last4" IS NULL OR "last4" ~ '^[0-9]{4}$');

ALTER TABLE "billing"."charges"
  ADD CONSTRAINT "charges_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "charges_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "charges_purpose_check" CHECK ("purpose" IN ('statement', 'top-up')),
  ADD CONSTRAINT "charges_statement_check" CHECK (("purpose" = 'statement') = ("statement_id" IS NOT NULL)),
  ADD CONSTRAINT "charges_amount_check" CHECK ("amount" > 0),
  ADD CONSTRAINT "charges_currency_check" CHECK ("currency" ~ '^[A-Z]{3}$'),
  ADD CONSTRAINT "charges_via_check" CHECK ("via" IN ('gateway', 'wallet', 'offline')),
  ADD CONSTRAINT "charges_gateway_check" CHECK (("via" = 'gateway') = ("gateway" IS NOT NULL) AND ("gateway" IS NULL OR "gateway" IN ('stripe', 'square', 'fake'))),
  ADD CONSTRAINT "charges_status_check" CHECK ("status" IN ('scheduled', 'sending', 'processing', 'succeeded', 'failed', 'cancelled', 'shadow')),
  ADD CONSTRAINT "charges_attempts_check" CHECK ("attempts" >= 0),
  ADD CONSTRAINT "charges_refunded_check" CHECK ("refunded" >= 0 AND "refunded" <= "amount"),
  ADD CONSTRAINT "charges_version_check" CHECK ("version" >= 1);

ALTER TABLE "billing"."refunds"
  ADD CONSTRAINT "refunds_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "refunds_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "refunds_amount_check" CHECK ("amount" > 0),
  ADD CONSTRAINT "refunds_currency_check" CHECK ("currency" ~ '^[A-Z]{3}$'),
  ADD CONSTRAINT "refunds_status_check" CHECK ("status" IN ('sending', 'pending', 'succeeded', 'failed')),
  ADD CONSTRAINT "refunds_version_check" CHECK ("version" >= 1);

ALTER TABLE "billing"."wallet_entries"
  ADD CONSTRAINT "wallet_entries_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "wallet_entries_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "wallet_entries_kind_check" CHECK ("kind" IN ('top-up', 'statement', 'refund')),
  ADD CONSTRAINT "wallet_entries_sign_check" CHECK (("kind" = 'top-up' AND "amount" > 0) OR ("kind" <> 'top-up' AND "amount" < 0)),
  ADD CONSTRAINT "wallet_entries_currency_check" CHECK ("currency" ~ '^[A-Z]{3}$');

ALTER TABLE "billing"."payment_approvals"
  ADD CONSTRAINT "payment_approvals_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "payment_approvals_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "payment_approvals_kind_check" CHECK ("kind" IN ('refund', 'account-terms', 'mark-paid')),
  ADD CONSTRAINT "payment_approvals_status_check" CHECK ("status" IN ('pending', 'approved', 'rejected', 'withdrawn')),
  ADD CONSTRAINT "payment_approvals_decided_check" CHECK (("status" = 'pending') = ("decided_by" IS NULL)),
  ADD CONSTRAINT "payment_approvals_two_admins_check" CHECK ("status" IN ('pending', 'withdrawn') OR "decided_by" <> "requested_by"),
  ADD CONSTRAINT "payment_approvals_payload_check" CHECK (jsonb_typeof("payload") = 'object');

ALTER TABLE "billing"."provider_events"
  ADD CONSTRAINT "provider_events_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "provider_events_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "provider_events_gateway_check" CHECK ("gateway" IN ('stripe', 'square', 'fake'));

-- The application role: wallets, handled events and (after a decision) approvals never change;
-- entries are never deleted.
GRANT SELECT, INSERT ON TABLE "billing"."payment_accounts" TO "drive_app";
GRANT UPDATE ("gateway", "customer_ref", "terms", "terms_days", "credit_limit", "auto_charge", "default_method_id", "manual_hold", "manual_hold_reason", "rule_hold", "held", "held_since", "reviewed_at", "updated_at", "version") ON TABLE "billing"."payment_accounts" TO "drive_app";
GRANT SELECT, INSERT ON TABLE "billing"."payment_methods" TO "drive_app";
GRANT UPDATE ("brand", "last4", "exp_month", "exp_year", "removed_at") ON TABLE "billing"."payment_methods" TO "drive_app";
GRANT SELECT, INSERT ON TABLE "billing"."charges" TO "drive_app";
GRANT UPDATE ("status", "attempts", "next_attempt_at", "charge_ref", "failure_code", "extra_charge_ref", "refunded", "updated_at", "settled_at", "version") ON TABLE "billing"."charges" TO "drive_app";
GRANT SELECT, INSERT ON TABLE "billing"."refunds" TO "drive_app";
GRANT UPDATE ("status", "refund_ref", "failure_code", "updated_at", "version") ON TABLE "billing"."refunds" TO "drive_app";
GRANT SELECT, INSERT ON TABLE "billing"."wallet_entries" TO "drive_app";
GRANT SELECT, INSERT ON TABLE "billing"."payment_approvals" TO "drive_app";
GRANT UPDATE ("status", "decided_by", "decided_at", "decision_note", "version") ON TABLE "billing"."payment_approvals" TO "drive_app";
GRANT SELECT, INSERT, DELETE ON TABLE "billing"."provider_events" TO "drive_app";

-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- Cash out now (handoff 97): a courier's cash-out to a debit card, debited at once and then
-- transferred and paid out; and a new ledger kind, `fee`, for what a cash-out costs. A cash-out
-- debits a `payout` entry (instant:<id>) and a `fee` entry (fee:<id>), both linked to it by
-- `payout_line_id`. The ledger stays append-only.

-- CreateTable
CREATE TABLE "payouts"."instant_payouts" (
    "id" UUID NOT NULL,
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "courier_id" VARCHAR(64) NOT NULL,
    "key" VARCHAR(100) NOT NULL,
    "sequence" INTEGER NOT NULL,
    "gross_amount" BIGINT NOT NULL,
    "fee_amount" BIGINT NOT NULL,
    "net_amount" BIGINT NOT NULL,
    "net_tax_amount" BIGINT NOT NULL,
    "currency" VARCHAR(3) NOT NULL,
    "destination" VARCHAR(64) NOT NULL,
    "status" VARCHAR(16) NOT NULL,
    "transfer_id" VARCHAR(64),
    "provider_payout_id" VARCHAR(64),
    "attempts" INTEGER NOT NULL,
    "last_error_code" VARCHAR(64),
    "requested_at" TIMESTAMPTZ(6) NOT NULL,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "version" INTEGER NOT NULL,

    CONSTRAINT "instant_payouts_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "instant_payouts_market_id_courier_id_key_key" ON "payouts"."instant_payouts"("market_id", "courier_id", "key");

-- CreateIndex
CREATE UNIQUE INDEX "instant_payouts_market_id_courier_id_sequence_key" ON "payouts"."instant_payouts"("market_id", "courier_id", "sequence");

-- CreateIndex
CREATE INDEX "instant_payouts_market_id_courier_id_requested_at_idx" ON "payouts"."instant_payouts"("market_id", "courier_id", "requested_at");

-- CreateIndex
CREATE INDEX "instant_payouts_market_id_status_requested_at_idx" ON "payouts"."instant_payouts"("market_id", "status", "requested_at");

-- Hand-written: value checks that mirror the domain.
ALTER TABLE "payouts"."instant_payouts"
  ADD CONSTRAINT "instant_payouts_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "instant_payouts_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "instant_payouts_currency_check" CHECK ("currency" ~ '^[A-Z]{3}$'),
  ADD CONSTRAINT "instant_payouts_key_check" CHECK ("key" ~ '^[A-Za-z0-9._:-]{8,100}$'),
  ADD CONSTRAINT "instant_payouts_destination_check" CHECK ("destination" ~ '^[A-Za-z0-9_]{1,64}$'),
  ADD CONSTRAINT "instant_payouts_status_check" CHECK ("status" IN ('requested', 'transferred', 'paid', 'standard', 'failed', 'unresolved')),
  ADD CONSTRAINT "instant_payouts_amounts_check" CHECK (
    "fee_amount" >= 0 AND "net_amount" > 0 AND "gross_amount" = "fee_amount" + "net_amount"
    AND "net_tax_amount" >= 0 AND "net_tax_amount" <= "net_amount"
  ),
  ADD CONSTRAINT "instant_payouts_transfer_check" CHECK ("status" IN ('requested', 'failed', 'unresolved') OR "transfer_id" IS NOT NULL),
  ADD CONSTRAINT "instant_payouts_payout_check" CHECK ("status" <> 'paid' OR "provider_payout_id" IS NOT NULL),
  ADD CONSTRAINT "instant_payouts_sequence_check" CHECK ("sequence" >= 1),
  ADD CONSTRAINT "instant_payouts_attempts_check" CHECK ("attempts" >= 0),
  ADD CONSTRAINT "instant_payouts_version_check" CHECK ("version" >= 1);

-- The ledger: a `fee` debits, and is linked to its cash-out.
ALTER TABLE "payouts"."ledger_entries"
  DROP CONSTRAINT "ledger_entries_kind_check",
  ADD CONSTRAINT "ledger_entries_kind_check" CHECK ("kind" IN ('earning', 'tip', 'adjustment', 'reversal', 'payout', 'fee')),
  DROP CONSTRAINT "ledger_entries_sign_check",
  ADD CONSTRAINT "ledger_entries_sign_check" CHECK (
    ("kind" IN ('earning', 'tip') AND "amount" > 0)
    OR ("kind" = 'payout' AND "amount" + "tax_amount" < 0)
    OR ("kind" = 'fee' AND "amount" < 0 AND "tax_amount" = 0)
    OR ("kind" = 'adjustment' AND "amount" <> 0)
    OR "kind" = 'reversal'
  ),
  DROP CONSTRAINT "ledger_entries_links_check",
  ADD CONSTRAINT "ledger_entries_links_check" CHECK (
    ("kind" IN ('earning', 'tip') AND "delivery_id" IS NOT NULL)
    OR ("kind" IN ('payout', 'fee') AND "payout_line_id" IS NOT NULL)
    OR ("kind" = 'reversal' AND "reverses_entry_id" IS NOT NULL)
    OR "kind" = 'adjustment'
  );

-- The application role: a cash-out is inserted once; afterwards only its transfer and payout
-- state change. Never deleted.
GRANT SELECT, INSERT ON TABLE "payouts"."instant_payouts" TO "drive_app";
GRANT UPDATE ("status", "transfer_id", "provider_payout_id", "attempts", "last_error_code", "updated_at", "version") ON TABLE "payouts"."instant_payouts" TO "drive_app";

-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- Reverses 20270101097000_payouts_instant. Fails while a fee entry exists: the ledger is never
-- deleted, so the down migration does not drop them.
DO $refuse$
BEGIN
  IF EXISTS (SELECT FROM "payouts"."ledger_entries" WHERE "kind" = 'fee') THEN
    RAISE EXCEPTION 'the ledger holds cash-out fees; the down migration keeps them';
  END IF;
END
$refuse$;

ALTER TABLE "payouts"."ledger_entries"
  DROP CONSTRAINT "ledger_entries_links_check",
  ADD CONSTRAINT "ledger_entries_links_check" CHECK (
    ("kind" IN ('earning', 'tip') AND "delivery_id" IS NOT NULL)
    OR ("kind" = 'payout' AND "payout_line_id" IS NOT NULL)
    OR ("kind" = 'reversal' AND "reverses_entry_id" IS NOT NULL)
    OR "kind" = 'adjustment'
  ),
  DROP CONSTRAINT "ledger_entries_sign_check",
  ADD CONSTRAINT "ledger_entries_sign_check" CHECK (
    ("kind" IN ('earning', 'tip') AND "amount" > 0)
    OR ("kind" = 'payout' AND "amount" + "tax_amount" < 0)
    OR ("kind" = 'adjustment' AND "amount" <> 0)
    OR "kind" = 'reversal'
  ),
  DROP CONSTRAINT "ledger_entries_kind_check",
  ADD CONSTRAINT "ledger_entries_kind_check" CHECK ("kind" IN ('earning', 'tip', 'adjustment', 'reversal', 'payout'));

REVOKE ALL ON TABLE "payouts"."instant_payouts" FROM "drive_app";
DROP TABLE "payouts"."instant_payouts";

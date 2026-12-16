-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- Reverses 20261216090100_billing_waiting_fee. Fails while a waiting-fee line exists: the
-- ledger is append-only, so the down migration does not drop money it recorded.
DO $refuse$
BEGIN
  IF EXISTS (SELECT FROM "billing"."fee_lines" WHERE "kind" = 'waiting-fee') THEN
    RAISE EXCEPTION 'billing holds waiting-fee lines; the down migration keeps them';
  END IF;
END
$refuse$;

DROP INDEX "billing"."fee_lines_market_id_delivery_id_kind_once_key";
CREATE UNIQUE INDEX "fee_lines_market_id_delivery_id_kind_once_key" ON "billing"."fee_lines" ("market_id", "delivery_id", "kind") WHERE "kind" IN ('delivery-fee', 'cancellation-fee', 'credit');

ALTER TABLE "billing"."fee_lines"
  DROP CONSTRAINT "fee_lines_kind_check",
  ADD CONSTRAINT "fee_lines_kind_check" CHECK ("kind" IN ('delivery-fee', 'cancellation-fee', 'credit'));

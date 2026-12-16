-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- A fourth kind of fee line (panel gaps, 2026-12-16): the courier's waiting at the stops,
-- billed to the merchant beside the delivery fee after delivery (owner decision 2026-12-16).
-- Like a fee it is above zero, and a delivery is billed it once.
ALTER TABLE "billing"."fee_lines"
  DROP CONSTRAINT "fee_lines_kind_check",
  ADD CONSTRAINT "fee_lines_kind_check" CHECK ("kind" IN ('delivery-fee', 'cancellation-fee', 'credit', 'waiting-fee'));

DROP INDEX "billing"."fee_lines_market_id_delivery_id_kind_once_key";
CREATE UNIQUE INDEX "fee_lines_market_id_delivery_id_kind_once_key" ON "billing"."fee_lines" ("market_id", "delivery_id", "kind") WHERE "kind" IN ('delivery-fee', 'cancellation-fee', 'credit', 'waiting-fee');

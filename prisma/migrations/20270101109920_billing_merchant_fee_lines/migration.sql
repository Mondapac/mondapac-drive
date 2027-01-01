-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- Package 109: the merchant reads its fee lines in the order they were recorded (the listing
-- behind GET /billing/fee-lines), by merchant, then created_at and id (the page cursor).
CREATE INDEX "fee_lines_market_id_merchant_id_created_at_id_idx"
  ON "billing"."fee_lines"("market_id", "merchant_id", "created_at", "id");

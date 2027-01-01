-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- Reverses 20270101109920_billing_merchant_fee_lines.
DROP INDEX "billing"."fee_lines_market_id_merchant_id_created_at_id_idx";

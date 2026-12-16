-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- Reverses 20261216090200_delivery_fee_sort.
DROP INDEX "delivery"."deliveries_market_id_total_amount_id_idx";

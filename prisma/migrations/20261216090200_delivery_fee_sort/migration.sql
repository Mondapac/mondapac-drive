-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- The panel's delivery list sorts by fee (panel gaps, 2026-12-16): keyset paging on
-- (total_amount, id) within the Market.
CREATE INDEX "deliveries_market_id_total_amount_id_idx" ON "delivery"."deliveries"("market_id", "total_amount", "id");

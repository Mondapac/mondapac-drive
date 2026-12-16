-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- Reverses 20261217030000_platform_ai_usage. The usage record is operational data with no
-- business value of its own (no text, no person): dropped with the tables.
DROP TABLE "platform"."ai_budget_reservations";
DROP TABLE "platform"."ai_budget_counters";
DROP TABLE "platform"."ai_calls";

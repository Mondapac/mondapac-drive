-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- The merchant portal (package 106): two more per-subject limit classes join the shared counters
-- (SUBJECT_LIMIT_WINDOWS): a store's import rows an hour and its quotes and bookings a minute.
ALTER TABLE "platform"."rate_limit_counters" DROP CONSTRAINT "rate_limit_counters_key_check";
ALTER TABLE "platform"."rate_limit_counters"
  ADD CONSTRAINT "rate_limit_counters_key_check"
    CHECK ("key" ~ '^(anonymous-identity|default|assistant-message|agents-message|agents-referral-link|communications-message|merchant-api-key|merchant-portal-import|merchant-portal-request):[0-9a-f]{64}$');

-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- The public merchant API v1 (package 104): one more per-subject limit class joins the shared
-- counters (SUBJECT_LIMIT_WINDOWS), `merchant-api-key`, the requests of one API key a minute.
ALTER TABLE "platform"."rate_limit_counters" DROP CONSTRAINT "rate_limit_counters_key_check";
ALTER TABLE "platform"."rate_limit_counters"
  ADD CONSTRAINT "rate_limit_counters_key_check"
    CHECK ("key" ~ '^(anonymous-identity|default|assistant-message|agents-message|agents-referral-link|communications-message|merchant-api-key):[0-9a-f]{64}$');

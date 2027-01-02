-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- Reverses 20270101104100_platform_merchant_api_limits: counters of the class go first.
DELETE FROM "platform"."rate_limit_counters" WHERE "key" ~ '^merchant-api-key:';
ALTER TABLE "platform"."rate_limit_counters" DROP CONSTRAINT "rate_limit_counters_key_check";
ALTER TABLE "platform"."rate_limit_counters"
  ADD CONSTRAINT "rate_limit_counters_key_check"
    CHECK ("key" ~ '^(anonymous-identity|default|assistant-message|agents-message|agents-referral-link|communications-message):[0-9a-f]{64}$');

-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- Reverses 20270102091140_platform_portal_limits: counters of the classes go first.
DELETE FROM "platform"."rate_limit_counters" WHERE "key" ~ '^merchant-portal-(import|request):';
ALTER TABLE "platform"."rate_limit_counters" DROP CONSTRAINT "rate_limit_counters_key_check";
ALTER TABLE "platform"."rate_limit_counters"
  ADD CONSTRAINT "rate_limit_counters_key_check"
    CHECK ("key" ~ '^(anonymous-identity|default|assistant-message|agents-message|agents-referral-link|communications-message|merchant-api-key):[0-9a-f]{64}$');

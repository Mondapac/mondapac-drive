-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- Reverses 20270101090200_platform_communications_limit: counters of the class go first.
DELETE FROM "platform"."rate_limit_counters" WHERE "key" ~ '^communications-message:';
ALTER TABLE "platform"."rate_limit_counters" DROP CONSTRAINT "rate_limit_counters_key_check";
ALTER TABLE "platform"."rate_limit_counters"
  ADD CONSTRAINT "rate_limit_counters_key_check"
    CHECK ("key" ~ '^(anonymous-identity|default|assistant-message|agents-message|agents-referral-link):[0-9a-f]{64}$');

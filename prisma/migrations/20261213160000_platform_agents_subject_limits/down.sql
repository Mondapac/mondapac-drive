-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- Reverses 20261213160000_platform_agents_subject_limits: counters of the new classes go first.
DELETE FROM "platform"."rate_limit_counters"
  WHERE "key" !~ '^(anonymous-identity|default):[0-9a-f]{64}$';
ALTER TABLE "platform"."rate_limit_counters" DROP CONSTRAINT "rate_limit_counters_key_check";
ALTER TABLE "platform"."rate_limit_counters"
  ADD CONSTRAINT "rate_limit_counters_key_check"
    CHECK ("key" ~ '^(anonymous-identity|default):[0-9a-f]{64}$');

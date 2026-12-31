-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- The per-subject limit class of chat posts, calls and reports (handoff 90,
-- chat.messagesPer10Minutes) joins the shared counters.
ALTER TABLE "platform"."rate_limit_counters" DROP CONSTRAINT "rate_limit_counters_key_check";
ALTER TABLE "platform"."rate_limit_counters"
  ADD CONSTRAINT "rate_limit_counters_key_check"
    CHECK ("key" ~ '^(anonymous-identity|default|assistant-message|agents-message|agents-referral-link|communications-message):[0-9a-f]{64}$');

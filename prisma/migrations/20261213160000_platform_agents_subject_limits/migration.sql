-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- Driver recruiting (2026-12-13): two per-subject limit classes of the agent hub join the shared
-- counters (SUBJECT_LIMIT_WINDOWS): `agents-message` (threads, messages and flags per account,
-- Hassan M1 of package 56) and `agents-referral-link` (referral codes a courier tries). The
-- buyer assistant's `assistant-message`, declared since the platform copy, is let in too.
ALTER TABLE "platform"."rate_limit_counters" DROP CONSTRAINT "rate_limit_counters_key_check";
ALTER TABLE "platform"."rate_limit_counters"
  ADD CONSTRAINT "rate_limit_counters_key_check"
    CHECK ("key" ~ '^(anonymous-identity|default|assistant-message|agents-message|agents-referral-link):[0-9a-f]{64}$');

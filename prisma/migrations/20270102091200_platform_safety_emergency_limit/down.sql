-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- Reverses 20270102091200_platform_safety_emergency_limit by removing `safety-emergency` alone;
-- counters of the class go first.
DELETE FROM "platform"."rate_limit_counters" WHERE "key" ~ '^safety-emergency:';
DO $limit$
DECLARE
  definition text;
BEGIN
  SELECT pg_get_constraintdef(c.oid) INTO definition FROM pg_constraint c
    WHERE c.conrelid = '"platform"."rate_limit_counters"'::regclass
      AND c.conname = 'rate_limit_counters_key_check';
  IF definition IS NULL THEN
    RAISE EXCEPTION 'rate_limit_counters_key_check was not found';
  END IF;
  EXECUTE 'ALTER TABLE "platform"."rate_limit_counters" DROP CONSTRAINT "rate_limit_counters_key_check", ADD CONSTRAINT "rate_limit_counters_key_check" '
    || replace(definition, 'safety-emergency|', '');
END
$limit$;

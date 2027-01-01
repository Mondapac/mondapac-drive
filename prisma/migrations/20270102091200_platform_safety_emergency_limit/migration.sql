-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- Courier safety (package 91 follow-up): one more per-origin limit class joins the shared
-- counters, `safety-emergency`, the emergency button's own budget. A delta on the key check as
-- it stands, so a class added by a parallel package is never dropped.
DO $limit$
DECLARE
  definition text;
BEGIN
  SELECT pg_get_constraintdef(c.oid) INTO definition FROM pg_constraint c
    WHERE c.conrelid = '"platform"."rate_limit_counters"'::regclass
      AND c.conname = 'rate_limit_counters_key_check';
  IF definition IS NULL OR position('(anonymous-identity|' IN definition) = 0 THEN
    RAISE EXCEPTION 'rate_limit_counters_key_check is not in the expected form';
  END IF;
  IF position('safety-emergency' IN definition) > 0 THEN
    RETURN;
  END IF;
  EXECUTE 'ALTER TABLE "platform"."rate_limit_counters" DROP CONSTRAINT "rate_limit_counters_key_check", ADD CONSTRAINT "rate_limit_counters_key_check" '
    || replace(definition, '(anonymous-identity|', '(anonymous-identity|safety-emergency|');
END
$limit$;

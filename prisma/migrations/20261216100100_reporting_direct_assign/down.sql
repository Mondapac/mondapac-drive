-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- Reverses 20261216100100_reporting_direct_assign. Fails while a fact records a direct
-- assignment: data is never rewritten by a down migration.
DO $refuse$
BEGIN
  IF EXISTS (SELECT FROM "reporting"."dispatch_facts" WHERE "assign_method" = 'direct') THEN
    RAISE EXCEPTION 'reporting holds direct assignments; the down migration does not rewrite them';
  END IF;
END
$refuse$;

ALTER TABLE "reporting"."dispatch_facts"
  DROP CONSTRAINT "dispatch_facts_method_check",
  ADD CONSTRAINT "dispatch_facts_method_check"
    CHECK ("assign_method" IS NULL OR "assign_method" IN ('offer', 'manual'));

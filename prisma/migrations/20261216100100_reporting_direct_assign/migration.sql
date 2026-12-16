-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- Smart dispatch (handoff 80) gives deliveries directly to employees: reporting records the
-- method `direct` next to `offer` and `manual`.
ALTER TABLE "reporting"."dispatch_facts"
  DROP CONSTRAINT "dispatch_facts_method_check",
  ADD CONSTRAINT "dispatch_facts_method_check"
    CHECK ("assign_method" IS NULL OR "assign_method" IN ('offer', 'manual', 'direct'));

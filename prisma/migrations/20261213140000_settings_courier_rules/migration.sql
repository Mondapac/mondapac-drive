-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- One more settings section (panel follow-ups, 2026-12-13): the courier rules, the vehicle
-- types couriers may register and the documents the Market requires. A change can relax courier
-- vetting, so it waits for a second admin like the rate card and courier pay.
ALTER TABLE "settings"."changes"
  DROP CONSTRAINT "changes_section_check",
  ADD CONSTRAINT "changes_section_check" CHECK ("section" IN ('rate-card', 'dispatch-rules', 'service-level', 'scheduling', 'operating-hours', 'recipient-texts', 'service-areas', 'planner', 'courier-pay', 'courier-rules')),
  DROP CONSTRAINT "changes_second_admin_check",
  ADD CONSTRAINT "changes_second_admin_check" CHECK (NOT ("section" IN ('rate-card', 'courier-pay', 'courier-rules', 'recipient-texts') AND "status" IN ('approved', 'rejected') AND "decided_by" = "proposed_by"));

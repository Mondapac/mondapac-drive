-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- Two more settings sections (panel follow-ups, 2026-12-13): the scheduled planner's windows and
-- cut-off, and the courier pay rules. Courier pay waits for a second admin, like the rate card
-- and the recipient texts (owner decision 2026-12-13).
ALTER TABLE "settings"."changes"
  DROP CONSTRAINT "changes_section_check",
  ADD CONSTRAINT "changes_section_check" CHECK ("section" IN ('rate-card', 'dispatch-rules', 'service-level', 'scheduling', 'operating-hours', 'recipient-texts', 'service-areas', 'planner', 'courier-pay')),
  DROP CONSTRAINT "changes_second_admin_check",
  ADD CONSTRAINT "changes_second_admin_check" CHECK (NOT ("section" IN ('rate-card', 'courier-pay', 'recipient-texts') AND "status" IN ('approved', 'rejected') AND "decided_by" = "proposed_by"));

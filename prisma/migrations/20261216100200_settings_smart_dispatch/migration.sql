-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- Two more settings sections (smart dispatch, handoff 80): the smart dispatcher's switches and
-- weights (one admin, audited; owner decision) and its pay boost (what couriers earn: a second
-- admin approves; owner decision 9).
ALTER TABLE "settings"."changes"
  DROP CONSTRAINT "changes_section_check",
  ADD CONSTRAINT "changes_section_check" CHECK ("section" IN ('rate-card', 'dispatch-rules', 'service-level', 'scheduling', 'operating-hours', 'recipient-texts', 'service-areas', 'planner', 'courier-pay', 'courier-rules', 'surcharges', 'weather', 'sign-in', 'smart-dispatch', 'dispatch-pay-boost')),
  DROP CONSTRAINT "changes_second_admin_check",
  ADD CONSTRAINT "changes_second_admin_check" CHECK (NOT ("section" IN ('rate-card', 'courier-pay', 'courier-rules', 'recipient-texts', 'surcharges', 'sign-in', 'dispatch-pay-boost') AND "status" IN ('approved', 'rejected') AND "decided_by" = "proposed_by"));

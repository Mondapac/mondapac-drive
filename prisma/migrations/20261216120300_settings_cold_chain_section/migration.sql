-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- One more settings section (package 81, Hassan L4 of package 80): the cold-chain limit of smart
-- dispatch leaves `smart-dispatch` (one admin) for `cold-chain-dispatch`, which a second admin
-- approves (owner decision 2026-12-16), enforced here as for every other two-admin section.
ALTER TABLE "settings"."changes"
  DROP CONSTRAINT "changes_second_admin_check",
  ADD CONSTRAINT "changes_second_admin_check" CHECK (NOT ("section" IN ('rate-card', 'courier-pay', 'courier-rules', 'recipient-texts', 'surcharges', 'sign-in', 'dispatch-pay-boost', 'cold-chain-dispatch') AND "status" IN ('approved', 'rejected') AND "decided_by" = "proposed_by")),
  DROP CONSTRAINT "changes_section_check",
  ADD CONSTRAINT "changes_section_check" CHECK ("section" IN ('rate-card', 'dispatch-rules', 'service-level', 'scheduling', 'operating-hours', 'recipient-texts', 'service-areas', 'planner', 'courier-pay', 'courier-rules', 'surcharges', 'weather', 'sign-in', 'smart-dispatch', 'dispatch-pay-boost', 'cold-chain-dispatch'));

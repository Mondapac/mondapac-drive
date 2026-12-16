-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- Three more settings sections (panel gaps, 2026-12-16): the surcharges (peak, bad weather and
-- holiday amounts: what merchants pay, so a second admin approves), the bad-weather switch (one
-- dispatcher turns it on or off, audited; owner decision 2026-12-16) and the admin sign-in
-- session times (security: a second admin approves; the Market file caps them).
ALTER TABLE "settings"."changes"
  DROP CONSTRAINT "changes_section_check",
  ADD CONSTRAINT "changes_section_check" CHECK ("section" IN ('rate-card', 'dispatch-rules', 'service-level', 'scheduling', 'operating-hours', 'recipient-texts', 'service-areas', 'planner', 'courier-pay', 'courier-rules', 'surcharges', 'weather', 'sign-in')),
  DROP CONSTRAINT "changes_second_admin_check",
  ADD CONSTRAINT "changes_second_admin_check" CHECK (NOT ("section" IN ('rate-card', 'courier-pay', 'courier-rules', 'recipient-texts', 'surcharges', 'sign-in') AND "status" IN ('approved', 'rejected') AND "decided_by" = "proposed_by"));

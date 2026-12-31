-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- One more settings section (package 91): `safety`, courier safety (emergency button, check-ins,
-- reports, unsafe zones, long stops, night drops). One admin (the operations key), audited.
ALTER TABLE "settings"."changes"
  DROP CONSTRAINT "changes_section_check",
  ADD CONSTRAINT "changes_section_check" CHECK ("section" IN ('rate-card', 'dispatch-rules', 'service-level', 'scheduling', 'operating-hours', 'recipient-texts', 'service-areas', 'planner', 'courier-pay', 'courier-rules', 'surcharges', 'weather', 'sign-in', 'smart-dispatch', 'dispatch-pay-boost', 'cold-chain-dispatch', 'ai', 'eta-watch', 'seller-sla', 'safety'));

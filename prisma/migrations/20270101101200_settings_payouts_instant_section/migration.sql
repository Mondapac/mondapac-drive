-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- One more settings section (handoff 97): `payouts-instant`, cash out now (on/off, fee, caps,
-- minimum, hours). Money: a second admin approves every change.
ALTER TABLE "settings"."changes"
  DROP CONSTRAINT "changes_section_check",
  ADD CONSTRAINT "changes_section_check" CHECK ("section" IN ('rate-card', 'dispatch-rules', 'service-level', 'scheduling', 'operating-hours', 'recipient-texts', 'service-areas', 'planner', 'courier-pay', 'courier-rules', 'surcharges', 'weather', 'sign-in', 'smart-dispatch', 'dispatch-pay-boost', 'cold-chain-dispatch', 'ai', 'eta-watch', 'seller-sla', 'payouts-instant'));

-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- One more settings section (handoff 84): `ai`, the Market's AI settings (emergency stop,
-- capability switches, budget caps, model per task). One senior admin (the operations key),
-- audited, no second admin: the emergency stop must work at once.
ALTER TABLE "settings"."changes"
  DROP CONSTRAINT "changes_section_check",
  ADD CONSTRAINT "changes_section_check" CHECK ("section" IN ('rate-card', 'dispatch-rules', 'service-level', 'scheduling', 'operating-hours', 'recipient-texts', 'service-areas', 'planner', 'courier-pay', 'courier-rules', 'surcharges', 'weather', 'sign-in', 'smart-dispatch', 'dispatch-pay-boost', 'cold-chain-dispatch', 'ai'));

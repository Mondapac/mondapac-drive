-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- One more settings section (handoff 99): `integrity`, each fraud signal's switch (off, shadow,
-- on) and score, the detectors' thresholds and the retention. One admin (the operations key),
-- audited. Named after package 101's section migration so it runs after it (each rewrites the
-- whole list).
ALTER TABLE "settings"."changes"
  DROP CONSTRAINT "changes_section_check",
  ADD CONSTRAINT "changes_section_check" CHECK ("section" IN ('rate-card', 'dispatch-rules', 'service-level', 'scheduling', 'operating-hours', 'recipient-texts', 'service-areas', 'planner', 'courier-pay', 'courier-rules', 'surcharges', 'weather', 'sign-in', 'smart-dispatch', 'dispatch-pay-boost', 'cold-chain-dispatch', 'ai', 'eta-watch', 'seller-sla', 'integrity'));

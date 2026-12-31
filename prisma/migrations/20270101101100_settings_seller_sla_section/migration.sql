-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- One more settings section (handoff 101): `seller-sla`, the seller SLA targets, wait tolerance,
-- offer lead minutes and the ready-gating switch (off, shadow, on). One admin (the operations
-- key), audited: it moves no money and a dispatcher can assign a held order at any moment.
ALTER TABLE "settings"."changes"
  DROP CONSTRAINT "changes_section_check",
  ADD CONSTRAINT "changes_section_check" CHECK ("section" IN ('rate-card', 'dispatch-rules', 'service-level', 'scheduling', 'operating-hours', 'recipient-texts', 'service-areas', 'planner', 'courier-pay', 'courier-rules', 'surcharges', 'weather', 'sign-in', 'smart-dispatch', 'dispatch-pay-boost', 'cold-chain-dispatch', 'ai', 'eta-watch', 'seller-sla'));

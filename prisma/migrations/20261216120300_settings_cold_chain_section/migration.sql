-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- One more settings section (package 81, Hassan L4 of package 80): the cold-chain limit of smart
-- dispatch leaves `smart-dispatch` (one admin) for `cold-chain-dispatch`, which a second admin
-- approves. The second-admin rule is the domain's (`needsApproval`), deliberately not this
-- check's second-admin list, so that the owner's answer, if it is "one admin", is one flag.
ALTER TABLE "settings"."changes"
  DROP CONSTRAINT "changes_section_check",
  ADD CONSTRAINT "changes_section_check" CHECK ("section" IN ('rate-card', 'dispatch-rules', 'service-level', 'scheduling', 'operating-hours', 'recipient-texts', 'service-areas', 'planner', 'courier-pay', 'courier-rules', 'surcharges', 'weather', 'sign-in', 'smart-dispatch', 'dispatch-pay-boost', 'cold-chain-dispatch'));

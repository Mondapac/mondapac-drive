-- Package 90 after merging packages 96 and 101: their section checks were written without
-- 'communications' and run after 20270101090100, so the section is added back here. A later
-- migration that rewrites changes_section_check must keep every section listed below.
SET lock_timeout = '5s';

ALTER TABLE "settings"."changes"
  DROP CONSTRAINT "changes_section_check",
  ADD CONSTRAINT "changes_section_check" CHECK ("section" IN ('rate-card', 'dispatch-rules', 'service-level', 'scheduling', 'operating-hours', 'recipient-texts', 'service-areas', 'planner', 'courier-pay', 'courier-rules', 'surcharges', 'weather', 'sign-in', 'smart-dispatch', 'dispatch-pay-boost', 'cold-chain-dispatch', 'ai', 'eta-watch', 'seller-sla', 'communications'));

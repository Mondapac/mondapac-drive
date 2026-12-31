-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- Reverses 20270101101200_settings_payouts_instant_section. Fails while a change of the section
-- exists: changes are never deleted, so the down migration does not drop them.
DO $refuse$
BEGIN
  IF EXISTS (SELECT FROM "settings"."changes" WHERE "section" = 'payouts-instant') THEN
    RAISE EXCEPTION 'settings holds cash-out changes; the down migration keeps them';
  END IF;
END
$refuse$;

ALTER TABLE "settings"."changes"
  DROP CONSTRAINT "changes_section_check",
  ADD CONSTRAINT "changes_section_check" CHECK ("section" IN ('rate-card', 'dispatch-rules', 'service-level', 'scheduling', 'operating-hours', 'recipient-texts', 'service-areas', 'planner', 'courier-pay', 'courier-rules', 'surcharges', 'weather', 'sign-in', 'smart-dispatch', 'dispatch-pay-boost', 'cold-chain-dispatch', 'ai', 'eta-watch', 'seller-sla'));

-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- Reverses 20261216090000_settings_surcharges_weather_sign_in. Fails while a change of one of
-- its sections exists: changes are never deleted, so the down migration does not drop them.
DO $refuse$
BEGIN
  IF EXISTS (SELECT FROM "settings"."changes" WHERE "section" IN ('surcharges', 'weather', 'sign-in')) THEN
    RAISE EXCEPTION 'settings holds surcharges, weather or sign-in changes; the down migration keeps them';
  END IF;
END
$refuse$;

ALTER TABLE "settings"."changes"
  DROP CONSTRAINT "changes_second_admin_check",
  ADD CONSTRAINT "changes_second_admin_check" CHECK (NOT ("section" IN ('rate-card', 'courier-pay', 'courier-rules', 'recipient-texts') AND "status" IN ('approved', 'rejected') AND "decided_by" = "proposed_by")),
  DROP CONSTRAINT "changes_section_check",
  ADD CONSTRAINT "changes_section_check" CHECK ("section" IN ('rate-card', 'dispatch-rules', 'service-level', 'scheduling', 'operating-hours', 'recipient-texts', 'service-areas', 'planner', 'courier-pay', 'courier-rules'));

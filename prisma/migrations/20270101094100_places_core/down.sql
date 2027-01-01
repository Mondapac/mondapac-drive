-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- Reverses 20270101094100_places_core. Fails while a row exists: data is never dropped by a
-- down migration.
DO $refuse$
BEGIN
  IF EXISTS (SELECT FROM "places"."places")
    OR EXISTS (SELECT FROM "places"."notes")
    OR EXISTS (SELECT FROM "places"."pin_samples")
    OR EXISTS (SELECT FROM "places"."stop_presence")
    OR EXISTS (SELECT FROM "places"."geofence_arrivals")
    OR EXISTS (SELECT FROM "places"."place_revisions")
    OR EXISTS (SELECT FROM "places"."inbox") THEN
    RAISE EXCEPTION 'places holds data; the down migration does not drop it';
  END IF;
END
$refuse$;

REVOKE ALL ON TABLE "places"."inbox" FROM "drive_app";
REVOKE ALL ON TABLE "places"."place_revisions" FROM "drive_app";
REVOKE ALL ON TABLE "places"."geofence_arrivals" FROM "drive_app";
REVOKE ALL ON TABLE "places"."stop_presence" FROM "drive_app";
REVOKE ALL ON TABLE "places"."pin_samples" FROM "drive_app";
REVOKE ALL ON TABLE "places"."notes" FROM "drive_app";
REVOKE ALL ON TABLE "places"."places" FROM "drive_app";
REVOKE USAGE ON SCHEMA "places" FROM "drive_app";
DROP TABLE "places"."inbox";
DROP TABLE "places"."place_revisions";
DROP TABLE "places"."geofence_arrivals";
DROP TABLE "places"."stop_presence";
DROP TABLE "places"."pin_samples";
DROP TABLE "places"."notes";
DROP TABLE "places"."places";
DROP SCHEMA "places";

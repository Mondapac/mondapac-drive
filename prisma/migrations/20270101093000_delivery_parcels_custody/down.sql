-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- Reverses 20270101093000_delivery_parcels_custody.
REVOKE ALL ON TABLE "delivery"."custody_events" FROM "drive_app";
REVOKE ALL ON TABLE "delivery"."parcels" FROM "drive_app";
DROP TABLE "delivery"."custody_events";
DROP TABLE "delivery"."parcels";

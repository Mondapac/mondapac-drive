-- Reverts 20270101111000_delivery_parcels_replace.
SET lock_timeout = '5s';

REVOKE DELETE ON TABLE "delivery"."parcels" FROM "drive_app";

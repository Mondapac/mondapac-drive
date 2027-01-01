-- Reverts 20270101111000_delivery_parcels_replace: parcels are insert-only again.
SET lock_timeout = '5s';

DROP TRIGGER IF EXISTS "parcels_guard_delete" ON "delivery"."parcels";
DROP FUNCTION IF EXISTS "delivery"."parcels_guard_delete"();
REVOKE DELETE ON TABLE "delivery"."parcels" FROM "drive_app";

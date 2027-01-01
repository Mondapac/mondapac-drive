-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- Package 93 follow-up: the merchant sets a booked delivery's parcels once they are packed
-- (PUT /delivery/deliveries/:id/parcels, or `parcels` on the ready signal). The new list
-- replaces the old rows; the custody log keeps both lists' `labelled` entries (append-only).
-- The application refuses once the courier has scanned a parcel or picked the delivery up.
GRANT DELETE ON TABLE "delivery"."parcels" TO "drive_app";

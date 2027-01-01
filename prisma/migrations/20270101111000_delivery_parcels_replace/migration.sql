-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- Package 93 follow-up: the merchant sets a booked delivery's parcels once they are packed
-- (PUT /delivery/deliveries/:id/parcels, or `parcels` on the ready signal). The new list
-- replaces the old rows; the custody log keeps both lists' `labelled` entries (append-only).
GRANT DELETE ON TABLE "delivery"."parcels" TO "drive_app";

-- Hand-written (Hassan M1): the database itself refuses to delete a parcel once the delivery is
-- past the pickup or any of its parcels was scanned, whatever the application does. FOR SHARE
-- on the delivery row waits for a pickup that is committing at the same moment and then sees
-- its status, so a change cannot slip in after the handover.
CREATE FUNCTION "delivery"."parcels_guard_delete"() RETURNS trigger
  LANGUAGE plpgsql
AS $$
DECLARE
  current_status VARCHAR(24);
BEGIN
  SELECT d."status" INTO current_status
    FROM "delivery"."deliveries" d
   WHERE d."market_id" = OLD."market_id" AND d."id" = OLD."delivery_id"
     FOR SHARE;
  IF current_status IS NULL
     OR current_status NOT IN ('SCHEDULED', 'DISPATCHING', 'ASSIGNED', 'AT_PICKUP') THEN
    RAISE EXCEPTION 'delivery.parcels: the parcels of a delivery in % cannot change', current_status
      USING ERRCODE = 'restrict_violation';
  END IF;
  IF EXISTS (
    SELECT 1 FROM "delivery"."custody_events" e
     WHERE e."market_id" = OLD."market_id"
       AND e."delivery_id" = OLD."delivery_id"
       AND e."step" <> 'labelled'
  ) THEN
    RAISE EXCEPTION 'delivery.parcels: the parcels of a scanned delivery cannot change'
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN OLD;
END;
$$;

CREATE TRIGGER "parcels_guard_delete"
  BEFORE DELETE ON "delivery"."parcels"
  FOR EACH ROW EXECUTE FUNCTION "delivery"."parcels_guard_delete"();

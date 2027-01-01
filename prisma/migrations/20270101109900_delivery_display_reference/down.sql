-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- Reverses 20270101109900_delivery_display_reference.
ALTER TABLE "delivery"."deliveries"
  DROP CONSTRAINT "deliveries_display_reference_check",
  DROP COLUMN "display_reference";

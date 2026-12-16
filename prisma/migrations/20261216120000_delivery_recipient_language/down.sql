-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- Reverses 20261216120000_delivery_recipient_language.
ALTER TABLE "delivery"."deliveries"
  DROP CONSTRAINT "deliveries_recipient_language_check",
  DROP COLUMN "recipient_language";

-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- Package 81: the recipient's language for the SMS, from the booking's `dropoff.language`. A
-- BCP 47 tag in canonical case (`fa`, `zh-Hant`, `pt-BR`, `es-419`); null when the booking named
-- none, and then the recipient gets the Market's language. Written once, at insert.
ALTER TABLE "delivery"."deliveries"
  ADD COLUMN "recipient_language" VARCHAR(12),
  ADD CONSTRAINT "deliveries_recipient_language_check" CHECK (
    "recipient_language" IS NULL
    OR "recipient_language" ~ '^[a-z]{2,3}(-[A-Z][a-z]{3})?(-([A-Z]{2}|[0-9]{3}))?$'
  );

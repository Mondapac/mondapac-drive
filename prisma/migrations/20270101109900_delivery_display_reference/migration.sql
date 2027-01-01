-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- Package 109 (marketplace integration gaps): the reference the recipient sees (SMS, tracking
-- page) when the merchant gives one apart from its idempotency key `external_reference`. Written
-- at insert only (covered by the table's INSERT grant); null means the recipient sees
-- external_reference.
ALTER TABLE "delivery"."deliveries"
  ADD COLUMN "display_reference" VARCHAR(32),
  ADD CONSTRAINT "deliveries_display_reference_check"
    CHECK ("display_reference" IS NULL OR "display_reference" ~ '^[A-Za-z0-9_#-]{1,32}$');

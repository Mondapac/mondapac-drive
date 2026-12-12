-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- Package 64 (delivery search, detail and exceptions).

-- 1. A readable delivery number per Market: 1, 2, 3, ... in booking order, never reused. The
--    counter row of a Market is taken with one INSERT ... ON CONFLICT DO UPDATE in the booking's
--    unit, so two bookings never share a number (a booking that turns out to be a retry leaves a
--    gap, which is fine).
CREATE TABLE "delivery"."number_counters" (
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "last_number" BIGINT NOT NULL,

    CONSTRAINT "number_counters_pkey" PRIMARY KEY ("market_id", "tenant_id")
);

ALTER TABLE "delivery"."number_counters"
  ADD CONSTRAINT "number_counters_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "number_counters_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "number_counters_last_number_check" CHECK ("last_number" >= 1);

ALTER TABLE "delivery"."deliveries"
  ADD COLUMN "number" BIGINT,
  -- The attempt at the door: 1, then one more for each re-attempt after a failed one.
  ADD COLUMN "attempt" INTEGER NOT NULL DEFAULT 1,
  ADD CONSTRAINT "deliveries_attempt_check" CHECK ("attempt" BETWEEN 1 AND 20),
  ADD CONSTRAINT "deliveries_number_check" CHECK ("number" IS NULL OR "number" >= 1);

-- Existing deliveries are numbered in booking order (the id is a UUIDv7).
UPDATE "delivery"."deliveries" AS d
   SET "number" = n."number"
  FROM (
    SELECT "market_id", "id",
           ROW_NUMBER() OVER (PARTITION BY "market_id", "tenant_id" ORDER BY "created_at", "id") AS "number"
      FROM "delivery"."deliveries"
  ) AS n
 WHERE d."market_id" = n."market_id" AND d."id" = n."id";

INSERT INTO "delivery"."number_counters" ("market_id", "tenant_id", "last_number")
SELECT "market_id", "tenant_id", MAX("number")
  FROM "delivery"."deliveries"
 GROUP BY "market_id", "tenant_id";

CREATE UNIQUE INDEX "deliveries_market_id_tenant_id_number_key" ON "delivery"."deliveries"("market_id", "tenant_id", "number");

-- 2. Search columns the database keeps from the stops (never written by the application):
--    reference, drop-off suburb, address and postcode in lower case; the drop-off phone's digits
--    (searched by its last digits); the pickup contact, which is the seller.
ALTER TABLE "delivery"."deliveries"
  ADD COLUMN "search_text" TEXT
    GENERATED ALWAYS AS (lower(
      "external_reference" || ' ' ||
      coalesce("dropoff" ->> 'suburb', '') || ' ' ||
      coalesce("dropoff" ->> 'address', '') || ' ' ||
      coalesce("dropoff" ->> 'postcode', '')
    )) STORED,
  ADD COLUMN "dropoff_phone_digits" TEXT
    GENERATED ALWAYS AS (regexp_replace(coalesce("dropoff" ->> 'contactPhone', ''), '[^0-9]', '', 'g')) STORED,
  ADD COLUMN "seller_name" TEXT
    GENERATED ALWAYS AS (lower(coalesce("pickup" ->> 'contactName', ''))) STORED;

CREATE INDEX "deliveries_market_id_created_at_idx" ON "delivery"."deliveries"("market_id", "created_at");
CREATE INDEX "deliveries_market_id_window_start_idx" ON "delivery"."deliveries"("market_id", "window_start");

-- 3. The operations timeline of a delivery: internal notes and the admin actions taken on it,
--    who and when. Append-only; the security record of the same actions is the platform audit.
CREATE TABLE "delivery"."activity" (
    "id" UUID NOT NULL,
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "delivery_id" UUID NOT NULL,
    "author_account_id" VARCHAR(64) NOT NULL,
    "kind" VARCHAR(32) NOT NULL,
    "body" VARCHAR(1000),
    "created_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "activity_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "activity_market_id_id_key" ON "delivery"."activity"("market_id", "id");
CREATE INDEX "activity_market_id_delivery_id_created_at_idx" ON "delivery"."activity"("market_id", "delivery_id", "created_at");

ALTER TABLE "delivery"."activity"
  ADD CONSTRAINT "activity_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "activity_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "activity_kind_check" CHECK ("kind" IN ('note', 'dropoff-edited', 'marked-failed',
    'reattempt-started', 'return-started', 'booked-again', 'credit-requested', 'proof-viewed')),
  ADD CONSTRAINT "activity_market_id_delivery_id_fkey" FOREIGN KEY ("market_id", "delivery_id")
    REFERENCES "delivery"."deliveries"("market_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- Grants (database-designer): an admin edits the drop-off before pickup and a re-attempt counts
-- up; the counter moves; the timeline is append-only.
GRANT UPDATE ("dropoff", "attempt") ON TABLE "delivery"."deliveries" TO "drive_app";
GRANT SELECT, INSERT, UPDATE ("last_number") ON TABLE "delivery"."number_counters" TO "drive_app";
GRANT SELECT, INSERT ON TABLE "delivery"."activity" TO "drive_app";

-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- Package 102: returns, multi-seller orders and the ID and age check at the drop-off.

-- 1. What a booking asked beyond a plain delivery, one row per delivery that asked anything:
--    a return (its type, the merchant's return reference, the delivery it returns, its fee), the
--    merchant order it is a part of, and the ID check its item categories need. Written once at
--    booking; a later settings change leaves it.
CREATE TABLE "delivery"."delivery_terms" (
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "delivery_id" UUID NOT NULL,
    "merchant_id" VARCHAR(64) NOT NULL,
    "kind" VARCHAR(8) NOT NULL,
    "return_type" VARCHAR(40),
    "rma_reference" VARCHAR(128),
    "original_delivery_id" UUID,
    "return_fee" BIGINT,
    "order_reference" VARCHAR(128),
    "categories" VARCHAR(40)[] NOT NULL DEFAULT '{}',
    "id_required" BOOLEAN NOT NULL DEFAULT false,
    "minimum_age" SMALLINT,
    "created_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "delivery_terms_pkey" PRIMARY KEY ("market_id", "delivery_id")
);

-- The parts of one merchant order, in booking order.
CREATE INDEX "delivery_terms_order_idx" ON "delivery"."delivery_terms"("market_id", "merchant_id", "order_reference", "created_at")
  WHERE "order_reference" IS NOT NULL;
-- The returns of a delivery.
CREATE INDEX "delivery_terms_original_idx" ON "delivery"."delivery_terms"("market_id", "original_delivery_id")
  WHERE "original_delivery_id" IS NOT NULL;

ALTER TABLE "delivery"."delivery_terms"
  ADD CONSTRAINT "delivery_terms_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "delivery_terms_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "delivery_terms_kind_check" CHECK ("kind" IN ('delivery', 'return')),
  -- A return names its type and fee; a delivery names neither, nor a return reference.
  ADD CONSTRAINT "delivery_terms_return_check" CHECK (
    ("kind" = 'return') = ("return_type" IS NOT NULL) AND
    ("kind" = 'return') = ("return_fee" IS NOT NULL) AND
    ("kind" = 'return' OR ("rma_reference" IS NULL AND "original_delivery_id" IS NULL))),
  ADD CONSTRAINT "delivery_terms_return_type_check" CHECK ("return_type" IS NULL OR "return_type" ~ '^[a-z0-9][a-z0-9-]{0,39}$'),
  ADD CONSTRAINT "delivery_terms_return_fee_check" CHECK ("return_fee" IS NULL OR "return_fee" >= 0),
  ADD CONSTRAINT "delivery_terms_minimum_age_check" CHECK ("minimum_age" IS NULL OR ("minimum_age" BETWEEN 1 AND 99 AND "id_required")),
  ADD CONSTRAINT "delivery_terms_categories_check" CHECK (cardinality("categories") <= 10),
  ADD CONSTRAINT "delivery_terms_market_id_delivery_id_fkey" FOREIGN KEY ("market_id", "delivery_id")
    REFERENCES "delivery"."deliveries"("market_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  ADD CONSTRAINT "delivery_terms_market_id_original_delivery_id_fkey" FOREIGN KEY ("market_id", "original_delivery_id")
    REFERENCES "delivery"."deliveries"("market_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- 2. ID photos a courier took at the door, only while the Market keeps them
--    (`verification.storeIdImages`). The bytes are in private object storage under a key made of
--    the ids; `purged_at` is set when the retention job deleted them.
CREATE TABLE "delivery"."id_images" (
    "id" UUID NOT NULL,
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "delivery_id" UUID NOT NULL,
    "courier_id" VARCHAR(64) NOT NULL,
    "media_type" VARCHAR(16) NOT NULL,
    "size_bytes" INTEGER NOT NULL,
    -- 1 to 3: the unique slot keeps two uploads at once from passing the limit (Hassan L2).
    "slot" SMALLINT NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL,
    "purge_after" TIMESTAMPTZ(6) NOT NULL,
    "purged_at" TIMESTAMPTZ(6),

    CONSTRAINT "id_images_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "id_images_market_id_id_key" ON "delivery"."id_images"("market_id", "id");
CREATE UNIQUE INDEX "id_images_market_id_delivery_id_slot_key" ON "delivery"."id_images"("market_id", "delivery_id", "slot");
-- The retention job: photos due for deletion.
CREATE INDEX "id_images_purge_idx" ON "delivery"."id_images"("purge_after") WHERE "purged_at" IS NULL;

ALTER TABLE "delivery"."id_images"
  ADD CONSTRAINT "id_images_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "id_images_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "id_images_media_type_check" CHECK ("media_type" IN ('image/jpeg', 'image/png')),
  ADD CONSTRAINT "id_images_size_check" CHECK ("size_bytes" BETWEEN 1 AND 5242880),
  ADD CONSTRAINT "id_images_slot_check" CHECK ("slot" BETWEEN 1 AND 3),
  ADD CONSTRAINT "id_images_purge_check" CHECK ("purge_after" > "created_at"),
  ADD CONSTRAINT "id_images_market_id_delivery_id_fkey" FOREIGN KEY ("market_id", "delivery_id")
    REFERENCES "delivery"."deliveries"("market_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- 3. The checks at the door: the result only. Never the birth date; the ID's last four and expiry
--    only while the Market keeps them. Append-only.
CREATE TABLE "delivery"."id_checks" (
    "id" UUID NOT NULL,
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "delivery_id" UUID NOT NULL,
    "attempt" INTEGER NOT NULL,
    "courier_id" VARCHAR(64) NOT NULL,
    "outcome" VARCHAR(8) NOT NULL,
    "method" VARCHAR(8) NOT NULL,
    "document_type" VARCHAR(16),
    "age_confirmed" BOOLEAN,
    "document_last4" VARCHAR(4),
    "document_expiry" DATE,
    "refusal_reason" VARCHAR(24),
    "image_id" UUID,
    "at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "id_checks_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "id_checks_market_id_id_key" ON "delivery"."id_checks"("market_id", "id");
CREATE INDEX "id_checks_market_id_delivery_id_at_idx" ON "delivery"."id_checks"("market_id", "delivery_id", "at");

ALTER TABLE "delivery"."id_checks"
  ADD CONSTRAINT "id_checks_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "id_checks_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "id_checks_attempt_check" CHECK ("attempt" BETWEEN 1 AND 20),
  ADD CONSTRAINT "id_checks_outcome_check" CHECK ("outcome" IN ('passed', 'refused')),
  ADD CONSTRAINT "id_checks_method_check" CHECK ("method" IN ('id-photo', 'id-scan', 'visual')),
  ADD CONSTRAINT "id_checks_document_type_check" CHECK ("document_type" IS NULL OR "document_type" IN ('driver-licence', 'passport', 'proof-of-age', 'other')),
  ADD CONSTRAINT "id_checks_last4_check" CHECK ("document_last4" IS NULL OR "document_last4" ~ '^[A-Z0-9]{4}$'),
  -- A pass names the document; a refusal says why, and only a refusal does.
  ADD CONSTRAINT "id_checks_outcome_fields_check" CHECK (
    ("outcome" = 'passed' AND "document_type" IS NOT NULL AND "refusal_reason" IS NULL) OR
    ("outcome" = 'refused' AND "refusal_reason" IS NOT NULL)),
  ADD CONSTRAINT "id_checks_refusal_reason_check" CHECK ("refusal_reason" IS NULL OR "refusal_reason" IN ('no-id', 'underage', 'id-expired', 'id-mismatch', 'recipient-absent', 'recipient-refused', 'other')),
  ADD CONSTRAINT "id_checks_market_id_delivery_id_fkey" FOREIGN KEY ("market_id", "delivery_id")
    REFERENCES "delivery"."deliveries"("market_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  ADD CONSTRAINT "id_checks_market_id_image_id_fkey" FOREIGN KEY ("market_id", "image_id")
    REFERENCES "delivery"."id_images"("market_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- Grants (database-designer): terms and checks are append-only; an ID photo row only gets its
-- `purged_at` once the retention job deleted the bytes (Privacy Act).
GRANT SELECT, INSERT ON TABLE "delivery"."delivery_terms" TO "drive_app";
GRANT SELECT, INSERT ON TABLE "delivery"."id_checks" TO "drive_app";
GRANT SELECT, INSERT ON TABLE "delivery"."id_images" TO "drive_app";
GRANT UPDATE ("purged_at") ON TABLE "delivery"."id_images" TO "drive_app";
-- The retention job clears the ID's last four and expiry (Hassan M2); nothing else changes.
GRANT UPDATE ("document_last4", "document_expiry") ON TABLE "delivery"."id_checks" TO "drive_app";

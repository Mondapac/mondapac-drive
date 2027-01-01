-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- Feedback (handoff 95): the recipient's instructions, safe place and drop-off choice, requests
-- for a new window, problem reports, ratings both ways (recipient of the delivery, courier of the
-- pickup and the drop-off), tips for the courier, and the module's outbox. No inbox: feedback
-- consumes no event.
-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "feedback";

-- CreateTable
CREATE TABLE "feedback"."preferences" (
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "delivery_id" UUID NOT NULL,
    "drop_preference" VARCHAR(16),
    "instructions" VARCHAR(500),
    "safe_place" VARCHAR(500),
    "changes" SMALLINT NOT NULL,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "version" INTEGER NOT NULL,

    CONSTRAINT "preferences_pkey" PRIMARY KEY ("market_id","delivery_id")
);

-- CreateTable
CREATE TABLE "feedback"."ratings" (
    "id" UUID NOT NULL,
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "delivery_id" UUID NOT NULL,
    "target" VARCHAR(10) NOT NULL,
    "score" SMALLINT NOT NULL,
    "tags" TEXT[],
    "comment" VARCHAR(1000),
    "courier_id" VARCHAR(64),
    "merchant_id" VARCHAR(64) NOT NULL,
    "seller_key" VARCHAR(200),
    "seller_name" VARCHAR(200),
    "rated_by" VARCHAR(64),
    "created_at" TIMESTAMPTZ(6) NOT NULL,
    "review_status" VARCHAR(8) NOT NULL,
    "review_note" VARCHAR(1000),
    "reviewed_by" VARCHAR(64),
    "reviewed_at" TIMESTAMPTZ(6),
    "version" INTEGER NOT NULL,

    CONSTRAINT "ratings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "feedback"."problems" (
    "id" UUID NOT NULL,
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "delivery_id" UUID NOT NULL,
    "merchant_id" VARCHAR(64) NOT NULL,
    "courier_id" VARCHAR(64),
    "type" VARCHAR(24) NOT NULL,
    "comment" VARCHAR(1000),
    "status" VARCHAR(8) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL,
    "closed_by" VARCHAR(64),
    "closed_at" TIMESTAMPTZ(6),
    "close_note" VARCHAR(1000),
    "version" INTEGER NOT NULL,

    CONSTRAINT "problems_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "feedback"."requests" (
    "id" UUID NOT NULL,
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "delivery_id" UUID NOT NULL,
    "merchant_id" VARCHAR(64) NOT NULL,
    "kind" VARCHAR(12) NOT NULL,
    "window_start" TIMESTAMPTZ(6) NOT NULL,
    "window_end" TIMESTAMPTZ(6) NOT NULL,
    "status" VARCHAR(10) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL,
    "closed_by" VARCHAR(64),
    "closed_at" TIMESTAMPTZ(6),
    "version" INTEGER NOT NULL,

    CONSTRAINT "requests_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "feedback"."tips" (
    "id" UUID NOT NULL,
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "delivery_id" UUID NOT NULL,
    "courier_id" VARCHAR(64) NOT NULL,
    "amount" BIGINT NOT NULL,
    "currency" VARCHAR(3) NOT NULL,
    "status" VARCHAR(8) NOT NULL,
    "provider" VARCHAR(24),
    "provider_ref" VARCHAR(200),
    "created_at" TIMESTAMPTZ(6) NOT NULL,
    "paid_at" TIMESTAMPTZ(6),
    "version" INTEGER NOT NULL,

    CONSTRAINT "tips_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "feedback"."outbox" (
    "event_id" UUID NOT NULL,
    "type" TEXT NOT NULL,
    "occurred_at" TIMESTAMPTZ(6) NOT NULL,
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "aggregate_type" TEXT NOT NULL,
    "aggregate_id" UUID NOT NULL,
    "aggregate_version" INTEGER NOT NULL,
    "correlation_id" TEXT NOT NULL,
    "causation_id" UUID,
    "payload" JSONB NOT NULL,
    "published_at" TIMESTAMPTZ(6),

    CONSTRAINT "outbox_pkey" PRIMARY KEY ("event_id")
);

-- CreateIndex
CREATE INDEX "preferences_market_id_updated_at_idx" ON "feedback"."preferences"("market_id", "updated_at");

-- CreateIndex
CREATE INDEX "ratings_market_id_review_status_created_at_idx" ON "feedback"."ratings"("market_id", "review_status", "created_at");

-- CreateIndex
CREATE INDEX "ratings_market_id_created_at_idx" ON "feedback"."ratings"("market_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "ratings_market_id_delivery_id_target_key" ON "feedback"."ratings"("market_id", "delivery_id", "target");

-- CreateIndex
CREATE INDEX "problems_market_id_status_created_at_idx" ON "feedback"."problems"("market_id", "status", "created_at");

-- CreateIndex
CREATE INDEX "problems_market_id_delivery_id_idx" ON "feedback"."problems"("market_id", "delivery_id");

-- CreateIndex
CREATE INDEX "requests_market_id_status_created_at_idx" ON "feedback"."requests"("market_id", "status", "created_at");

-- CreateIndex
CREATE INDEX "requests_market_id_delivery_id_idx" ON "feedback"."requests"("market_id", "delivery_id");

-- CreateIndex
CREATE INDEX "tips_market_id_created_at_idx" ON "feedback"."tips"("market_id", "created_at");

-- CreateIndex
CREATE INDEX "tips_market_id_delivery_id_idx" ON "feedback"."tips"("market_id", "delivery_id");

-- CreateIndex
CREATE UNIQUE INDEX "outbox_market_id_aggregate_id_aggregate_version_key" ON "feedback"."outbox"("market_id", "aggregate_id", "aggregate_version");


-- Hand-written CHECKs (Prisma cannot express them). Codes are the domain's closed lists.
ALTER TABLE "feedback"."preferences"
  ADD CONSTRAINT "preferences_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "preferences_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "preferences_drop_preference_check" CHECK ("drop_preference" IS NULL OR "drop_preference" IN ('leave_at_door', 'hand_to_me')),
  ADD CONSTRAINT "preferences_text_check" CHECK (
    ("instructions" IS NULL OR char_length(btrim("instructions")) >= 1)
    AND ("safe_place" IS NULL OR char_length(btrim("safe_place")) >= 1)),
  ADD CONSTRAINT "preferences_changes_check" CHECK ("changes" >= 1),
  ADD CONSTRAINT "preferences_version_check" CHECK ("version" >= 1);

ALTER TABLE "feedback"."ratings"
  ADD CONSTRAINT "ratings_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "ratings_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "ratings_target_check" CHECK ("target" IN ('delivery', 'pickup', 'dropoff')),
  ADD CONSTRAINT "ratings_score_check" CHECK ("score" BETWEEN 1 AND 5),
  ADD CONSTRAINT "ratings_tags_check" CHECK ("tags" IS NOT NULL AND cardinality("tags") <= 20),
  -- The recipient rates the delivery; a courier account rates the pickup and the drop-off.
  ADD CONSTRAINT "ratings_rated_by_check" CHECK (("target" = 'delivery') = ("rated_by" IS NULL)),
  ADD CONSTRAINT "ratings_review_check" CHECK (
    "review_status" IN ('none', 'open', 'closed')
    AND (("review_status" = 'closed') = ("reviewed_at" IS NOT NULL))
    AND (("reviewed_at" IS NULL) = ("reviewed_by" IS NULL))),
  ADD CONSTRAINT "ratings_version_check" CHECK ("version" >= 1);

ALTER TABLE "feedback"."problems"
  ADD CONSTRAINT "problems_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "problems_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "problems_type_check" CHECK ("type" IN ('not-received', 'damaged', 'wrong-item', 'missing-item', 'late', 'courier-conduct', 'other')),
  ADD CONSTRAINT "problems_status_check" CHECK (
    "status" IN ('open', 'closed')
    AND (("status" = 'closed') = ("closed_at" IS NOT NULL))
    AND (("closed_at" IS NULL) = ("closed_by" IS NULL))),
  ADD CONSTRAINT "problems_version_check" CHECK ("version" >= 1);

ALTER TABLE "feedback"."requests"
  ADD CONSTRAINT "requests_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "requests_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "requests_kind_check" CHECK ("kind" IN ('reschedule', 'redelivery')),
  ADD CONSTRAINT "requests_window_check" CHECK ("window_end" > "window_start"),
  ADD CONSTRAINT "requests_status_check" CHECK (
    "status" IN ('sent', 'done', 'declined')
    AND (("status" = 'sent') = ("closed_at" IS NULL))
    AND (("closed_at" IS NULL) = ("closed_by" IS NULL))),
  ADD CONSTRAINT "requests_version_check" CHECK ("version" >= 1);

ALTER TABLE "feedback"."tips"
  ADD CONSTRAINT "tips_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "tips_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "tips_amount_check" CHECK ("amount" > 0 AND "currency" ~ '^[A-Z]{3}$'),
  ADD CONSTRAINT "tips_status_check" CHECK (
    "status" IN ('pending', 'paid', 'failed', 'expired')
    AND (("status" = 'paid') = ("paid_at" IS NOT NULL))),
  ADD CONSTRAINT "tips_version_check" CHECK ("version" >= 1);

-- One tip in flight or paid per delivery. Invisible to Prisma.
CREATE UNIQUE INDEX "tips_market_id_delivery_id_live_key" ON "feedback"."tips" ("market_id", "delivery_id") WHERE "status" IN ('pending', 'paid');

ALTER TABLE "feedback"."outbox"
  ADD CONSTRAINT "outbox_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "outbox_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "outbox_type_check" CHECK ("type" ~ '^feedback\.[a-z0-9-]+\.v[1-9][0-9]*$'),
  ADD CONSTRAINT "outbox_aggregate_type_check" CHECK ("aggregate_type" ~ '^[a-z][a-z0-9-]*$'),
  ADD CONSTRAINT "outbox_aggregate_version_check" CHECK ("aggregate_version" >= 1),
  ADD CONSTRAINT "outbox_correlation_id_check" CHECK ("correlation_id" ~ '^[A-Za-z0-9._-]{8,128}$'),
  ADD CONSTRAINT "outbox_payload_check" CHECK (jsonb_typeof("payload") = 'object');

-- The relay's claim (platform persistence design 6.1). Invisible to Prisma.
CREATE INDEX "outbox_market_id_event_id_unpublished_idx" ON "feedback"."outbox" ("market_id", "event_id") WHERE "published_at" IS NULL;

-- Grants (database-designer): what was said and when never changes; only the review, the
-- outcome of a problem or request, the tip's payment state and the recipient's own wishes do.
-- The retention job deletes old rows (instructions after days, feedback after the Market's
-- retention). The outbox envelope is immutable.
GRANT USAGE ON SCHEMA "feedback" TO "drive_app";
GRANT SELECT, INSERT, DELETE ON TABLE "feedback"."preferences" TO "drive_app";
GRANT UPDATE ("drop_preference", "instructions", "safe_place", "changes", "updated_at", "version") ON TABLE "feedback"."preferences" TO "drive_app";
GRANT SELECT, INSERT, DELETE ON TABLE "feedback"."ratings" TO "drive_app";
GRANT UPDATE ("review_status", "review_note", "reviewed_by", "reviewed_at", "version") ON TABLE "feedback"."ratings" TO "drive_app";
GRANT SELECT, INSERT, DELETE ON TABLE "feedback"."problems" TO "drive_app";
GRANT UPDATE ("status", "closed_by", "closed_at", "close_note", "version") ON TABLE "feedback"."problems" TO "drive_app";
GRANT SELECT, INSERT, DELETE ON TABLE "feedback"."requests" TO "drive_app";
GRANT UPDATE ("status", "closed_by", "closed_at", "version") ON TABLE "feedback"."requests" TO "drive_app";
GRANT SELECT, INSERT ON TABLE "feedback"."tips" TO "drive_app";
GRANT UPDATE ("status", "provider", "provider_ref", "paid_at", "version") ON TABLE "feedback"."tips" TO "drive_app";
GRANT SELECT, INSERT, UPDATE ("published_at") ON TABLE "feedback"."outbox" TO "drive_app";

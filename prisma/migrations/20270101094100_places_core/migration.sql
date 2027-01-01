-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- Places (package 94): address memory and geofence arrival. Gate codes are stored encrypted
-- (subject keys, the place as subject); notes, samples and arrivals are purged by age.

CREATE SCHEMA IF NOT EXISTS "places";

CREATE TABLE "places"."places" (
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "id" UUID NOT NULL,
    "address_key" VARCHAR(64) NOT NULL,
    "address" VARCHAR(500) NOT NULL,
    "postcode" VARCHAR(16) NOT NULL,
    "search_text" VARCHAR(600) NOT NULL,
    "building" VARCHAR(120),
    "entrance" VARCHAR(1000),
    "parking" VARCHAR(1000),
    "access_code_sealed" TEXT,
    "has_data_key" BOOLEAN NOT NULL,
    "pin_lat" DOUBLE PRECISION,
    "pin_lng" DOUBLE PRECISION,
    "pin_source" VARCHAR(12),
    "sample_count" INTEGER NOT NULL,
    "anchor_lat" DOUBLE PRECISION NOT NULL,
    "anchor_lng" DOUBLE PRECISION NOT NULL,
    "anchor_geocoded" BOOLEAN NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "version" INTEGER NOT NULL,

    CONSTRAINT "places_pkey" PRIMARY KEY ("market_id","id")
);

CREATE TABLE "places"."notes" (
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "id" UUID NOT NULL,
    "place_id" UUID NOT NULL,
    "body" VARCHAR(1000) NOT NULL,
    "author_account_id" VARCHAR(64) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL,
    "hidden_at" TIMESTAMPTZ(6),

    CONSTRAINT "notes_pkey" PRIMARY KEY ("market_id","id")
);

CREATE TABLE "places"."pin_samples" (
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "id" UUID NOT NULL,
    "place_id" UUID NOT NULL,
    "kind" VARCHAR(12) NOT NULL,
    "lat" DOUBLE PRECISION NOT NULL,
    "lng" DOUBLE PRECISION NOT NULL,
    "author_account_id" VARCHAR(64),
    "recorded_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "pin_samples_pkey" PRIMARY KEY ("market_id","id")
);

CREATE TABLE "places"."stop_presence" (
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "delivery_id" UUID NOT NULL,
    "stop" VARCHAR(8) NOT NULL,
    "courier_account_id" VARCHAR(64) NOT NULL,
    "since" TIMESTAMPTZ(6) NOT NULL,
    "last_seen_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "stop_presence_pkey" PRIMARY KEY ("market_id","delivery_id","stop")
);

CREATE TABLE "places"."geofence_arrivals" (
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "delivery_id" UUID NOT NULL,
    "stop" VARCHAR(8) NOT NULL,
    "courier_account_id" VARCHAR(64) NOT NULL,
    "mode" VARCHAR(8),
    "detected_at" TIMESTAMPTZ(6),
    "manual_at" TIMESTAMPTZ(6),
    "applied" BOOLEAN NOT NULL,
    "undone_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "geofence_arrivals_pkey" PRIMARY KEY ("market_id","delivery_id","stop","courier_account_id")
);

-- The values a courier's change of the entrance, parking or gate code replaced.
CREATE TABLE "places"."place_revisions" (
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "id" UUID NOT NULL,
    "place_id" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "entrance" VARCHAR(1000),
    "parking" VARCHAR(1000),
    "access_code_sealed" TEXT,
    "changed_by" VARCHAR(64) NOT NULL,
    "changed_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "place_revisions_pkey" PRIMARY KEY ("market_id","id")
);

CREATE TABLE "places"."inbox" (
    "event_id" UUID NOT NULL,
    "handler" TEXT NOT NULL,
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "processed_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "inbox_pkey" PRIMARY KEY ("event_id","handler")
);

CREATE UNIQUE INDEX "places_market_id_address_key_key" ON "places"."places"("market_id", "address_key");
CREATE INDEX "notes_market_id_place_id_created_at_idx" ON "places"."notes"("market_id", "place_id", "created_at");
CREATE INDEX "notes_market_id_created_at_idx" ON "places"."notes"("market_id", "created_at");
CREATE INDEX "pin_samples_market_id_place_id_recorded_at_idx" ON "places"."pin_samples"("market_id", "place_id", "recorded_at");
CREATE INDEX "pin_samples_market_id_recorded_at_idx" ON "places"."pin_samples"("market_id", "recorded_at");
CREATE INDEX "place_revisions_market_id_place_id_changed_at_idx" ON "places"."place_revisions"("market_id", "place_id", "changed_at");
CREATE INDEX "place_revisions_market_id_changed_at_idx" ON "places"."place_revisions"("market_id", "changed_at");
CREATE INDEX "geofence_arrivals_market_id_detected_at_idx" ON "places"."geofence_arrivals"("market_id", "detected_at");
CREATE INDEX "geofence_arrivals_market_id_created_at_idx" ON "places"."geofence_arrivals"("market_id", "created_at");

ALTER TABLE "places"."places"
  ADD CONSTRAINT "places_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "places_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$');

ALTER TABLE "places"."notes"
  ADD CONSTRAINT "notes_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "notes_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$');

ALTER TABLE "places"."pin_samples"
  ADD CONSTRAINT "pin_samples_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "pin_samples_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$');

ALTER TABLE "places"."stop_presence"
  ADD CONSTRAINT "stop_presence_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "stop_presence_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$');

ALTER TABLE "places"."geofence_arrivals"
  ADD CONSTRAINT "geofence_arrivals_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "geofence_arrivals_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$');

ALTER TABLE "places"."inbox"
  ADD CONSTRAINT "inbox_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "inbox_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$');

ALTER TABLE "places"."places"
  ADD CONSTRAINT "places_address_key_check" CHECK ("address_key" ~ '^[0-9a-f]{64}$'),
  ADD CONSTRAINT "places_pin_check" CHECK (("pin_lat" IS NULL) = ("pin_lng" IS NULL) AND ("pin_lat" IS NULL) = ("pin_source" IS NULL)),
  ADD CONSTRAINT "places_pin_source_check" CHECK ("pin_source" IS NULL OR "pin_source" IN ('learned', 'corrected')),
  ADD CONSTRAINT "places_counts_check" CHECK ("sample_count" >= 0 AND "version" >= 1),
  ADD CONSTRAINT "places_access_code_key_check" CHECK ("access_code_sealed" IS NULL OR "has_data_key");

ALTER TABLE "places"."pin_samples"
  ADD CONSTRAINT "pin_samples_kind_check" CHECK ("kind" IN ('proof', 'correction'));

ALTER TABLE "places"."stop_presence"
  ADD CONSTRAINT "stop_presence_stop_check" CHECK ("stop" IN ('pickup', 'dropoff'));

ALTER TABLE "places"."geofence_arrivals"
  ADD CONSTRAINT "geofence_arrivals_stop_check" CHECK ("stop" IN ('pickup', 'dropoff')),
  ADD CONSTRAINT "geofence_arrivals_mode_check" CHECK ("mode" IS NULL OR "mode" IN ('shadow', 'on')),
  ADD CONSTRAINT "geofence_arrivals_detected_check" CHECK (("mode" IS NULL) = ("detected_at" IS NULL));

ALTER TABLE "places"."inbox"
  ADD CONSTRAINT "inbox_handler_check" CHECK ("handler" ~ '^places\.[a-z0-9-]+$');

ALTER TABLE "places"."place_revisions"
  ADD CONSTRAINT "place_revisions_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "place_revisions_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "place_revisions_version_check" CHECK ("version" >= 1);

ALTER TABLE "places"."places"
  ADD CONSTRAINT "places_pin_range_check" CHECK ("pin_lat" BETWEEN -90 AND 90 AND "pin_lng" BETWEEN -180 AND 180),
  ADD CONSTRAINT "places_anchor_range_check" CHECK ("anchor_lat" BETWEEN -90 AND 90 AND "anchor_lng" BETWEEN -180 AND 180);

ALTER TABLE "places"."pin_samples"
  ADD CONSTRAINT "pin_samples_range_check" CHECK ("lat" BETWEEN -90 AND 90 AND "lng" BETWEEN -180 AND 180),
  ADD CONSTRAINT "pin_samples_proof_author_check" CHECK ("kind" <> 'proof' OR "author_account_id" IS NULL);

ALTER TABLE "places"."notes"
  ADD CONSTRAINT "notes_body_check" CHECK (btrim("body") <> ''),
  ADD CONSTRAINT "notes_hidden_at_check" CHECK ("hidden_at" >= "created_at");

ALTER TABLE "places"."stop_presence"
  ADD CONSTRAINT "stop_presence_order_check" CHECK ("since" <= "last_seen_at");

-- The row of a courier at a stop is updated on every sweep.
ALTER TABLE "places"."stop_presence" SET (fillfactor = 80);

ALTER TABLE "places"."geofence_arrivals"
  ADD CONSTRAINT "geofence_arrivals_seen_check" CHECK ("detected_at" IS NOT NULL OR "manual_at" IS NOT NULL),
  ADD CONSTRAINT "geofence_arrivals_applied_check" CHECK (NOT "applied" OR "detected_at" IS NOT NULL);

-- Grants (database-designer): no foreign keys across schemas. A place is never deleted by the
-- application; its notes, samples, presence rows and arrivals are deleted by the retention job
-- or an admin's action.
GRANT USAGE ON SCHEMA "places" TO "drive_app";
GRANT SELECT, INSERT ON TABLE "places"."places" TO "drive_app";
GRANT UPDATE ("building", "entrance", "parking", "access_code_sealed", "has_data_key", "pin_lat", "pin_lng", "pin_source", "sample_count", "anchor_lat", "anchor_lng", "anchor_geocoded", "updated_at", "version") ON TABLE "places"."places" TO "drive_app";
GRANT SELECT, INSERT, DELETE ON TABLE "places"."notes" TO "drive_app";
GRANT UPDATE ("hidden_at") ON TABLE "places"."notes" TO "drive_app";
GRANT SELECT, INSERT, DELETE ON TABLE "places"."pin_samples" TO "drive_app";
GRANT SELECT, INSERT, DELETE ON TABLE "places"."stop_presence" TO "drive_app";
GRANT UPDATE ("courier_account_id", "since", "last_seen_at") ON TABLE "places"."stop_presence" TO "drive_app";
GRANT SELECT, INSERT, DELETE ON TABLE "places"."geofence_arrivals" TO "drive_app";
GRANT UPDATE ("mode", "detected_at", "manual_at", "applied", "undone_at") ON TABLE "places"."geofence_arrivals" TO "drive_app";
GRANT SELECT, INSERT, DELETE ON TABLE "places"."place_revisions" TO "drive_app";
GRANT UPDATE ("access_code_sealed") ON TABLE "places"."place_revisions" TO "drive_app";
GRANT SELECT, INSERT, DELETE ON TABLE "places"."inbox" TO "drive_app";

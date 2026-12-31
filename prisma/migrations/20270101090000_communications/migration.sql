-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- Number masking and chat (handoff 90): the masking session of each delivery (a keyed hash of the
-- recipient's number, never the number), chat messages (stored filtered), masked calls and their
-- one-time codes, reported messages, relay requests and the event inbox.

CREATE SCHEMA IF NOT EXISTS "communications";

CREATE TABLE "communications"."sessions" (
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "delivery_id" UUID NOT NULL,
    "pool_number" VARCHAR(16),
    "recipient_hash" VARCHAR(64) NOT NULL,
    "courier_account_id" VARCHAR(64),
    "closes_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "sessions_pkey" PRIMARY KEY ("market_id","delivery_id")
);

CREATE TABLE "communications"."messages" (
    "id" UUID NOT NULL,
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "delivery_id" UUID NOT NULL,
    "courier_account_id" VARCHAR(64),
    "channel" VARCHAR(12) NOT NULL,
    "author" VARCHAR(12) NOT NULL,
    "via" VARCHAR(8) NOT NULL,
    "body" TEXT NOT NULL,
    "quick_reply" BOOLEAN NOT NULL,
    "filtered" BOOLEAN NOT NULL,
    "provider_message_id" VARCHAR(64),
    "created_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "messages_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "communications"."calls" (
    "id" UUID NOT NULL,
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "delivery_id" UUID NOT NULL,
    "courier_account_id" VARCHAR(64),
    "direction" VARCHAR(24) NOT NULL,
    "status" VARCHAR(12) NOT NULL,
    "requested_at" TIMESTAMPTZ(6) NOT NULL,
    "ended_at" TIMESTAMPTZ(6),
    "duration_seconds" INTEGER,
    "pool_number" VARCHAR(16) NOT NULL,
    "code_hash" VARCHAR(64),
    "code_expires_at" TIMESTAMPTZ(6),
    "code_used_at" TIMESTAMPTZ(6),

    CONSTRAINT "calls_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "communications"."reports" (
    "id" UUID NOT NULL,
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "delivery_id" UUID NOT NULL,
    "message_id" UUID NOT NULL,
    "reported_by" VARCHAR(12) NOT NULL,
    "reason" VARCHAR(200) NOT NULL,
    "status" VARCHAR(12) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL,
    "resolved_at" TIMESTAMPTZ(6),
    "note" VARCHAR(500),

    CONSTRAINT "reports_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "communications"."relays" (
    "id" UUID NOT NULL,
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "delivery_id" UUID NOT NULL,
    "reason" VARCHAR(24) NOT NULL,
    "status" VARCHAR(8) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL,
    "closed_at" TIMESTAMPTZ(6),
    "note" VARCHAR(500),

    CONSTRAINT "relays_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "communications"."inbox" (
    "event_id" UUID NOT NULL,
    "handler" TEXT NOT NULL,
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "processed_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "inbox_pkey" PRIMARY KEY ("event_id","handler")
);

CREATE INDEX "sessions_market_id_recipient_hash_idx" ON "communications"."sessions"("market_id", "recipient_hash");
CREATE UNIQUE INDEX "messages_market_id_provider_message_id_key" ON "communications"."messages"("market_id", "provider_message_id");
CREATE INDEX "messages_market_id_delivery_id_created_at_idx" ON "communications"."messages"("market_id", "delivery_id", "created_at");
CREATE INDEX "messages_market_id_created_at_idx" ON "communications"."messages"("market_id", "created_at");
CREATE INDEX "calls_market_id_code_hash_idx" ON "communications"."calls"("market_id", "code_hash");
CREATE INDEX "calls_market_id_delivery_id_requested_at_idx" ON "communications"."calls"("market_id", "delivery_id", "requested_at");
CREATE INDEX "calls_market_id_requested_at_idx" ON "communications"."calls"("market_id", "requested_at");
CREATE UNIQUE INDEX "reports_market_id_message_id_reported_by_key" ON "communications"."reports"("market_id", "message_id", "reported_by");
CREATE INDEX "reports_market_id_status_id_idx" ON "communications"."reports"("market_id", "status", "id");
CREATE INDEX "relays_market_id_status_id_idx" ON "communications"."relays"("market_id", "status", "id");
CREATE INDEX "relays_market_id_delivery_id_idx" ON "communications"."relays"("market_id", "delivery_id");

-- Not expressible in the Prisma schema: two running deliveries of one recipient never share a
-- pool number (an inbound SMS or callback must name one delivery), and a delivery has one open
-- relay request per reason.
CREATE UNIQUE INDEX "sessions_running_number_key"
  ON "communications"."sessions"("market_id", "tenant_id", "recipient_hash", "pool_number")
  WHERE "closes_at" IS NULL AND "pool_number" IS NOT NULL;
CREATE UNIQUE INDEX "relays_open_reason_key"
  ON "communications"."relays"("market_id", "tenant_id", "delivery_id", "reason")
  WHERE "status" = 'open';

ALTER TABLE "communications"."sessions"
  ADD CONSTRAINT "sessions_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "sessions_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "sessions_pool_number_check" CHECK ("pool_number" IS NULL OR "pool_number" ~ '^\+[1-9][0-9]{6,14}$'),
  ADD CONSTRAINT "sessions_recipient_hash_check" CHECK ("recipient_hash" ~ '^[0-9a-f]{64}$');

ALTER TABLE "communications"."messages"
  ADD CONSTRAINT "messages_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "messages_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "messages_channel_check" CHECK ("channel" IN ('recipient', 'dispatch')),
  ADD CONSTRAINT "messages_author_check" CHECK ("author" IN ('courier', 'recipient', 'dispatcher', 'system')),
  ADD CONSTRAINT "messages_via_check" CHECK ("via" IN ('app', 'web', 'sms', 'panel')),
  ADD CONSTRAINT "messages_body_check" CHECK (char_length("body") BETWEEN 1 AND 4000);

ALTER TABLE "communications"."calls"
  ADD CONSTRAINT "calls_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "calls_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "calls_direction_check" CHECK ("direction" IN ('courier-to-recipient', 'recipient-callback')),
  ADD CONSTRAINT "calls_status_check" CHECK ("status" IN ('requested', 'connected', 'completed', 'missed', 'failed', 'forwarded', 'expired')),
  ADD CONSTRAINT "calls_duration_check" CHECK ("duration_seconds" IS NULL OR "duration_seconds" >= 0);

ALTER TABLE "communications"."reports"
  ADD CONSTRAINT "reports_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "reports_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "reports_reported_by_check" CHECK ("reported_by" IN ('courier', 'recipient')),
  ADD CONSTRAINT "reports_status_check" CHECK ("status" IN ('open', 'resolved'));

ALTER TABLE "communications"."relays"
  ADD CONSTRAINT "relays_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "relays_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "relays_reason_check" CHECK ("reason" IN ('provider-unavailable', 'masking-off', 'callback-forwarded')),
  ADD CONSTRAINT "relays_status_check" CHECK ("status" IN ('open', 'closed'));

ALTER TABLE "communications"."inbox"
  ADD CONSTRAINT "inbox_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "inbox_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "inbox_handler_check" CHECK ("handler" ~ '^communications\.[a-z0-9-]+$');

-- Grants (database-designer): messages and calls are written once (a call moves to its outcome),
-- reports and relays are decided once; rows are deleted by the retention purge only.
GRANT USAGE ON SCHEMA "communications" TO "drive_app";
GRANT SELECT, INSERT, DELETE ON TABLE "communications"."sessions" TO "drive_app";
GRANT UPDATE ("pool_number", "recipient_hash", "courier_account_id", "closes_at", "updated_at") ON TABLE "communications"."sessions" TO "drive_app";
GRANT SELECT, INSERT, DELETE ON TABLE "communications"."messages" TO "drive_app";
GRANT SELECT, INSERT, DELETE ON TABLE "communications"."calls" TO "drive_app";
GRANT UPDATE ("status", "ended_at", "duration_seconds", "code_used_at") ON TABLE "communications"."calls" TO "drive_app";
GRANT SELECT, INSERT, DELETE ON TABLE "communications"."reports" TO "drive_app";
GRANT UPDATE ("status", "resolved_at", "note") ON TABLE "communications"."reports" TO "drive_app";
GRANT SELECT, INSERT, DELETE ON TABLE "communications"."relays" TO "drive_app";
GRANT UPDATE ("status", "closed_at", "note") ON TABLE "communications"."relays" TO "drive_app";
GRANT SELECT, INSERT, DELETE ON TABLE "communications"."inbox" TO "drive_app";

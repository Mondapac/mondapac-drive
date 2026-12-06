-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- The agent hub's conversation (handoff 56, PR 2): threads between an agent and the admins,
-- their messages, and the issue flags raised on them.

-- CreateTable
CREATE TABLE "agents"."threads" (
    "id" UUID NOT NULL,
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "agent_id" UUID NOT NULL,
    "shop_id" VARCHAR(64),
    "subject" VARCHAR(200) NOT NULL,
    "started_by" VARCHAR(8) NOT NULL,
    "started_by_account_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL,
    "last_message_at" TIMESTAMPTZ(6) NOT NULL,
    "unread_by_admin" INTEGER NOT NULL,
    "unread_by_agent" INTEGER NOT NULL,
    "admin_read_at" TIMESTAMPTZ(6),
    "agent_read_at" TIMESTAMPTZ(6),
    "open_flags" INTEGER NOT NULL,

    CONSTRAINT "threads_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "agents"."messages" (
    "id" UUID NOT NULL,
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "thread_id" UUID NOT NULL,
    "author" VARCHAR(8) NOT NULL,
    "author_account_id" UUID NOT NULL,
    "body" VARCHAR(4000) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "messages_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "agents"."flags" (
    "id" UUID NOT NULL,
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "thread_id" UUID NOT NULL,
    "agent_id" UUID NOT NULL,
    "title" VARCHAR(200) NOT NULL,
    "status" VARCHAR(16) NOT NULL,
    "raised_by" VARCHAR(8) NOT NULL,
    "raised_by_account_id" UUID NOT NULL,
    "raised_at" TIMESTAMPTZ(6) NOT NULL,
    "assignee_account_id" UUID,
    "resolved_at" TIMESTAMPTZ(6),
    "resolution_note" VARCHAR(1000),
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "version" INTEGER NOT NULL,

    CONSTRAINT "flags_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "threads_market_id_last_message_at_id_idx" ON "agents"."threads"("market_id", "last_message_at", "id");

-- CreateIndex
CREATE INDEX "threads_market_id_agent_id_last_message_at_id_idx" ON "agents"."threads"("market_id", "agent_id", "last_message_at", "id");

-- CreateIndex
CREATE INDEX "messages_market_id_thread_id_id_idx" ON "agents"."messages"("market_id", "thread_id", "id");

-- CreateIndex
CREATE INDEX "flags_market_id_thread_id_idx" ON "agents"."flags"("market_id", "thread_id");

-- CreateIndex
CREATE INDEX "flags_market_id_status_id_idx" ON "agents"."flags"("market_id", "status", "id");


-- Hand-written CHECKs (Prisma cannot express them).
ALTER TABLE "agents"."threads"
  ADD CONSTRAINT "threads_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "threads_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "threads_shop_id_check" CHECK ("shop_id" IS NULL OR "shop_id" ~ '^[A-Za-z0-9._:-]{1,64}$'),
  ADD CONSTRAINT "threads_subject_check" CHECK (char_length(btrim("subject")) >= 1),
  ADD CONSTRAINT "threads_started_by_check" CHECK ("started_by" IN ('agent', 'admin')),
  ADD CONSTRAINT "threads_counters_check" CHECK ("unread_by_admin" >= 0 AND "unread_by_agent" >= 0 AND "open_flags" >= 0);

ALTER TABLE "agents"."messages"
  ADD CONSTRAINT "messages_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "messages_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "messages_author_check" CHECK ("author" IN ('agent', 'admin')),
  ADD CONSTRAINT "messages_body_check" CHECK (char_length(btrim("body")) >= 1);

ALTER TABLE "agents"."flags"
  ADD CONSTRAINT "flags_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "flags_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "flags_title_check" CHECK (char_length(btrim("title")) >= 1),
  ADD CONSTRAINT "flags_status_check" CHECK ("status" IN ('open', 'acknowledged', 'resolved')),
  ADD CONSTRAINT "flags_raised_by_check" CHECK ("raised_by" IN ('agent', 'admin')),
  ADD CONSTRAINT "flags_resolved_check" CHECK (("status" = 'resolved') = ("resolved_at" IS NOT NULL)),
  ADD CONSTRAINT "flags_version_check" CHECK ("version" >= 1);

-- The application role: messages are append-only; threads change only their counters and
-- read markers; flags only their state.
GRANT SELECT, INSERT ON TABLE "agents"."threads" TO "drive_app";
GRANT UPDATE ("last_message_at", "unread_by_admin", "unread_by_agent", "admin_read_at", "agent_read_at", "open_flags") ON TABLE "agents"."threads" TO "drive_app";
GRANT SELECT, INSERT ON TABLE "agents"."messages" TO "drive_app";
GRANT SELECT, INSERT ON TABLE "agents"."flags" TO "drive_app";
GRANT UPDATE ("status", "assignee_account_id", "resolved_at", "resolution_note", "updated_at", "version") ON TABLE "agents"."flags" TO "drive_app";

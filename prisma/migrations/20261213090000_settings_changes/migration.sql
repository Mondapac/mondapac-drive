-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- Market settings changed at run time (handoff 69): one row per change of a settings page, with
-- who proposed it, who approved, rejected or withdrew it, and from when it applies. The JSON
-- files stay the defaults; approved rows apply over them.

-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "settings";

-- CreateTable
CREATE TABLE "settings"."changes" (
    "id" UUID NOT NULL,
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "section" VARCHAR(32) NOT NULL,
    "values" JSONB,
    "effective_from" TIMESTAMPTZ(6) NOT NULL,
    "status" VARCHAR(16) NOT NULL,
    "note" VARCHAR(200),
    "proposed_by" UUID NOT NULL,
    "proposed_at" TIMESTAMPTZ(6) NOT NULL,
    "decided_by" UUID,
    "decided_at" TIMESTAMPTZ(6),
    "decision_note" VARCHAR(200),
    "version" INTEGER NOT NULL,

    CONSTRAINT "changes_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "changes_market_id_section_status_idx" ON "settings"."changes"("market_id", "section", "status");

-- Hand-written CHECKs (Prisma cannot express them). Sections and statuses are the domain's
-- closed lists; a decided change names who decided and when; values are an object or null.
ALTER TABLE "settings"."changes"
  ADD CONSTRAINT "changes_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "changes_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "changes_section_check" CHECK ("section" IN ('rate-card', 'dispatch-rules', 'service-level', 'scheduling', 'operating-hours', 'recipient-texts', 'service-areas')),
  ADD CONSTRAINT "changes_status_check" CHECK ("status" IN ('pending', 'approved', 'rejected', 'withdrawn')),
  ADD CONSTRAINT "changes_decided_check" CHECK (("status" = 'pending') = ("decided_at" IS NULL) AND ("decided_at" IS NULL) = ("decided_by" IS NULL)),
  ADD CONSTRAINT "changes_values_check" CHECK ("values" IS NULL OR jsonb_typeof("values") = 'object'),
  ADD CONSTRAINT "changes_values_size_check" CHECK ("values" IS NULL OR octet_length("values"::text) <= 16384),
  ADD CONSTRAINT "changes_version_check" CHECK ("version" >= 1),
  -- Two-person rule (Hassan L2): a change that waits for approval is approved or rejected by an
  -- admin other than its proposer; the proposer may only withdraw it.
  ADD CONSTRAINT "changes_second_admin_check" CHECK (NOT ("section" IN ('rate-card', 'recipient-texts') AND "status" IN ('approved', 'rejected') AND "decided_by" = "proposed_by"));

-- One change waiting for approval per section and Market (two-person rule). Invisible to Prisma.
CREATE UNIQUE INDEX "changes_market_id_section_pending_key" ON "settings"."changes" ("market_id", "section") WHERE "status" = 'pending';

-- Grants (database-designer): a change is inserted once and only its decision moves; nothing is
-- ever deleted by the application.
GRANT USAGE ON SCHEMA "settings" TO "drive_app";
GRANT SELECT, INSERT ON TABLE "settings"."changes" TO "drive_app";
GRANT UPDATE ("status", "effective_from", "decided_by", "decided_at", "decision_note", "version") ON TABLE "settings"."changes" TO "drive_app";

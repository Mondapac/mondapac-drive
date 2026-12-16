-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- Smart dispatch, phase 1 (handoff 80). A job may be marked "manual only" by a dispatcher, keep
-- the smart dispatcher's choice (assisted: waiting for a confirm; shadow: shown only) and the
-- employee who declined a direct assignment until the next assignment. An offer and an
-- assignment keep the ETA dispatch expected and a pay boost. A dispatcher may pause automatic
-- dispatch for the Market or one area; a courier may be kept out of automatic dispatch.

-- AlterTable
ALTER TABLE "dispatch"."jobs" ADD COLUMN     "manual_only" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "suggestion_kind" VARCHAR(8),
ADD COLUMN     "suggestion" JSONB,
ADD COLUMN     "released_courier_id" UUID,
ADD COLUMN     "assigned_eta_seconds" INTEGER,
ADD COLUMN     "boost_percent" INTEGER,
ADD COLUMN     "boost_cap_minor" INTEGER;

-- AlterTable
ALTER TABLE "dispatch"."offers" ADD COLUMN     "eta_seconds" INTEGER,
ADD COLUMN     "boost_percent" INTEGER,
ADD COLUMN     "boost_cap_minor" INTEGER;

-- CreateTable
CREATE TABLE "dispatch"."pauses" (
    "id" UUID NOT NULL,
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "service_area_code" VARCHAR(64),
    "reason" VARCHAR(200) NOT NULL,
    "paused_by" VARCHAR(64) NOT NULL,
    "paused_at" TIMESTAMPTZ(6) NOT NULL,
    "resume_at" TIMESTAMPTZ(6),
    "ended_by" VARCHAR(64),
    "ended_at" TIMESTAMPTZ(6),

    CONSTRAINT "pauses_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "dispatch"."courier_holds" (
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "courier_id" UUID NOT NULL,
    "set_by" VARCHAR(64) NOT NULL,
    "set_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "courier_holds_pkey" PRIMARY KEY ("market_id","courier_id")
);

-- CreateIndex
CREATE INDEX "pauses_market_id_ended_at_idx" ON "dispatch"."pauses"("market_id", "ended_at");

-- CreateIndex
CREATE INDEX "jobs_market_id_status_service_area_code_idx" ON "dispatch"."jobs"("market_id", "status", "service_area_code");

-- Hand-written: value checks that mirror the domain.
ALTER TABLE "dispatch"."jobs"
  DROP CONSTRAINT "jobs_assignment_check",
  ADD CONSTRAINT "jobs_assignment_check" CHECK (
    ("status" IN ('ASSIGNED', 'COLLECTED') AND "assigned_courier_id" IS NOT NULL
      AND "assigned_vehicle" IS NOT NULL AND "assignment_method" IN ('offer', 'manual', 'direct')
      AND "assigned_at" IS NOT NULL)
    OR ("status" <> 'ASSIGNED' AND "assigned_courier_id" IS NULL AND "assigned_vehicle" IS NULL
      AND "assignment_method" IS NULL AND "assigned_at" IS NULL)
  ),
  ADD CONSTRAINT "jobs_suggestion_check" CHECK (
    ("suggestion_kind" IS NULL) = ("suggestion" IS NULL)
    AND ("suggestion_kind" IS NULL OR "suggestion_kind" IN ('assisted', 'shadow'))
    AND ("suggestion" IS NULL OR ("status" = 'OFFERING' AND jsonb_typeof("suggestion") = 'object'
      AND pg_column_size("suggestion") <= 2048))
  ),
  ADD CONSTRAINT "jobs_assisted_parked_check" CHECK (
    "suggestion_kind" IS DISTINCT FROM 'assisted' OR "next_action_at" IS NULL
  ),
  ADD CONSTRAINT "jobs_assignment_extras_check" CHECK (
    ("assigned_eta_seconds" IS NULL OR ("assigned_courier_id" IS NOT NULL AND "assigned_eta_seconds" >= 0))
    AND (("boost_percent" IS NULL) = ("boost_cap_minor" IS NULL))
    AND ("boost_percent" IS NULL OR ("assigned_courier_id" IS NOT NULL
      AND "boost_percent" BETWEEN 1 AND 100 AND "boost_cap_minor" >= 0))
  );

ALTER TABLE "dispatch"."offers"
  ADD CONSTRAINT "offers_eta_seconds_check" CHECK ("eta_seconds" IS NULL OR "eta_seconds" >= 0),
  ADD CONSTRAINT "offers_boost_check" CHECK (
    (("boost_percent" IS NULL) = ("boost_cap_minor" IS NULL))
    AND ("boost_percent" IS NULL OR ("boost_percent" BETWEEN 1 AND 100 AND "boost_cap_minor" >= 0))
  );

ALTER TABLE "dispatch"."pauses"
  ADD CONSTRAINT "pauses_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "pauses_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "pauses_reason_check" CHECK (length(btrim("reason")) BETWEEN 1 AND 200),
  ADD CONSTRAINT "pauses_resume_check" CHECK ("resume_at" IS NULL OR "resume_at" > "paused_at"),
  ADD CONSTRAINT "pauses_ended_check" CHECK (
    ("ended_at" IS NULL) = ("ended_by" IS NULL) AND ("ended_at" IS NULL OR "ended_at" >= "paused_at")
  );

ALTER TABLE "dispatch"."courier_holds"
  ADD CONSTRAINT "courier_holds_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "courier_holds_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$');

-- Grants (database-designer): the job's new columns change with it; a pause is written once and
-- only ended (never edited or deleted: the audit trail of who stopped automation); a courier hold
-- is added and removed.
GRANT UPDATE ("manual_only", "suggestion_kind", "suggestion", "released_courier_id", "assigned_eta_seconds", "boost_percent", "boost_cap_minor") ON TABLE "dispatch"."jobs" TO "drive_app";
GRANT SELECT, INSERT ON TABLE "dispatch"."pauses" TO "drive_app";
GRANT UPDATE ("ended_by", "ended_at") ON TABLE "dispatch"."pauses" TO "drive_app";
GRANT SELECT, INSERT, DELETE ON TABLE "dispatch"."courier_holds" TO "drive_app";

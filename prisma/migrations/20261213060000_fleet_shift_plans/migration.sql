-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- Shift plans of employed couriers (handoff 66): one planned shift per courier per local day, and
-- one row per week with its publication (what couriers were shown, as a snapshot of ids, times and
-- areas). Fleet's own tables; a courier and a vehicle are referenced inside the module.

-- CreateTable
CREATE TABLE "fleet"."planned_shifts" (
    "id" UUID NOT NULL,
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "courier_id" UUID NOT NULL,
    "date" DATE NOT NULL,
    "start_minute" INTEGER NOT NULL,
    "minutes" INTEGER NOT NULL,
    "service_area_code" VARCHAR(64) NOT NULL,
    "vehicle_id" UUID,
    "version" INTEGER NOT NULL,

    CONSTRAINT "planned_shifts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "fleet"."shift_plan_weeks" (
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "week" DATE NOT NULL,
    "published_at" TIMESTAMPTZ(6),
    "changed_at" TIMESTAMPTZ(6) NOT NULL,
    "dirty" BOOLEAN NOT NULL,
    "snapshot" JSONB,

    CONSTRAINT "shift_plan_weeks_pkey" PRIMARY KEY ("market_id","week")
);

-- CreateIndex
CREATE INDEX "planned_shifts_market_id_date_idx" ON "fleet"."planned_shifts"("market_id", "date");

-- CreateIndex
CREATE UNIQUE INDEX "planned_shifts_market_id_courier_id_date_key" ON "fleet"."planned_shifts"("market_id", "courier_id", "date");

-- AddForeignKey
ALTER TABLE "fleet"."planned_shifts" ADD CONSTRAINT "planned_shifts_market_id_courier_id_fkey" FOREIGN KEY ("market_id", "courier_id") REFERENCES "fleet"."couriers"("market_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "fleet"."planned_shifts" ADD CONSTRAINT "planned_shifts_market_id_courier_id_vehicle_id_fkey" FOREIGN KEY ("market_id", "courier_id", "vehicle_id") REFERENCES "fleet"."vehicles"("market_id", "courier_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- The rules of a shift also hold in the database: 15-minute steps, 1 to 12 hours, inside one day.
ALTER TABLE "fleet"."planned_shifts"
  ADD CONSTRAINT "planned_shifts_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "planned_shifts_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "planned_shifts_time_check" CHECK (
    "start_minute" >= 0 AND "start_minute" % 15 = 0
    AND "minutes" BETWEEN 60 AND 720 AND "minutes" % 15 = 0
    AND "start_minute" + "minutes" <= 1440
  ),
  ADD CONSTRAINT "planned_shifts_version_check" CHECK ("version" >= 1);

-- A week is keyed by its Monday; published exactly when it has a snapshot.
ALTER TABLE "fleet"."shift_plan_weeks"
  ADD CONSTRAINT "shift_plan_weeks_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "shift_plan_weeks_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "shift_plan_weeks_monday_check" CHECK (EXTRACT(ISODOW FROM "week") = 1),
  ADD CONSTRAINT "shift_plan_weeks_published_check" CHECK (("published_at" IS NULL) = ("snapshot" IS NULL));

-- Grants (database-designer): a shift is replaced in place and deleted when removed; a week row
-- changes its publication and change marks.
GRANT SELECT, INSERT, DELETE ON TABLE "fleet"."planned_shifts" TO "drive_app";
GRANT UPDATE ("start_minute", "minutes", "service_area_code", "vehicle_id", "version") ON TABLE "fleet"."planned_shifts" TO "drive_app";
GRANT SELECT, INSERT ON TABLE "fleet"."shift_plan_weeks" TO "drive_app";
GRANT UPDATE ("published_at", "changed_at", "dirty", "snapshot") ON TABLE "fleet"."shift_plan_weeks" TO "drive_app";

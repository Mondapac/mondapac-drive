-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- The scheduled-delivery planner and multi-drop routes (handoff 65). A scheduled job keeps the
-- customer's window and the drop-off point while it waits (the planner's facts) and the planned
-- route that holds it back from offering. A route holds one window's deliveries of one service
-- area for one courier and vehicle; its stops keep what planning needs and their visit order.
-- AlterTable
ALTER TABLE "dispatch"."jobs" ADD COLUMN     "plan_dropoff_lat" DOUBLE PRECISION,
ADD COLUMN     "plan_dropoff_lng" DOUBLE PRECISION,
ADD COLUMN     "route_id" UUID,
ADD COLUMN     "window_end" TIMESTAMPTZ(6),
ADD COLUMN     "window_start" TIMESTAMPTZ(6);

-- CreateTable
CREATE TABLE "dispatch"."routes" (
    "id" UUID NOT NULL,
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "service_area_code" VARCHAR(64) NOT NULL,
    "date" DATE NOT NULL,
    "window_index" INTEGER NOT NULL,
    "window_start" TIMESTAMPTZ(6) NOT NULL,
    "window_end" TIMESTAMPTZ(6) NOT NULL,
    "cut_off_at" TIMESTAMPTZ(6) NOT NULL,
    "vehicle" VARCHAR(16) NOT NULL,
    "courier_id" UUID,
    "status" VARCHAR(16) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL,
    "released_at" TIMESTAMPTZ(6),
    "started_at" TIMESTAMPTZ(6),
    "done_at" TIMESTAMPTZ(6),
    "version" INTEGER NOT NULL,

    CONSTRAINT "routes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "dispatch"."route_stops" (
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "route_id" UUID NOT NULL,
    "delivery_id" UUID NOT NULL,
    "pickup_lat" DOUBLE PRECISION NOT NULL,
    "pickup_lng" DOUBLE PRECISION NOT NULL,
    "dropoff_lat" DOUBLE PRECISION,
    "dropoff_lng" DOUBLE PRECISION,
    "minimum_vehicle" VARCHAR(16) NOT NULL,
    "weight_grams" INTEGER NOT NULL,
    "volume_litres" INTEGER NOT NULL,
    "temperature" VARCHAR(8) NOT NULL,
    "window_start" TIMESTAMPTZ(6) NOT NULL,
    "window_end" TIMESTAMPTZ(6) NOT NULL,
    "state" VARCHAR(16) NOT NULL,
    "delivery_version" INTEGER NOT NULL,
    "pickup_seq" INTEGER NOT NULL,
    "dropoff_seq" INTEGER NOT NULL,

    CONSTRAINT "route_stops_pkey" PRIMARY KEY ("market_id","route_id","delivery_id")
);

-- CreateIndex
CREATE INDEX "routes_market_id_date_idx" ON "dispatch"."routes"("market_id", "date");

-- CreateIndex
CREATE INDEX "routes_market_id_courier_id_status_idx" ON "dispatch"."routes"("market_id", "courier_id", "status");

-- CreateIndex
CREATE INDEX "routes_market_id_status_cut_off_at_idx" ON "dispatch"."routes"("market_id", "status", "cut_off_at");

-- CreateIndex
CREATE UNIQUE INDEX "routes_market_id_id_key" ON "dispatch"."routes"("market_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "route_stops_market_id_delivery_id_key" ON "dispatch"."route_stops"("market_id", "delivery_id");

-- CreateIndex
CREATE INDEX "jobs_market_id_status_window_start_idx" ON "dispatch"."jobs"("market_id", "status", "window_start");

-- AddForeignKey
ALTER TABLE "dispatch"."route_stops" ADD CONSTRAINT "route_stops_market_id_route_id_fkey" FOREIGN KEY ("market_id", "route_id") REFERENCES "dispatch"."routes"("market_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;


-- Hand-written: value checks that mirror the domain.
ALTER TABLE "dispatch"."jobs"
  ADD CONSTRAINT "jobs_plan_check" CHECK (
    ("window_start" IS NULL AND "window_end" IS NULL AND "plan_dropoff_lat" IS NULL
      AND "plan_dropoff_lng" IS NULL)
    OR ("status" = 'WAITING' AND "window_start" < "window_end"
      AND "plan_dropoff_lat" BETWEEN -90 AND 90 AND "plan_dropoff_lng" BETWEEN -180 AND 180)
  ),
  ADD CONSTRAINT "jobs_route_check" CHECK (
    "route_id" IS NULL OR ("status" = 'WAITING' AND "window_start" IS NOT NULL AND "next_action_at" IS NULL)
  );

ALTER TABLE "dispatch"."routes"
  ADD CONSTRAINT "routes_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "routes_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "routes_status_check" CHECK ("status" IN ('PLANNED', 'RELEASED', 'IN_PROGRESS', 'DONE')),
  ADD CONSTRAINT "routes_vehicle_check" CHECK ("vehicle" IN ('bicycle', 'motorbike', 'car', 'van')),
  ADD CONSTRAINT "routes_window_check" CHECK ("window_start" < "window_end" AND "cut_off_at" <= "window_start" AND "window_index" >= 0),
  ADD CONSTRAINT "routes_released_check" CHECK (
    ("status" = 'PLANNED' AND "released_at" IS NULL)
    OR ("status" <> 'PLANNED' AND "released_at" IS NOT NULL AND "courier_id" IS NOT NULL)
  ),
  ADD CONSTRAINT "routes_done_check" CHECK (("status" = 'DONE') = ("done_at" IS NOT NULL)),
  ADD CONSTRAINT "routes_version_check" CHECK ("version" >= 1);

ALTER TABLE "dispatch"."route_stops"
  ADD CONSTRAINT "route_stops_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "route_stops_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "route_stops_state_check" CHECK ("state" IN ('OPEN', 'COLLECTED', 'FINISHED')),
  ADD CONSTRAINT "route_stops_minimum_vehicle_check" CHECK ("minimum_vehicle" IN ('bicycle', 'motorbike', 'car', 'van')),
  ADD CONSTRAINT "route_stops_temperature_check" CHECK ("temperature" IN ('ambient', 'chilled', 'frozen')),
  ADD CONSTRAINT "route_stops_parcel_check" CHECK ("weight_grams" > 0 AND "volume_litres" > 0),
  ADD CONSTRAINT "route_stops_points_check" CHECK (
    "pickup_lat" BETWEEN -90 AND 90 AND "pickup_lng" BETWEEN -180 AND 180
    AND (("dropoff_lat" IS NULL AND "dropoff_lng" IS NULL)
      OR ("dropoff_lat" BETWEEN -90 AND 90 AND "dropoff_lng" BETWEEN -180 AND 180))
  ),
  ADD CONSTRAINT "route_stops_window_check" CHECK ("window_start" < "window_end"),
  ADD CONSTRAINT "route_stops_seq_check" CHECK ("pickup_seq" >= 1 AND "dropoff_seq" > "pickup_seq"),
  ADD CONSTRAINT "route_stops_delivery_version_check" CHECK ("delivery_version" >= 0);

-- Grants (database-designer): a job's planner facts and route change with it; a route changes
-- its plan, courier and progress and is deleted only while planned (the application's rule); a
-- stop changes its state, place and, once its route is done, forgets its drop-off.
GRANT UPDATE ("window_start", "window_end", "plan_dropoff_lat", "plan_dropoff_lng", "route_id") ON TABLE "dispatch"."jobs" TO "drive_app";
GRANT SELECT, INSERT, DELETE ON TABLE "dispatch"."routes" TO "drive_app";
GRANT UPDATE ("vehicle", "courier_id", "status", "released_at", "started_at", "done_at", "version") ON TABLE "dispatch"."routes" TO "drive_app";
GRANT SELECT, INSERT, DELETE ON TABLE "dispatch"."route_stops" TO "drive_app";
GRANT UPDATE ("dropoff_lat", "dropoff_lng", "state", "delivery_version", "pickup_seq", "dropoff_seq") ON TABLE "dispatch"."route_stops" TO "drive_app";

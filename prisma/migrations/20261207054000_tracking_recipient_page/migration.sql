-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- The recipient's tracking page (package 54) names the order and the courier: tracking keeps
-- the merchant's order reference, set once when tracking starts, and the assigned courier's
-- first name while the delivery runs. The name is personal data: the domain drops it when the
-- delivery ends or the courier changes, and the row goes with the tracking purge.

-- AlterTable
ALTER TABLE "tracking"."tracked_deliveries" ADD COLUMN "reference" VARCHAR(128),
ADD COLUMN "courier_first_name" VARCHAR(24);

-- An ended delivery holds no courier name; a name needs a courier.
ALTER TABLE "tracking"."tracked_deliveries"
  ADD CONSTRAINT "tracked_deliveries_courier_first_name_check"
  CHECK ("courier_first_name" IS NULL OR ("courier_id" IS NOT NULL AND "ended_at" IS NULL));

-- Grants (database-designer): the reference is written on insert only (the table's INSERT
-- grant); the name changes with the courier.
GRANT UPDATE ("courier_first_name") ON TABLE "tracking"."tracked_deliveries" TO "drive_app";

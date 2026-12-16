-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- Only the latest assignment's pay boost is paid (package 81, Hassan L2 of package 80). Every
-- assignment of a delivery is now remembered, with or without a boost (percent and cap both
-- null), with the instant and the dispatch job version of its event. The delivered earning adds
-- the boost of the latest assignment only, and only when it is the delivering courier's: a
-- courier assigned twice, or reassigned away and back, never gets an earlier assignment's boost.
-- Still append-only.
ALTER TABLE "payouts"."assignment_boosts"
  ADD COLUMN "assigned_at" TIMESTAMPTZ(6),
  ADD COLUMN "assignment_version" INTEGER NOT NULL DEFAULT 0;

-- Rows recorded before: their event's instant is not kept; the recording instant follows it.
UPDATE "payouts"."assignment_boosts" SET "assigned_at" = "recorded_at";

ALTER TABLE "payouts"."assignment_boosts"
  ALTER COLUMN "assigned_at" SET NOT NULL,
  ALTER COLUMN "assignment_version" DROP DEFAULT,
  ALTER COLUMN "percent" DROP NOT NULL,
  ALTER COLUMN "cap_minor" DROP NOT NULL,
  DROP CONSTRAINT "assignment_boosts_pkey",
  ADD CONSTRAINT "assignment_boosts_pkey" PRIMARY KEY ("market_id","delivery_id","assigned_at","courier_id"),
  ADD CONSTRAINT "assignment_boosts_boost_check" CHECK (("percent" IS NULL) = ("cap_minor" IS NULL)),
  ADD CONSTRAINT "assignment_boosts_version_check" CHECK ("assignment_version" >= 0);

-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- Manual route edits locked from automatic re-planning (package 81). A locked planned route is
-- left as it is by auto-plan: a dispatcher locked it, or changed it by hand while the Market's
-- `dispatch.planner.lockManualEdits` is on. Existing routes start unlocked.

-- AlterTable
ALTER TABLE "dispatch"."routes" ADD COLUMN     "locked" BOOLEAN NOT NULL DEFAULT false;

GRANT UPDATE ("locked") ON TABLE "dispatch"."routes" TO "drive_app";

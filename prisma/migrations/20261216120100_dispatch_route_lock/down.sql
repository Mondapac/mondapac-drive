-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- Reverses 20261216120100_dispatch_route_lock. The lock is a planning flag of routes not yet
-- released (who locked a route stays in the audit log): it goes with its column, and a later
-- auto-plan may plan those routes again.
REVOKE UPDATE ("locked") ON TABLE "dispatch"."routes" FROM "drive_app";
ALTER TABLE "dispatch"."routes" DROP COLUMN "locked";

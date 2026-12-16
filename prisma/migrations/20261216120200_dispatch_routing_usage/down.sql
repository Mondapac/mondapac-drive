-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- Reverses 20261216120200_dispatch_routing_usage. The counts are a guard against a bill, not a
-- record: they go with the table (the API then counts nothing and calls Google no more).
REVOKE ALL ON TABLE "dispatch"."routing_usage" FROM "drive_app";
DROP TABLE "dispatch"."routing_usage";

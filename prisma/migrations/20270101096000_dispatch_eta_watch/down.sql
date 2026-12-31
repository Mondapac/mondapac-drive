-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- Reverses 20270101096000_dispatch_eta_watch. The watch is a working record (states and whom it
-- told), rebuilt by the next checks: it goes with the table.
REVOKE ALL ON TABLE "dispatch"."eta_watches" FROM "drive_app";
DROP TABLE "dispatch"."eta_watches";

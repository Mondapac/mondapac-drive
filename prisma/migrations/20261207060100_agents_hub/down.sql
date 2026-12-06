-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- Reverses 20261207060100_agents_hub: the grants, then the tables with their CHECKs and
-- indexes, then the schema.
REVOKE ALL ON TABLE "agents"."outbox" FROM "drive_app";
REVOKE ALL ON TABLE "agents"."statements" FROM "drive_app";
REVOKE ALL ON TABLE "agents"."commission_lines" FROM "drive_app";
REVOKE ALL ON TABLE "agents"."sales" FROM "drive_app";
REVOKE ALL ON TABLE "agents"."referrals" FROM "drive_app";
REVOKE ALL ON TABLE "agents"."verification_codes" FROM "drive_app";
REVOKE ALL ON TABLE "agents"."agent_rates" FROM "drive_app";
REVOKE ALL ON TABLE "agents"."agents" FROM "drive_app";
REVOKE USAGE ON SCHEMA "agents" FROM "drive_app";
DROP TABLE "agents"."outbox";
DROP TABLE "agents"."statements";
DROP TABLE "agents"."commission_lines";
DROP TABLE "agents"."sales";
DROP TABLE "agents"."referrals";
DROP TABLE "agents"."verification_codes";
DROP TABLE "agents"."agent_rates";
DROP TABLE "agents"."agents";
DROP SCHEMA "agents";

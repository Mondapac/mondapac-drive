-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- Reverses 20261207060200_agents_conversation.
REVOKE ALL ON TABLE "agents"."flags" FROM "drive_app";
REVOKE ALL ON TABLE "agents"."messages" FROM "drive_app";
REVOKE ALL ON TABLE "agents"."threads" FROM "drive_app";
DROP TABLE "agents"."flags";
DROP TABLE "agents"."messages";
DROP TABLE "agents"."threads";

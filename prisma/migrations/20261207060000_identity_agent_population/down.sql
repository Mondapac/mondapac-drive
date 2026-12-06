-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- Removes the agent population. Agent accounts, their sessions, sign-in records and the agent
-- system role (with its assignments) are deleted first, so the narrower CHECKs hold.
DELETE FROM "identity"."sessions" WHERE "population" = 'agent';
DELETE FROM "identity"."sign_in_records" WHERE "population" = 'agent';
DELETE FROM "identity"."role_assignments" WHERE "role_id" IN (SELECT "id" FROM "identity"."roles" WHERE "scope" = 'agent');
DELETE FROM "identity"."accounts" WHERE "population" = 'agent';
DELETE FROM "identity"."roles" WHERE "scope" = 'agent';

ALTER TABLE "identity"."roles"
  DROP CONSTRAINT "roles_scope_check",
  ADD CONSTRAINT "roles_scope_check" CHECK ("scope" IN ('platform', 'merchant', 'courier'));

ALTER TABLE "identity"."sign_in_records"
  DROP CONSTRAINT "sign_in_records_population_check",
  ADD CONSTRAINT "sign_in_records_population_check" CHECK ("population" IN ('admin', 'merchant', 'courier'));

ALTER TABLE "identity"."sessions"
  DROP CONSTRAINT "sessions_population_transport_check",
  ADD CONSTRAINT "sessions_population_transport_check" CHECK (
    ("population" = 'admin' AND "transport" = 'cookie')
    OR ("population" = 'courier' AND "transport" = 'bearer')
    OR ("population" = 'merchant' AND "transport" = 'api-key')),
  DROP CONSTRAINT "sessions_population_check",
  ADD CONSTRAINT "sessions_population_check" CHECK ("population" IN ('admin', 'merchant', 'courier'));

ALTER TABLE "identity"."accounts"
  DROP CONSTRAINT "accounts_population_check",
  ADD CONSTRAINT "accounts_population_check" CHECK ("population" IN ('admin', 'merchant', 'courier'));

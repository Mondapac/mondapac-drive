-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- The agent (marketer) population of the agent hub (handoff 56): an agent signs in to the agent
-- portal in the panel app with a cookie session, like an admin, and holds the agent scope's
-- system role.
ALTER TABLE "identity"."accounts"
  DROP CONSTRAINT "accounts_population_check",
  ADD CONSTRAINT "accounts_population_check" CHECK ("population" IN ('admin', 'merchant', 'courier', 'agent'));

ALTER TABLE "identity"."sessions"
  DROP CONSTRAINT "sessions_population_check",
  ADD CONSTRAINT "sessions_population_check" CHECK ("population" IN ('admin', 'merchant', 'courier', 'agent')),
  DROP CONSTRAINT "sessions_population_transport_check",
  ADD CONSTRAINT "sessions_population_transport_check" CHECK (
    ("population" = 'admin' AND "transport" = 'cookie')
    OR ("population" = 'courier' AND "transport" = 'bearer')
    OR ("population" = 'merchant' AND "transport" = 'api-key')
    OR ("population" = 'agent' AND "transport" = 'cookie'));

ALTER TABLE "identity"."sign_in_records"
  DROP CONSTRAINT "sign_in_records_population_check",
  ADD CONSTRAINT "sign_in_records_population_check" CHECK ("population" IN ('admin', 'merchant', 'courier', 'agent'));

ALTER TABLE "identity"."roles"
  DROP CONSTRAINT "roles_scope_check",
  ADD CONSTRAINT "roles_scope_check" CHECK ("scope" IN ('platform', 'merchant', 'courier', 'agent'));

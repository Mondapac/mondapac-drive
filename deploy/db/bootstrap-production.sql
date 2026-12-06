-- Cluster bootstrap for a deployed Drive database (docs/runbooks/deploy.md "Database").
--
-- The production twin of scripts/db/bootstrap-dev.sql (docs/design/data/platform.md 10.1, 10.7):
-- the same three roles, with passwords given by the operator as SCRAM-SHA-256 verifiers, and none
-- of the development conveniences (no CREATEDB, no pg_signal_backend, no PostGIS in template1, no
-- default password). The server never receives a plaintext password, so none can reach its logs,
-- pg_stat_statements or pgaudit (Hassan M1). deploy/scripts/generate-secrets.sh prints the
-- passwords for the URLs and their verifiers for this file.
-- Run it once per database, as the cluster's administrative role, connected to the `drive`
-- database (create it first: CREATE DATABASE drive;):
--
--   psql "host=... dbname=drive user=<admin> sslmode=verify-full" \
--     -v api_verifier='SCRAM-SHA-256$4096:...' -v migrator_verifier='SCRAM-SHA-256$4096:...' \
--     -f deploy/db/bootstrap-production.sql
--
-- local-db profile: docker compose --env-file stack.env exec -T postgres \
--     psql -U postgres -d drive -v api_verifier=... -v migrator_verifier=... \
--     -f /drive-db/bootstrap-production.sql
--
-- On a managed service (RDS, Cloud SQL, Azure) the administrative role is not a superuser: it
-- can still create these roles and PostGIS (an allow-listed extension there). It converges:
-- running it again sets both passwords to the verifiers given and changes nothing else.

\set ON_ERROR_STOP on

-- Refuse to run without two SCRAM verifiers, instead of creating logins with no password or
-- sending a plaintext one.
\if :{?api_verifier}
\else
  \set api_verifier ''
\endif
\if :{?migrator_verifier}
\else
  \set migrator_verifier ''
\endif
SELECT :'api_verifier' LIKE 'SCRAM-SHA-256$%:%$%:%'
   AND :'migrator_verifier' LIKE 'SCRAM-SHA-256$%:%$%:%'
   AND :'api_verifier' <> :'migrator_verifier' AS verifiers_ok \gset
\if :verifiers_ok
\else
  DO $refuse$ BEGIN
    RAISE EXCEPTION 'pass -v api_verifier=... -v migrator_verifier=... (SCRAM-SHA-256 verifiers from deploy/scripts/generate-secrets.sh)';
  END $refuse$;
\endif

BEGIN;

DO $roles$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_catalog.pg_roles WHERE rolname = 'drive_app') THEN
    CREATE ROLE drive_app NOLOGIN;
  END IF;
  IF NOT EXISTS (SELECT FROM pg_catalog.pg_roles WHERE rolname = 'drive_api') THEN
    CREATE ROLE drive_api LOGIN;
  END IF;
  IF NOT EXISTS (SELECT FROM pg_catalog.pg_roles WHERE rolname = 'drive_migrator') THEN
    CREATE ROLE drive_migrator LOGIN;
  END IF;
END
$roles$;

-- The group every migration grants to. Member of no role, owns nothing.
ALTER ROLE drive_app NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;

-- The application's login: member of the group only, with the same session bounds as in
-- development (pool wait 2 s < lock_timeout 3 s < UnitOfWork 5 s < statement_timeout 30 s).
ALTER ROLE drive_api LOGIN INHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
ALTER ROLE drive_api PASSWORD :'api_verifier';
GRANT drive_app TO drive_api;
ALTER ROLE drive_api SET statement_timeout = '30s';
ALTER ROLE drive_api SET lock_timeout = '3s';
ALTER ROLE drive_api SET idle_in_transaction_session_timeout = '60s';

-- The migration role owns the database and everything in it; nothing more.
ALTER ROLE drive_migrator LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
ALTER ROLE drive_migrator PASSWORD :'migrator_verifier';

DO $database$
BEGIN
  EXECUTE format('ALTER DATABASE %I OWNER TO drive_migrator', current_database());
  EXECUTE format('REVOKE ALL ON DATABASE %I FROM PUBLIC', current_database());
  EXECUTE format('GRANT CONNECT ON DATABASE %I TO drive_app', current_database());
  -- READ COMMITTED is the only default the api accepts (ADR-0025 decision 2).
  EXECUTE format('ALTER DATABASE %I SET default_transaction_isolation = %L',
                 current_database(), 'read committed');
END
$database$;

-- PUBLIC may not create in the public schema (already so on PostgreSQL 15+; an older managed
-- cluster still grants it).
REVOKE CREATE ON SCHEMA public FROM PUBLIC;

-- Memberships are only added above, so a role that existed before this script ran could carry
-- others (Hassan L3): the group belongs to nothing, the login to the group only, the migration
-- role to nothing. A managed service's admin being a member OF these roles is not checked.
DO $memberships$
DECLARE
  stray text;
BEGIN
  SELECT string_agg(format('%s in %s', member.rolname, grp.rolname), ', ') INTO stray
    FROM pg_catalog.pg_auth_members m
    JOIN pg_catalog.pg_roles member ON member.oid = m.member
    JOIN pg_catalog.pg_roles grp ON grp.oid = m.roleid
   WHERE member.rolname IN ('drive_app', 'drive_migrator')
      OR (member.rolname = 'drive_api' AND grp.rolname <> 'drive_app')
      -- Nobody else may hold the application's privileges or own the database through them; the
      -- administrative role running this file is exempt (managed services grant it on CREATE ROLE).
      OR (grp.rolname IN ('drive_app', 'drive_migrator')
          AND member.rolname NOT IN ('drive_api', current_user));
  IF stray IS NOT NULL THEN
    RAISE EXCEPTION 'unexpected role memberships: %', stray
      USING HINT = 'REVOKE them as the administrative role, then run this file again.';
  END IF;
END
$memberships$;

-- PostGIS is installed by the administrative role, never by a migration (the migration that
-- uses it says CREATE EXTENSION IF NOT EXISTS, a no-op here).
CREATE EXTENSION IF NOT EXISTS postgis;

COMMIT;

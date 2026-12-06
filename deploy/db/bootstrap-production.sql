-- Cluster bootstrap for a deployed Drive database (docs/runbooks/deploy.md "Database").
--
-- The production twin of scripts/db/bootstrap-dev.sql (docs/design/data/platform.md 10.1, 10.7):
-- the same three roles, with passwords given by the operator, and none of the development
-- conveniences (no CREATEDB, no pg_signal_backend, no PostGIS in template1, no default password).
-- Run it once per database, as the cluster's administrative role, connected to the `drive`
-- database (create it first: CREATE DATABASE drive;):
--
--   psql "host=... dbname=drive user=<admin> sslmode=verify-full" \
--     -v api_password="$DRIVE_API_PASSWORD" -v migrator_password="$DRIVE_MIGRATOR_PASSWORD" \
--     -f deploy/db/bootstrap-production.sql
--
-- local-db profile: docker compose --env-file stack.env exec -T postgres \
--     psql -U postgres -d drive -v api_password=... -v migrator_password=... \
--     -f /drive-db/bootstrap-production.sql
--
-- On a managed service (RDS, Cloud SQL, Azure) the administrative role is not a superuser: it
-- can still create these roles and PostGIS (an allow-listed extension there). It converges:
-- running it again resets the passwords to the values given and changes nothing else.

\set ON_ERROR_STOP on

-- Refuse to run without both passwords, instead of creating logins with none.
\if :{?api_password}
\else
  \set api_password ''
\endif
\if :{?migrator_password}
\else
  \set migrator_password ''
\endif
SELECT length(:'api_password') >= 24 AND length(:'migrator_password') >= 24 AS passwords_ok \gset
\if :passwords_ok
\else
  DO $refuse$ BEGIN
    RAISE EXCEPTION 'pass -v api_password=... -v migrator_password=... (24+ characters each)';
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
ALTER ROLE drive_api PASSWORD :'api_password';
GRANT drive_app TO drive_api;
ALTER ROLE drive_api SET statement_timeout = '30s';
ALTER ROLE drive_api SET lock_timeout = '3s';
ALTER ROLE drive_api SET idle_in_transaction_session_timeout = '60s';

-- The migration role owns the database and everything in it; nothing more.
ALTER ROLE drive_migrator LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
ALTER ROLE drive_migrator PASSWORD :'migrator_password';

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

-- PostGIS is installed by the administrative role, never by a migration (the migration that
-- uses it says CREATE EXTENSION IF NOT EXISTS, a no-op here).
CREATE EXTENSION IF NOT EXISTS postgis;

COMMIT;

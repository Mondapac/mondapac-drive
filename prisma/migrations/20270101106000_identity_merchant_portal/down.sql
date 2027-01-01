-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- Removes the merchant portal. Portal accounts, their sessions, memberships, role assignments,
-- invitations, links and the three portal roles are deleted first, so the narrower CHECKs hold.
-- A merchant that never became active is left suspended (its keys stay refused).
REVOKE UPDATE ("name", "business_number", "contact_phone", "decline_reason") ON TABLE "identity"."merchants" FROM "drive_app";

DELETE FROM "identity"."sessions" WHERE "population" = 'merchant-user';
DELETE FROM "identity"."sign_in_records" WHERE "population" = 'merchant-user';
DELETE FROM "identity"."role_assignments" WHERE "account_id" IN (SELECT "id" FROM "identity"."accounts" WHERE "population" = 'merchant-user');
DELETE FROM "identity"."merchant_memberships" WHERE "account_id" IN (SELECT "id" FROM "identity"."accounts" WHERE "population" = 'merchant-user');
DELETE FROM "identity"."accounts" WHERE "population" = 'merchant-user';
DELETE FROM "identity"."one_time_links" WHERE "purpose" = 'verify-email';
DELETE FROM "identity"."invitations" WHERE "kind" = 'merchant-user';
DELETE FROM "identity"."roles" WHERE "scope" = 'merchant' AND "kind" = 'default';
UPDATE "identity"."merchants" SET "state" = 'suspended' WHERE "state" NOT IN ('active', 'suspended');

ALTER TABLE "identity"."merchants"
  DROP CONSTRAINT "merchants_state_check",
  ADD CONSTRAINT "merchants_state_check" CHECK ("state" IN ('active', 'suspended')),
  DROP COLUMN "business_number",
  DROP COLUMN "contact_phone",
  DROP COLUMN "signup_source",
  DROP COLUMN "decline_reason";

DROP INDEX "identity"."invitations_market_id_merchant_id_pending_idx";
ALTER TABLE "identity"."invitations"
  DROP CONSTRAINT "invitations_merchant_check",
  DROP CONSTRAINT "invitations_market_id_merchant_id_fkey",
  DROP CONSTRAINT "invitations_kind_check",
  ADD CONSTRAINT "invitations_kind_check" CHECK ("kind" IN ('admin', 'courier')),
  DROP COLUMN "merchant_id";

ALTER TABLE "identity"."one_time_links"
  DROP CONSTRAINT "one_time_links_purpose_check",
  ADD CONSTRAINT "one_time_links_purpose_check" CHECK ("purpose" IN ('reset-password', 'enrol-second-factor'));

ALTER TABLE "identity"."roles"
  DROP CONSTRAINT "roles_kind_scope_check",
  ADD CONSTRAINT "roles_kind_scope_check" CHECK ("kind" = 'system' OR "scope" = 'platform');

ALTER TABLE "identity"."sign_in_records"
  DROP CONSTRAINT "sign_in_records_population_check",
  ADD CONSTRAINT "sign_in_records_population_check" CHECK ("population" IN ('admin', 'merchant', 'courier', 'agent'));

ALTER TABLE "identity"."sessions"
  DROP CONSTRAINT "sessions_merchant_id_check",
  ADD CONSTRAINT "sessions_merchant_id_check" CHECK (("population" = 'merchant') = ("merchant_id" IS NOT NULL)),
  DROP CONSTRAINT "sessions_population_transport_check",
  ADD CONSTRAINT "sessions_population_transport_check" CHECK (
    ("population" = 'admin' AND "transport" = 'cookie')
    OR ("population" = 'courier' AND "transport" = 'bearer')
    OR ("population" = 'merchant' AND "transport" = 'api-key')
    OR ("population" = 'agent' AND "transport" = 'cookie')),
  DROP CONSTRAINT "sessions_population_check",
  ADD CONSTRAINT "sessions_population_check" CHECK ("population" IN ('admin', 'merchant', 'courier', 'agent'));

ALTER TABLE "identity"."accounts"
  DROP CONSTRAINT "accounts_population_check",
  ADD CONSTRAINT "accounts_population_check" CHECK ("population" IN ('admin', 'merchant', 'courier', 'agent'));

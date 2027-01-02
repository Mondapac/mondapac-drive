-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- The merchant portal for outside stores (package 106). A fifth population `merchant-user`: the
-- people of a store, who sign in to the portal in the panel app with a cookie session. Their
-- roles are default roles of the merchant scope with stored keys; their sessions and accounts
-- name one merchant through the membership.
ALTER TABLE "identity"."accounts"
  DROP CONSTRAINT "accounts_population_check",
  ADD CONSTRAINT "accounts_population_check" CHECK ("population" IN ('admin', 'merchant', 'courier', 'agent', 'merchant-user'));

ALTER TABLE "identity"."sessions"
  DROP CONSTRAINT "sessions_population_check",
  ADD CONSTRAINT "sessions_population_check" CHECK ("population" IN ('admin', 'merchant', 'courier', 'agent', 'merchant-user')),
  DROP CONSTRAINT "sessions_population_transport_check",
  ADD CONSTRAINT "sessions_population_transport_check" CHECK (
    ("population" = 'admin' AND "transport" = 'cookie')
    OR ("population" = 'courier' AND "transport" = 'bearer')
    OR ("population" = 'merchant' AND "transport" = 'api-key')
    OR ("population" = 'agent' AND "transport" = 'cookie')
    OR ("population" = 'merchant-user' AND "transport" = 'cookie')),
  DROP CONSTRAINT "sessions_merchant_id_check",
  ADD CONSTRAINT "sessions_merchant_id_check" CHECK (
    ("population" IN ('merchant', 'merchant-user')) = ("merchant_id" IS NOT NULL));

ALTER TABLE "identity"."sign_in_records"
  DROP CONSTRAINT "sign_in_records_population_check",
  ADD CONSTRAINT "sign_in_records_population_check" CHECK ("population" IN ('admin', 'merchant', 'courier', 'agent', 'merchant-user'));

-- The portal's three roles are seeded defaults of the merchant scope.
ALTER TABLE "identity"."roles"
  DROP CONSTRAINT "roles_kind_scope_check",
  ADD CONSTRAINT "roles_kind_scope_check" CHECK (
    "kind" = 'system' OR "scope" = 'platform' OR ("kind" = 'default' AND "scope" = 'merchant'));

ALTER TABLE "identity"."one_time_links"
  DROP CONSTRAINT "one_time_links_purpose_check",
  ADD CONSTRAINT "one_time_links_purpose_check" CHECK ("purpose" IN ('reset-password', 'enrol-second-factor', 'verify-email'));

ALTER TABLE "identity"."invitations" ADD COLUMN "merchant_id" UUID;
ALTER TABLE "identity"."invitations"
  ADD CONSTRAINT "invitations_market_id_merchant_id_fkey" FOREIGN KEY ("market_id", "merchant_id")
    REFERENCES "identity"."merchants"("market_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  DROP CONSTRAINT "invitations_kind_check",
  ADD CONSTRAINT "invitations_kind_check" CHECK ("kind" IN ('admin', 'courier', 'merchant-user')),
  ADD CONSTRAINT "invitations_merchant_check" CHECK (("kind" = 'merchant-user') = ("merchant_id" IS NOT NULL));
CREATE INDEX "invitations_market_id_merchant_id_pending_idx" ON "identity"."invitations" ("market_id", "merchant_id") WHERE "state" = 'pending' AND "merchant_id" IS NOT NULL;

-- The merchant's sign-up states and profile.
ALTER TABLE "identity"."merchants"
  ADD COLUMN "business_number" TEXT,
  ADD COLUMN "contact_phone" TEXT,
  ADD COLUMN "signup_source" TEXT NOT NULL DEFAULT 'admin',
  ADD COLUMN "decline_reason" TEXT;
ALTER TABLE "identity"."merchants"
  DROP CONSTRAINT "merchants_state_check",
  ADD CONSTRAINT "merchants_state_check" CHECK ("state" IN ('pending-verification', 'pending-approval', 'active', 'suspended', 'declined')),
  ADD CONSTRAINT "merchants_business_number_check" CHECK ("business_number" ~ '^[A-Za-z0-9 .-]{1,32}$'),
  ADD CONSTRAINT "merchants_contact_phone_check" CHECK ("contact_phone" ~ '^\+?[0-9 ]{6,20}$'),
  ADD CONSTRAINT "merchants_signup_source_check" CHECK ("signup_source" IN ('admin', 'self')),
  ADD CONSTRAINT "merchants_decline_reason_check" CHECK (
    char_length("decline_reason") BETWEEN 1 AND 500 AND "decline_reason" = btrim("decline_reason"));

GRANT UPDATE ("name", "business_number", "contact_phone", "decline_reason") ON TABLE "identity"."merchants" TO "drive_app";

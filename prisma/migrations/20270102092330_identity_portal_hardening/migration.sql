-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- Merchant portal hardening (package 106, security review).
-- One pending invitation per address is per store for a store's people, so one store can never
-- block (or learn of) another's invitation. Admin and courier invitations keep one per address.
DROP INDEX "identity"."invitations_market_id_kind_email_pending_key";
CREATE UNIQUE INDEX "invitations_market_id_kind_email_pending_key" ON "identity"."invitations" ("market_id", "kind", "email_normalized") WHERE "state" = 'pending' AND "merchant_id" IS NULL;
CREATE UNIQUE INDEX "invitations_market_id_kind_merchant_email_pending_key" ON "identity"."invitations" ("market_id", "kind", "merchant_id", "email_normalized") WHERE "state" = 'pending' AND "merchant_id" IS NOT NULL;

-- A sign-up nobody verified is deleted with its personal data (credentials, sessions and links
-- cascade with the account).
GRANT DELETE ON TABLE "identity"."accounts", "identity"."merchants", "identity"."merchant_memberships" TO "drive_app";

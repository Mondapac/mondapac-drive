-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- Reverses 20270102091130_identity_portal_hardening. Where two stores invited one address, the
-- newer invitations are revoked first, so the one-per-address key holds.
REVOKE DELETE ON TABLE "identity"."accounts", "identity"."merchants", "identity"."merchant_memberships" FROM "drive_app";

UPDATE "identity"."invitations" AS newer
  SET "state" = 'revoked', "decided_at" = newer."created_at", "email" = NULL, "email_normalized" = NULL, "version" = newer."version" + 1
  WHERE newer."state" = 'pending' AND EXISTS (
    SELECT FROM "identity"."invitations" AS older
    WHERE older."market_id" = newer."market_id" AND older."kind" = newer."kind"
      AND older."email_normalized" = newer."email_normalized" AND older."state" = 'pending'
      AND older."id" < newer."id");

DROP INDEX "identity"."invitations_market_id_kind_merchant_email_pending_key";
DROP INDEX "identity"."invitations_market_id_kind_email_pending_key";
CREATE UNIQUE INDEX "invitations_market_id_kind_email_pending_key" ON "identity"."invitations" ("market_id", "kind", "email_normalized") WHERE "state" = 'pending';

-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- Reverses 20270101102000_delivery_returns_verification.
REVOKE ALL ON TABLE "delivery"."id_checks" FROM "drive_app";
REVOKE ALL ON TABLE "delivery"."id_images" FROM "drive_app";
REVOKE ALL ON TABLE "delivery"."delivery_terms" FROM "drive_app";
DROP TABLE "delivery"."id_checks";
DROP TABLE "delivery"."id_images";
DROP TABLE "delivery"."delivery_terms";

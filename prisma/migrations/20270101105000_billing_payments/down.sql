-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- Reverses 20270101105000_billing_payments.
DROP TABLE "billing"."provider_events";
DROP TABLE "billing"."payment_approvals";
DROP TABLE "billing"."wallet_entries";
DROP TABLE "billing"."refunds";
DROP TABLE "billing"."charges";
DROP TABLE "billing"."payment_methods";
DROP TABLE "billing"."payment_accounts";

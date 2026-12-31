-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- The delay watch (handoff 96): the recipient's "running late" SMS, once per delivery, with the
-- new expected time it shows; and the `delivery.delayed` webhook a merchant may subscribe to.
ALTER TABLE "notifications"."sms_messages"
  ADD COLUMN "new_eta_at" TIMESTAMPTZ(6),
  DROP CONSTRAINT "sms_messages_kind_check",
  ADD CONSTRAINT "sms_messages_kind_check"
    CHECK ("kind" IN ('booked', 'on_the_way', 'arriving', 'delivered', 'failed', 'delayed')),
  ADD CONSTRAINT "sms_messages_new_eta_at_check"
    CHECK (("kind" = 'delayed') = ("new_eta_at" IS NOT NULL));

ALTER TABLE "notifications"."webhook_subscriptions"
  DROP CONSTRAINT "webhook_subscriptions_event_types_check",
  ADD CONSTRAINT "webhook_subscriptions_event_types_check" CHECK (
    "event_types" IS NOT NULL AND cardinality("event_types") >= 1
    AND "event_types" <@ ARRAY['delivery.booked', 'delivery.status-changed', 'delivery.cancelled', 'delivery.delayed']::TEXT[]);

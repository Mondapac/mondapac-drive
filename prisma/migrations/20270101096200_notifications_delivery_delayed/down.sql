-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- Reverses 20270101096200_notifications_delivery_delayed. Fails while a delayed SMS or a
-- subscription to `delivery.delayed` exists: data is never rewritten by a down migration.
DO $refuse$
BEGIN
  IF EXISTS (SELECT FROM "notifications"."sms_messages" WHERE "kind" = 'delayed') THEN
    RAISE EXCEPTION 'notifications holds delayed SMS; the down migration does not drop them';
  END IF;
  IF EXISTS (
    SELECT FROM "notifications"."webhook_subscriptions"
    WHERE 'delivery.delayed' = ANY ("event_types")
  ) THEN
    RAISE EXCEPTION 'a subscription names delivery.delayed; the down migration keeps it';
  END IF;
END
$refuse$;

ALTER TABLE "notifications"."webhook_subscriptions"
  DROP CONSTRAINT "webhook_subscriptions_event_types_check",
  ADD CONSTRAINT "webhook_subscriptions_event_types_check" CHECK (
    "event_types" IS NOT NULL AND cardinality("event_types") >= 1
    AND "event_types" <@ ARRAY['delivery.booked', 'delivery.status-changed', 'delivery.cancelled']::TEXT[]);

ALTER TABLE "notifications"."sms_messages"
  DROP CONSTRAINT "sms_messages_new_eta_at_check",
  DROP CONSTRAINT "sms_messages_kind_check",
  ADD CONSTRAINT "sms_messages_kind_check"
    CHECK ("kind" IN ('booked', 'on_the_way', 'arriving', 'delivered', 'failed')),
  DROP COLUMN "new_eta_at";

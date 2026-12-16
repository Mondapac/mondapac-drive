-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- Reverses 20261216120500_notifications_sms_arriving. Arriving messages are dropped first: the
-- older check does not admit them.
DELETE FROM "notifications"."sms_messages" WHERE "kind" = 'arriving';
ALTER TABLE "notifications"."sms_messages"
  DROP CONSTRAINT "sms_messages_kind_check",
  ADD CONSTRAINT "sms_messages_kind_check"
    CHECK ("kind" IN ('booked', 'on_the_way', 'delivered', 'failed'));

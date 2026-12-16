-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- Package 81: the "courier arriving" recipient SMS, queued by the arriving sweep once per
-- delivery (the unique key on market, delivery and kind keeps it once).
ALTER TABLE "notifications"."sms_messages"
  DROP CONSTRAINT "sms_messages_kind_check",
  ADD CONSTRAINT "sms_messages_kind_check"
    CHECK ("kind" IN ('booked', 'on_the_way', 'arriving', 'delivered', 'failed'));

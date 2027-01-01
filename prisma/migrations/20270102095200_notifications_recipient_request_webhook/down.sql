-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- Reverses 20270102095200_notifications_recipient_request_webhook. Fails while a subscription
-- names the type (subscriptions are never deleted). Keeps types other packages added.
DO $remove$
DECLARE
  types TEXT;
BEGIN
  IF EXISTS (
    SELECT FROM "notifications"."webhook_subscriptions"
     WHERE 'delivery.recipient-request' = ANY ("event_types")
  ) THEN
    RAISE EXCEPTION 'a webhook subscription names delivery.recipient-request; the down migration keeps it';
  END IF;
  SELECT string_agg(quote_literal(m[1]), ', ' ORDER BY n) INTO STRICT types
    FROM pg_constraint c,
         regexp_matches(pg_get_constraintdef(c.oid), '''([a-z0-9.-]+)''', 'g') WITH ORDINALITY AS t(m, n)
   WHERE c.conrelid = '"notifications"."webhook_subscriptions"'::regclass
     AND c.conname = 'webhook_subscriptions_event_types_check'
     AND m[1] <> 'delivery.recipient-request';
  EXECUTE format(
    'ALTER TABLE "notifications"."webhook_subscriptions" DROP CONSTRAINT "webhook_subscriptions_event_types_check", '
    || 'ADD CONSTRAINT "webhook_subscriptions_event_types_check" CHECK ('
    || '"event_types" IS NOT NULL AND cardinality("event_types") >= 1 '
    || 'AND "event_types" <@ ARRAY[%s]::TEXT[])',
    types);
END
$remove$;

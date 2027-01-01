-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- Reverses 20270101109930_notifications_fee_line_webhook by removing the type alone. Fails while
-- a subscription names it: data is never rewritten by a down migration.
DO $types$
DECLARE
  types text[];
BEGIN
  IF EXISTS (
    SELECT FROM "notifications"."webhook_subscriptions"
    WHERE 'delivery.fee-line-recorded' = ANY ("event_types")
  ) THEN
    RAISE EXCEPTION 'a subscription names delivery.fee-line-recorded; the down migration keeps it';
  END IF;
  SELECT array_agg(found.value[1] ORDER BY found.position) INTO types
    FROM regexp_matches(
      (SELECT pg_get_constraintdef(c.oid) FROM pg_constraint c
        WHERE c.conrelid = '"notifications"."webhook_subscriptions"'::regclass
          AND c.conname = 'webhook_subscriptions_event_types_check'),
      '''([a-z0-9.-]+)''', 'g') WITH ORDINALITY AS found(value, position);
  IF types IS NULL THEN
    RAISE EXCEPTION 'webhook_subscriptions_event_types_check was not found';
  END IF;
  types := array_remove(types, 'delivery.fee-line-recorded');
  EXECUTE format(
    'ALTER TABLE "notifications"."webhook_subscriptions" '
      'DROP CONSTRAINT "webhook_subscriptions_event_types_check", '
      'ADD CONSTRAINT "webhook_subscriptions_event_types_check" CHECK ('
      '"event_types" IS NOT NULL AND cardinality("event_types") >= 1 '
      'AND "event_types" <@ ARRAY[%s]::TEXT[])',
    (SELECT string_agg(quote_literal(item.value), ', ' ORDER BY item.position)
       FROM unnest(types) WITH ORDINALITY AS item(value, position)));
END
$types$;

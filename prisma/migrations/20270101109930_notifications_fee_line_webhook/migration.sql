-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- Package 109: a merchant may subscribe to `delivery.fee-line-recorded` (each fee line Drive
-- records for a delivery, with the delivery's total). A delta on the constraint as it stands,
-- so a type added by a parallel package is never dropped.
DO $types$
DECLARE
  types text[];
BEGIN
  SELECT array_agg(found.value[1] ORDER BY found.position) INTO types
    FROM regexp_matches(
      (SELECT pg_get_constraintdef(c.oid) FROM pg_constraint c
        WHERE c.conrelid = '"notifications"."webhook_subscriptions"'::regclass
          AND c.conname = 'webhook_subscriptions_event_types_check'),
      '''([a-z0-9.-]+)''', 'g') WITH ORDINALITY AS found(value, position);
  IF types IS NULL THEN
    RAISE EXCEPTION 'webhook_subscriptions_event_types_check was not found';
  END IF;
  types := array_remove(types, 'delivery.fee-line-recorded') || 'delivery.fee-line-recorded'::text;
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

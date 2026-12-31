-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- Handoff 92: merchants may subscribe to the incidents of their deliveries
-- (`delivery.incident.opened`, `.resolved`, `.closed`). Wave 6 may add event types in parallel,
-- so this appends to the list in force instead of restating it.
DO $add$
DECLARE
  types TEXT;
BEGIN
  SELECT string_agg(quote_literal(m[1]), ', ' ORDER BY n) INTO STRICT types
    FROM pg_constraint c,
         regexp_matches(pg_get_constraintdef(c.oid), '''([a-z0-9.-]+)''', 'g') WITH ORDINALITY AS t(m, n)
   WHERE c.conrelid = '"notifications"."webhook_subscriptions"'::regclass
     AND c.conname = 'webhook_subscriptions_event_types_check'
     AND m[1] NOT IN ('delivery.incident.opened', 'delivery.incident.resolved', 'delivery.incident.closed');
  EXECUTE format(
    'ALTER TABLE "notifications"."webhook_subscriptions" DROP CONSTRAINT "webhook_subscriptions_event_types_check", '
    || 'ADD CONSTRAINT "webhook_subscriptions_event_types_check" CHECK ('
    || '"event_types" IS NOT NULL AND cardinality("event_types") >= 1 '
    || 'AND "event_types" <@ ARRAY[%s, %L, %L, %L]::TEXT[])',
    types, 'delivery.incident.opened', 'delivery.incident.resolved', 'delivery.incident.closed');
END
$add$;

-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- Reverses 20270102095100_settings_tracking_page_section by removing `tracking-page` alone. Fails while a
-- change of the section exists: changes are never deleted.
DO $section$
DECLARE
  sections text[];
BEGIN
  IF EXISTS (SELECT FROM "settings"."changes" WHERE "section" = 'tracking-page') THEN
    RAISE EXCEPTION 'settings holds tracking-page changes; the down migration keeps them';
  END IF;
  SELECT array_agg(found.value[1] ORDER BY found.position) INTO sections
    FROM regexp_matches(
      (SELECT pg_get_constraintdef(c.oid) FROM pg_constraint c
        WHERE c.conrelid = '"settings"."changes"'::regclass AND c.conname = 'changes_section_check'),
      '''([a-z0-9-]+)''', 'g') WITH ORDINALITY AS found(value, position);
  IF sections IS NULL THEN
    RAISE EXCEPTION 'changes_section_check was not found';
  END IF;
  sections := array_remove(sections, 'tracking-page');
  EXECUTE format(
    'ALTER TABLE "settings"."changes" DROP CONSTRAINT "changes_section_check", '
      'ADD CONSTRAINT "changes_section_check" CHECK ("section" IN (%s))',
    (SELECT string_agg(quote_literal(item.value), ', ' ORDER BY item.position)
       FROM unnest(sections) WITH ORDINALITY AS item(value, position)));
END
$section$;

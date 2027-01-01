-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- Reverses 20270101109910_settings_quote_terms_section by removing `quote-terms` alone. Fails while a
-- change of the section exists: changes are never deleted.
DO $section$
DECLARE
  sections text[];
BEGIN
  IF EXISTS (SELECT FROM "settings"."changes" WHERE "section" = 'quote-terms') THEN
    RAISE EXCEPTION 'settings holds quote-terms changes; the down migration keeps them';
  END IF;
  SELECT array_agg(found.value[1] ORDER BY found.position) INTO sections
    FROM regexp_matches(
      (SELECT pg_get_constraintdef(c.oid) FROM pg_constraint c
        WHERE c.conrelid = '"settings"."changes"'::regclass AND c.conname = 'changes_section_check'),
      '''([a-z0-9-]+)''', 'g') WITH ORDINALITY AS found(value, position);
  IF sections IS NULL THEN
    RAISE EXCEPTION 'changes_section_check was not found';
  END IF;
  sections := array_remove(sections, 'quote-terms');
  EXECUTE format(
    'ALTER TABLE "settings"."changes" DROP CONSTRAINT "changes_section_check", '
      'ADD CONSTRAINT "changes_section_check" CHECK ("section" IN (%s))',
    (SELECT string_agg(quote_literal(item.value), ', ' ORDER BY item.position)
       FROM unnest(sections) WITH ORDINALITY AS item(value, position)));
END
$section$;

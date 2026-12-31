-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- Reverses 20270101092100_settings_incidents_section. Fails while a change of the section
-- exists: changes are never deleted, so the down migration does not drop them. Removes only
-- 'incidents' from the list in force, keeping sections other packages added.
DO $remove$
DECLARE
  sections TEXT;
BEGIN
  IF EXISTS (SELECT FROM "settings"."changes" WHERE "section" = 'incidents') THEN
    RAISE EXCEPTION 'settings holds incidents changes; the down migration keeps them';
  END IF;
  SELECT string_agg(quote_literal(m[1]), ', ' ORDER BY n) INTO STRICT sections
    FROM pg_constraint c,
         regexp_matches(pg_get_constraintdef(c.oid), '''([a-z0-9-]+)''', 'g') WITH ORDINALITY AS t(m, n)
   WHERE c.conrelid = '"settings"."changes"'::regclass AND c.conname = 'changes_section_check'
     AND m[1] <> 'incidents';
  EXECUTE format(
    'ALTER TABLE "settings"."changes" DROP CONSTRAINT "changes_section_check", '
    || 'ADD CONSTRAINT "changes_section_check" CHECK ("section" IN (%s))',
    sections);
END
$remove$;

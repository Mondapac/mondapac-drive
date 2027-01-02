-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- One more settings section (handoff 92): `incidents`, the incident types (on/off, SLA hours),
-- outside sources and the money limits of an outcome. Two admins (it moves money limits).
-- Wave 6 adds sections in parallel, so this appends 'incidents' to the list in force instead of
-- restating it: a package merged before this one keeps its section.
DO $add$
DECLARE
  sections TEXT;
BEGIN
  SELECT string_agg(quote_literal(m[1]), ', ' ORDER BY n) INTO STRICT sections
    FROM pg_constraint c,
         regexp_matches(pg_get_constraintdef(c.oid), '''([a-z0-9-]+)''', 'g') WITH ORDINALITY AS t(m, n)
   WHERE c.conrelid = '"settings"."changes"'::regclass AND c.conname = 'changes_section_check'
     AND m[1] <> 'incidents';
  EXECUTE format(
    'ALTER TABLE "settings"."changes" DROP CONSTRAINT "changes_section_check", '
    || 'ADD CONSTRAINT "changes_section_check" CHECK ("section" IN (%s, %L))',
    sections, 'incidents');
END
$add$;

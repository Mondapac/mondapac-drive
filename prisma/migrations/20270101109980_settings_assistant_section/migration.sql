-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- One more settings section (package 103): `assistant`. A delta on the constraint as it stands,
-- so a section added by a parallel package is never dropped.
DO $section$
DECLARE
  sections text[];
BEGIN
  SELECT array_agg(found.value[1] ORDER BY found.position) INTO sections
    FROM regexp_matches(
      (SELECT pg_get_constraintdef(c.oid) FROM pg_constraint c
        WHERE c.conrelid = '"settings"."changes"'::regclass AND c.conname = 'changes_section_check'),
      '''([a-z0-9-]+)''', 'g') WITH ORDINALITY AS found(value, position);
  IF sections IS NULL THEN
    RAISE EXCEPTION 'changes_section_check was not found';
  END IF;
  sections := array_remove(sections, 'assistant') || 'assistant'::text;
  EXECUTE format(
    'ALTER TABLE "settings"."changes" DROP CONSTRAINT "changes_section_check", '
      'ADD CONSTRAINT "changes_section_check" CHECK ("section" IN (%s))',
    (SELECT string_agg(quote_literal(item.value), ', ' ORDER BY item.position)
       FROM unnest(sections) WITH ORDINALITY AS item(value, position)));
END
$section$;

-- The section's help articles are one value: it may be larger than the other sections' values.
ALTER TABLE "settings"."changes"
  DROP CONSTRAINT "changes_values_size_check",
  ADD CONSTRAINT "changes_values_size_check" CHECK (
    "values" IS NULL OR
    octet_length("values"::text) <= CASE WHEN "section" = 'assistant' THEN 65536 ELSE 16384 END
  );

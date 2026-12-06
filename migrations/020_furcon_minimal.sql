-- 020_furcon_minimal.sql
--
-- Run once in the Supabase SQL editor, after 019. Safe to run before or after
-- deploying the code that uses it: until it is run, every page shows its
-- cons as full pills, and the editor's "Flags only" choice says it is not
-- switched on yet.
--
-- How a page shows its cons, row by row (migration 019 added the rows):
--
--   - gftvonelink_pages.cons_minimal_coming: "I'll be attending" shows each
--     con as its country's flag only, without the name and dates. Visitors
--     tap a flag to see which con it is.
--   - gftvonelink_pages.cons_minimal_attended: the same for "I've attended".
--
-- Both start off (full pills), as every page looked before.
--
-- This file is never edited after it has been run. Changes go in 021 onwards.

begin;

alter table gftvonelink_pages
  add column if not exists cons_minimal_coming boolean not null default false,
  add column if not exists cons_minimal_attended boolean not null default false;

commit;

-- Rollback, if this ever has to be undone before anything depends on it:
--
-- begin;
-- alter table gftvonelink_pages
--   drop column if exists cons_minimal_attended,
--   drop column if exists cons_minimal_coming;
-- commit;

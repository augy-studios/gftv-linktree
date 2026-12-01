-- 017_icon_sets.sql
--
-- Run once in the Supabase SQL editor, after 016, and BEFORE deploying the
-- code that adds the Lucide and Tabler icon libraries to the editor's icon
-- picker.
--
-- A link stores its icon by name. Lucide icons are stored as "lu-<name>" and
-- Tabler icons as "tb-<name>", and the longest of those is 41 characters
-- (tb-brand-...), past the 24 that 001 allowed. This widens the check to 64,
-- with the same letters, digits and hyphens. Until it is run, saving a link
-- with one of the longer names fails; the shorter ones work either way.
--
-- This file is never edited after it has been run. Changes go in 018 onwards.

begin;

-- 001 declared the check on the column, so Postgres named it
-- gftvonelink_links_icon_check. Drop whichever check on this table reads the
-- icon column, in case it was named otherwise.
do $$
declare
  found record;
begin
  for found in
    select conname from pg_constraint
    where conrelid = 'gftvonelink_links'::regclass
      and contype = 'c'
      and pg_get_constraintdef(oid) like '%icon%'
  loop
    execute format('alter table gftvonelink_links drop constraint %I', found.conname);
  end loop;
end $$;

alter table gftvonelink_links
  add constraint gftvonelink_links_icon_check check (icon ~ '^[a-z0-9-]{1,64}$');

commit;

-- 019_furcons.sql
--
-- Run once in the Supabase SQL editor, after 018, and BEFORE deploying the
-- code that adds "I'll be attending" to public pages. Until it is run, every
-- public page fails to load, because the page query reads the new columns.
--
-- Furry conventions, copied from GFTV FURST, GFTV's furry convention status
-- tracker (a public Google Sheet), so a page owner can pick the cons they are
-- going to or have been to, and the home page can list the cons in the next
-- seven days.
--
--   - gftvonelink_furcons: one row per con per year, from the year sheets
--     (2020 onwards). Filled by api/_lib/furcons.js, daily from Vercel Cron and
--     whenever an admin presses Refetch. The id is the year and a hash of the
--     con's name, so it survives a refetch. A con that drops off the sheet is
--     never deleted, only marked gone_at, so pages that picked it still show it.
--   - gftvonelink_pages.attending_furcons: the ids a page owner picked, in no
--     particular order. Up to 60.
--   - gftvonelink_pages.show_attended: whether the page also shows the cons
--     that have ended ("I've attended"), or only the ones still to come.
--   - The last fetch (when, by whom, what it found, the next seven days from
--     the sheet's Hello! tab) is the furcons_sync row in gftvonelink_settings
--     (013), written by the code.
--
-- This file is never edited after it has been run. Changes go in 020 onwards.

begin;

create table if not exists gftvonelink_furcons (
  id text primary key check (id ~ '^[0-9]{4}-[a-z0-9]{10}(-[a-z0-9]{1,8})?$'),
  year integer not null check (year between 2000 and 2100),
  name text not null check (char_length(name) between 1 and 200),
  -- As the sheet writes it ("Singapore", "Taiwan**", "Hong Kong SAR").
  region text not null default '' check (char_length(region) <= 80),
  -- ISO 3166 code worked out from region, lower case, or null.
  country text check (country is null or country ~ '^[a-z]{2}$'),
  -- As the sheet writes it: Completed, To Hold, Cancelled, Deferred, Closed,
  -- Incoming, Ongoing.
  status text not null default '' check (char_length(status) <= 40),
  start_date date,
  end_date date,
  -- The date cell as written, when it could not be read as dates.
  date_text text check (date_text is null or char_length(date_text) <= 80),
  -- The Online column: the date of an online version, or what the sheet says.
  online text check (online is null or char_length(online) <= 80),
  -- GFTV special coverage: planned, attended, published or cancelled.
  coverage text check (coverage is null or coverage in ('planned', 'attended', 'published', 'cancelled')),
  -- The Links column as written: usually the con's site, sometimes a note.
  info text check (info is null or char_length(info) <= 500),
  seen_at timestamptz not null default now(),
  gone_at timestamptz,
  updated_at timestamptz not null default now()
);

create index if not exists gftvonelink_furcons_year_idx on gftvonelink_furcons (year);
create index if not exists gftvonelink_furcons_start_idx on gftvonelink_furcons (start_date);

alter table gftvonelink_pages
  add column if not exists attending_furcons text[] not null default '{}',
  add column if not exists show_attended boolean not null default true;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'gftvonelink_pages'::regclass
      and conname = 'gftvonelink_pages_attending_furcons_check'
  ) then
    alter table gftvonelink_pages
      add constraint gftvonelink_pages_attending_furcons_check
      check (cardinality(attending_furcons) <= 60);
  end if;
end $$;

-- Like every other gftvonelink_ table: row level security on, no policies, so
-- only the server's service key reads or writes it.
alter table gftvonelink_furcons enable row level security;

commit;

-- Rollback, if this ever has to be undone before anything depends on it:
--
-- begin;
-- alter table gftvonelink_pages drop constraint if exists gftvonelink_pages_attending_furcons_check;
-- alter table gftvonelink_pages
--   drop column if exists show_attended,
--   drop column if exists attending_furcons;
-- drop table if exists gftvonelink_furcons;
-- delete from gftvonelink_settings where key = 'furcons_sync';
-- commit;

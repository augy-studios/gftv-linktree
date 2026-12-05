-- 018_email_verification.sql
--
-- Run once in the Supabase SQL editor, after 017. Safe to run before
-- deploying the code that uses it, and safe to run twice. It must have run
-- before RESEND_API_KEY and EMAIL_FROM are set in Vercel: until they are,
-- nothing in the site reads these tables.
--
-- Email verification (docs/email-verification.md): an optional email
-- address on each page, its confirmation, the codes and links emailed to it,
-- and Resend's quota, shared by every GFTV site.
--
--   1. gftvonelink_pages.email and email_locale: the page's address
--      (lowercased, at most one page per address) and the site language its
--      emails go out in. OneLink had no email before.
--   2. gftvonelink_email_confirmed: the address each page confirmed. Only
--      that exact address counts: when the page's email changes, the
--      confirmation stops holding.
--   3. gftvonelink_email_codes: one live emailed code and link per page and
--      purpose (confirm, sign-in, reset).
--   4. gftv_email_quota and gftv_email_quota_record: Resend's quota, one row
--      shared by every GFTV project on this Supabase project. Not prefixed:
--      the first project to run its migration creates it, the others find it
--      there. Identical in every project.
--
-- The email rate limits use OneLink's own gftvonelink_rate_limits table and
-- gftvonelink_rate_hit function (001), which the daily cron already sweeps.
-- No backfill: OneLink never held an email address, so none is confirmed.
--
-- RLS on, no policies: only the API, with the service role key, reads or
-- writes any of this. Deleting a page deletes its rows here too.
--
-- This file is never edited after it has been run. Changes go in 019 onwards.

begin;

-- 1. The page's address, stored lowercased, at most one page per address.
alter table gftvonelink_pages add column if not exists email text
  check (email is null or (char_length(email) <= 254 and email = lower(email) and email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'));
create unique index if not exists gftvonelink_pages_email_idx
  on gftvonelink_pages (email) where email is not null;

-- The site language (en, zh, ms, ta, tl, id) the editor showed when the
-- owner saved or confirmed the address. Null: English.
alter table gftvonelink_pages add column if not exists email_locale text
  check (email_locale is null or email_locale ~ '^[a-z]{2,3}(-[A-Za-z]{2,4})?$');

-- 2. The address each page confirmed.
create table if not exists gftvonelink_email_confirmed (
  user_id       uuid primary key references gftvonelink_pages (id) on delete cascade,
  email         text not null check (char_length(email) <= 254),
  confirmed_at  timestamptz not null default now()
);
alter table gftvonelink_email_confirmed enable row level security;

-- 3. One live emailed code and link per page and purpose.
--    code_hash     scrypt of the six digits ("s1:<salt>:<key>")
--    link_hash     SHA-256 of the link's token; null once the link is used
--    browser_hash  SHA-256 of the random value in the asking browser's
--                  cookie (sign-in and reset); null for confirm
--    flow_hash     SHA-256 of the caller's flow reference: the login
--                  challenge's id for sign-in, the reset flow's token
--    address       where it was sent; confirming refuses a changed address
--    verified_at   the email is proven (link followed, or code right) and
--                  the flow may finish
create table if not exists gftvonelink_email_codes (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null references gftvonelink_pages (id) on delete cascade,
  purpose       text not null check (purpose in ('confirm', 'sign-in', 'reset')),
  address       text not null check (char_length(address) <= 254),
  flow_hash     text,
  code_hash     text not null,
  link_hash     text,
  browser_hash  text,
  attempts      integer not null default 0 check (attempts >= 0),
  verified_at   timestamptz,
  expires_at    timestamptz not null,
  created_at    timestamptz not null default now(),
  unique (user_id, purpose)
);
create unique index if not exists gftvonelink_email_codes_link_idx
  on gftvonelink_email_codes (link_hash) where link_hash is not null;
create index if not exists gftvonelink_email_codes_flow_idx
  on gftvonelink_email_codes (flow_hash) where flow_hash is not null;
create index if not exists gftvonelink_email_codes_expires_idx
  on gftvonelink_email_codes (expires_at);
alter table gftvonelink_email_codes enable row level security;

-- 4. Resend's quota, shared by every GFTV project on this Supabase project
--    (one Resend account, one quota). Not prefixed: the first project to
--    run this creates it, the others find it there. Keep this part
--    identical in every project.
--
--    day              the UTC date daily_used belongs to; on any other day
--                     it counts as 0, so nothing has to run at midnight
--    daily_used       the highest x-resend-daily-quota seen that day
--    monthly_used     the last x-resend-monthly-quota seen
--    blocked_until    after a quota 429: no email of any kind until then
--    monthly_blocked  after monthly_quota_exceeded, until a send succeeds
--    updated_by       the hostname of the site that wrote last
create table if not exists gftv_email_quota (
  id               text primary key check (id = 'resend'),
  day              date not null,
  daily_used       integer not null default 0 check (daily_used >= 0),
  monthly_used     integer check (monthly_used is null or monthly_used >= 0),
  blocked_until    timestamptz,
  monthly_blocked  boolean not null default false,
  updated_by       text,
  updated_at       timestamptz not null default now()
);
alter table gftv_email_quota enable row level security;

-- After each send: merges what Resend said into the shared row, so two
-- projects writing at once never lower each other's figures. On the same
-- day the higher daily figure wins; a new day starts from what this send
-- saw; a late write about an earlier day changes nothing about the day.
-- Null parameters leave their column as it is.
create or replace function gftv_email_quota_record(
  p_day date,
  p_daily_used integer,
  p_monthly_used integer,
  p_blocked_until timestamptz,
  p_monthly_blocked boolean,
  p_sender text
)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into gftv_email_quota as q (id, day, daily_used, monthly_used, blocked_until, monthly_blocked, updated_by, updated_at)
  values ('resend', p_day, coalesce(p_daily_used, 0), p_monthly_used, p_blocked_until, coalesce(p_monthly_blocked, false), p_sender, now())
  on conflict (id) do update
    set daily_used = case
                       when q.day = p_day then greatest(q.daily_used, coalesce(p_daily_used, q.daily_used))
                       when q.day < p_day then coalesce(p_daily_used, 0)
                       else q.daily_used
                     end,
        day = greatest(q.day, p_day),
        monthly_used = coalesce(p_monthly_used, q.monthly_used),
        blocked_until = case
                          when p_blocked_until is null then q.blocked_until
                          else greatest(coalesce(q.blocked_until, p_blocked_until), p_blocked_until)
                        end,
        monthly_blocked = coalesce(p_monthly_blocked, q.monthly_blocked),
        updated_by = p_sender,
        updated_at = now();
end;
$$;
revoke all on function gftv_email_quota_record(date, integer, integer, timestamptz, boolean, text) from public, anon, authenticated;
grant execute on function gftv_email_quota_record(date, integer, integer, timestamptz, boolean, text) to service_role;

commit;

-- Rollback (this project's part only; leave the shared quota table and
-- function while any other project uses them):
-- begin;
-- drop table if exists gftvonelink_email_codes;
-- drop table if exists gftvonelink_email_confirmed;
-- drop index if exists gftvonelink_pages_email_idx;
-- alter table gftvonelink_pages drop column if exists email_locale;
-- alter table gftvonelink_pages drop column if exists email;
-- commit;

-- 021_link_stats_analytics.sql
--
-- Run once in the Supabase SQL editor, after 020. For the staff dashboard's
-- Analytics tab:
--
--   Link stats       daily click totals per link, alongside the page's own
--                    daily totals from 003. Counts only, as there: no
--                    address, no visitor identifier, nothing per person.
--                    Filled from the moment this runs; clicks before then are
--                    only in each link's all-time click_count.
--   Page analytics   one function that ranks every page by its visits and
--                    clicks over a period, so the dashboard reads one small
--                    answer however many pages and days there are.
--
-- This file is never edited after it has been run. Changes go in 022 onwards.

begin;

-- ---------------------------------------------------------------------------
-- Link stats: one row per link and Singapore day, holding a running count
-- ---------------------------------------------------------------------------

create table if not exists gftvonelink_link_stats (
  link_id  uuid not null references gftvonelink_links (id) on delete cascade,
  page_id  uuid not null references gftvonelink_pages (id) on delete cascade,
  day      date not null,
  hits     bigint not null default 0,
  primary key (link_id, day)
);

create index if not exists gftvonelink_link_stats_page_day_idx
  on gftvonelink_link_stats (page_id, day desc);

-- 003's click counter, now also adding to the link's own daily total. Same
-- signature, so 001's grants still apply.
create or replace function gftvonelink_link_click(p_link_id uuid)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_page uuid;
  v_day date := (now() at time zone 'Asia/Singapore')::date;
begin
  update gftvonelink_links l
     set click_count = l.click_count + 1
    from gftvonelink_pages p
   where l.id = p_link_id
     and p.id = l.page_id
     and p.status = 'active'
     and l.is_active
     and l.removed_at is null
  returning l.page_id into v_page;
  if v_page is null then
    return false;
  end if;
  insert into gftvonelink_page_stats as s (page_id, day, kind, key, hits)
  values (v_page, v_day, 'clicks', '', 1)
  on conflict (page_id, day, kind, key) do update set hits = s.hits + 1;
  insert into gftvonelink_link_stats as s (link_id, page_id, day, hits)
  values (p_link_id, v_page, v_day, 1)
  on conflict (link_id, day) do update set hits = s.hits + 1;
  return true;
end;
$$;

-- ---------------------------------------------------------------------------
-- Page analytics: every page's visits and clicks from p_from (a Singapore
-- day) to today, ranked
-- ---------------------------------------------------------------------------
--
--   p_search  matched, case ignored, anywhere in the page name or display
--             name; '' or null for every page
--   p_sort    'visits' | 'clicks' | 'rate' (clicks per visit) | 'slug';
--             anything else sorts by visits. Ties go by page name.
--
-- Returns { total, visits, clicks, pages: [{ id, slug, display_name,
-- status, links, visits, clicks }] }: total and the two sums cover every
-- page the search matches, pages only the p_limit from p_offset.

create or replace function gftvonelink_page_analytics(p_from date, p_search text, p_sort text, p_offset integer, p_limit integer)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  with sums as (
    select page_id,
           sum(hits) filter (where kind = 'visits') as visits,
           sum(hits) filter (where kind = 'clicks') as clicks
      from gftvonelink_page_stats
     where day >= p_from
       and kind in ('visits', 'clicks')
     group by page_id
  ), live_links as (
    select page_id, count(*) as links
      from gftvonelink_links
     where removed_at is null
     group by page_id
  ), matched as (
    select p.id, p.slug, p.display_name, p.status,
           coalesce(l.links, 0) as links,
           coalesce(s.visits, 0) as visits,
           coalesce(s.clicks, 0) as clicks
      from gftvonelink_pages p
      left join sums s on s.page_id = p.id
      left join live_links l on l.page_id = p.id
     where coalesce(p_search, '') = ''
        or position(lower(p_search) in lower(p.slug)) > 0
        or position(lower(p_search) in lower(coalesce(p.display_name, ''))) > 0
  ), ranked as (
    select m.*,
           row_number() over (
             order by
               case when p_sort = 'clicks' then m.clicks
                    when p_sort = 'rate' then null
                    when p_sort = 'slug' then null
                    else m.visits end desc nulls last,
               case when p_sort = 'rate' and m.visits > 0 then m.clicks::numeric / m.visits end desc nulls last,
               case when p_sort = 'rate' then m.visits end desc nulls last,
               m.slug
           ) as position
      from matched m
  )
  select jsonb_build_object(
    'total', (select count(*) from matched),
    'visits', (select coalesce(sum(visits), 0) from matched),
    'clicks', (select coalesce(sum(clicks), 0) from matched),
    'pages', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', r.id, 'slug', r.slug, 'display_name', r.display_name, 'status', r.status,
               'links', r.links, 'visits', r.visits, 'clicks', r.clicks
             ) order by r.position)
        from ranked r
       where r.position > greatest(p_offset, 0)
         and r.position <= greatest(p_offset, 0) + least(greatest(p_limit, 1), 100)
    ), '[]'::jsonb)
  );
$$;

-- ---------------------------------------------------------------------------
-- Grants and row level security, as in 001: service role only
-- ---------------------------------------------------------------------------

revoke all on function gftvonelink_page_analytics(date, text, text, integer, integer) from public, anon, authenticated;
grant execute on function gftvonelink_page_analytics(date, text, text, integer, integer) to service_role;

alter table gftvonelink_link_stats enable row level security;

commit;

-- Rollback, if this ever has to be undone before anything depends on it.
-- The click counter goes back to 003's version, which is in that file.
--
-- begin;
-- drop function if exists gftvonelink_page_analytics(date, text, text, integer, integer);
-- drop table if exists gftvonelink_link_stats;
-- commit;

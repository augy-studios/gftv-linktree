// Analytics, for staff: every page's visits and clicks, and every link's
// clicks, over the last 7, 30 or 90 Singapore days.
//
// GET ?days=&q=&sort=visits|clicks|rate|slug&offset=
//   Every page, ranked: { days, sort, total, offset, pageSize,
//   totals: { visits, clicks }, pages: [{ id, slug, displayName, status,
//   links, visits, clicks }] }. totals cover every page the search matches.
//   Needs migration 021; before it, 503 analytics_unavailable.
//
// GET ?page=<id>&days=
//   One page: { days, page: { id, slug, displayName, status }, totals,
//   daily, countries, devices, referrers } as /api/me/stats gives them, plus
//   links: [{ id, title, url, icon, isActive, removed, clicksAllTime,
//   clicks, daily: [{ day, clicks }] }] in the page's own order, and
//   linkDaily: whether per-link days are kept yet (migration 021).
//
// Counts only: nothing here says who any visitor is.

import { route, guard, ok, fail, query } from '../_lib/http.js';
import { database, TABLES } from '../_lib/supabase.js';
import { isUuid } from '../_lib/validate.js';
import { requireStaff } from '../_lib/staff.js';
import { missingSchema } from '../_lib/link-cap.js';
import { PAGE_SIZE, offsetOf, searchTerm } from '../_lib/admin.js';
import { periodOf, dayList, pageInsights, linkDailyClicks } from '../_lib/page-insights.js';

const SORTS = new Set(['visits', 'clicks', 'rate', 'slug']);

// A function that is not there yet, as well as a table or column.
function notMigrated(error) {
  if (!error) {
    return false;
  }
  if (missingSchema(error) || error.code === 'PGRST202' || error.code === '42883') {
    return true;
  }
  return false;
}

// A display name, or '' for a page without one.
function nameOf(value) {
  if (value) {
    return value;
  }
  return '';
}

function count(value) {
  const number = Number(value);
  if (!number) {
    return 0;
  }
  return number;
}

// Every page the search matches, ranked by the database (migration 021).
async function ranking(request, response, days) {
  let sort = query(request, 'sort');
  if (!SORTS.has(sort)) {
    sort = 'visits';
  }
  const offset = offsetOf(request);
  const { data, error } = await database().rpc('gftvonelink_page_analytics', {
    p_from: dayList(days)[0],
    p_search: searchTerm(request),
    p_sort: sort,
    p_offset: offset,
    p_limit: PAGE_SIZE,
  });
  if (error) {
    if (notMigrated(error)) {
      return fail(response, 503, 'analytics_unavailable');
    }
    throw error;
  }
  let answer = {};
  if (data) {
    answer = data;
  }
  let rows = [];
  if (Array.isArray(answer.pages)) {
    rows = answer.pages;
  }
  return ok(response, {
    days,
    sort,
    total: count(answer.total),
    offset,
    pageSize: PAGE_SIZE,
    totals: { visits: count(answer.visits), clicks: count(answer.clicks) },
    pages: rows.map((row) => ({
      id: row.id,
      slug: row.slug,
      displayName: nameOf(row.display_name),
      status: row.status,
      links: count(row.links),
      visits: count(row.visits),
      clicks: count(row.clicks),
    })),
  });
}

// One page: its own insights, and each of its links.
async function detail(response, pageId, days) {
  const { data: page, error } = await database().from(TABLES.pages).select('id, slug, display_name, status').eq('id', pageId).maybeSingle();
  if (error) {
    throw error;
  }
  if (!page) {
    return fail(response, 404, 'page_not_found');
  }
  const period = dayList(days);
  const { data: linkRows, error: linkError } = await database()
    .from(TABLES.links)
    .select('id, title, url, icon, is_active, removed_at, click_count, order_index, created_at')
    .eq('page_id', page.id)
    .order('order_index', { ascending: true })
    .order('created_at', { ascending: true });
  if (linkError) {
    throw linkError;
  }

  let linkDaily = true;
  let byLink = new Map();
  try {
    byLink = await linkDailyClicks(page.id, period);
  } catch (cause) {
    if (!notMigrated(cause)) {
      throw cause;
    }
    linkDaily = false;
  }

  let links = [];
  if (linkRows) {
    links = linkRows;
  }
  return ok(response, {
    days,
    page: { id: page.id, slug: page.slug, displayName: nameOf(page.display_name), status: page.status },
    ...(await pageInsights(page.id, period)),
    linkDaily,
    links: links.map((link) => {
      let perDay = byLink.get(link.id);
      if (!perDay) {
        perDay = new Map();
      }
      const daily = period.map((day) => ({ day, clicks: count(perDay.get(day)) }));
      return {
        id: link.id,
        title: link.title,
        url: link.url,
        icon: link.icon,
        isActive: link.is_active !== false,
        removed: Boolean(link.removed_at),
        clicksAllTime: count(link.click_count),
        clicks: daily.reduce((sum, entry) => sum + entry.clicks, 0),
        daily,
      };
    }),
  });
}

// Checks the caller is staff, then answers with one page when ?page= names
// one, or else every page ranked.
export default route('admin/analytics', async (request, response) => {
  if (guard(request, response, ['GET'])) {
    return;
  }
  const staff = await requireStaff(request, response);
  if (!staff) {
    return;
  }
  const days = periodOf(query(request, 'days'));
  const pageId = query(request, 'page');
  if (pageId) {
    if (!isUuid(pageId)) {
      return fail(response, 400, 'bad_request');
    }
    return detail(response, pageId, days);
  }
  return ranking(request, response, days);
});

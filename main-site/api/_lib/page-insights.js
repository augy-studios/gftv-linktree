// A page's insights over the last 7, 30 or 90 Singapore days, read from the
// daily totals of migration 003 (and, per link, 021). Shared by the owner's
// Insights tab (/api/me/stats) and the staff Analytics tab
// (/api/admin/analytics).

import { database, TABLES } from './supabase.js';

export const PERIODS = new Set([7, 30, 90]);

// PostgREST answers at most this many rows at a time, so longer reads page.
const BATCH = 1000;

// 7, 30 or 90 from a query value; 30 for anything else.
export function periodOf(value) {
  const asked = Number(value);
  if (PERIODS.has(asked)) {
    return asked;
  }
  return 30;
}

// YYYY-MM-DD in Singapore, the zone the database counts days in.
export function singaporeDay(date) {
  return new Date(date.getTime() + 8 * 3600_000).toISOString().slice(0, 10);
}

// Every day of the period, oldest first, ending today.
export function dayList(days) {
  const today = new Date();
  return Array.from({ length: days }, (unused, dayIndex) => singaporeDay(new Date(today.getTime() - (days - 1 - dayIndex) * 86400_000)));
}

// The `limit` biggest entries of a key -> hits map, as [{ key, hits }]: most
// hits first, ties in key order.
export function top(map, limit) {
  return [...map]
    .map(([key, hits]) => ({ key, hits }))
    .sort((first, second) => {
      const byHits = second.hits - first.hits;
      if (byHits) {
        return byHits;
      }
      return first.key.localeCompare(second.key);
    })
    .slice(0, limit);
}

function hitsOf(row) {
  const hits = Number(row.hits);
  if (!hits) {
    return 0;
  }
  return hits;
}

// Every row a query gives, a batch at a time. build() makes a fresh query
// each time, ordered so the batches never overlap.
export async function readAll(build) {
  const rows = [];
  for (let offset = 0; ; offset += BATCH) {
    const { data, error } = await build().range(offset, offset + BATCH - 1);
    if (error) {
      throw error;
    }
    let batch = [];
    if (data) {
      batch = data;
    }
    rows.push(...batch);
    if (batch.length < BATCH) {
      return rows;
    }
  }
}

// { totals: { visits, clicks }, daily: [{ day, visits, clicks }] with zeros
// for quiet days, countries (top ten, XX for unknown), devices, referrers
// (top ten sites, '' for direct) } for one page over the days in `days`.
export async function pageInsights(pageId, days) {
  const rows = await readAll(() => database()
    .from(TABLES.pageStats)
    .select('day, kind, key, hits')
    .eq('page_id', pageId)
    .gte('day', days[0])
    .order('day', { ascending: true })
    .order('kind', { ascending: true })
    .order('key', { ascending: true }));

  const daily = new Map(days.map((day) => [day, { day, visits: 0, clicks: 0 }]));
  const breakdown = { country: new Map(), device: new Map(), referrer: new Map() };
  const totals = { visits: 0, clicks: 0 };
  for (const row of rows) {
    const hits = hitsOf(row);
    const day = String(row.day).slice(0, 10);
    if (row.kind === 'visits' || row.kind === 'clicks') {
      totals[row.kind] += hits;
      const entry = daily.get(day);
      if (entry) {
        entry[row.kind] += hits;
      }
    } else if (breakdown[row.kind]) {
      const map = breakdown[row.kind];
      let previousHits = map.get(row.key);
      if (!previousHits) {
        previousHits = 0;
      }
      map.set(row.key, previousHits + hits);
    }
  }

  return {
    totals,
    daily: [...daily.values()],
    countries: top(breakdown.country, 10),
    devices: top(breakdown.device, 3),
    referrers: top(breakdown.referrer, 10),
  };
}

// Map of link id -> Map of day -> clicks, for one page's links over the days
// in `days` (migration 021). Throws the database's error when that table is
// missing, for the caller to tell apart with missingSchema.
export async function linkDailyClicks(pageId, days) {
  const rows = await readAll(() => database()
    .from(TABLES.linkStats)
    .select('link_id, day, hits')
    .eq('page_id', pageId)
    .gte('day', days[0])
    .order('link_id', { ascending: true })
    .order('day', { ascending: true }));
  const byLink = new Map();
  for (const row of rows) {
    if (!byLink.has(row.link_id)) {
      byLink.set(row.link_id, new Map());
    }
    const perDay = byLink.get(row.link_id);
    const day = String(row.day).slice(0, 10);
    let previous = perDay.get(day);
    if (!previous) {
      previous = 0;
    }
    perDay.set(day, previous + hitsOf(row));
  }
  return byLink;
}

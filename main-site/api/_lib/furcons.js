// Furry conventions from GFTV FURST, GFTV's furry convention status tracker:
// a public Google Sheet with one tab per year (2020 onwards) and a Hello! tab
// that lists the cons happening now and in the next seven days.
//
// syncFurcons() reads every year tab and the Hello! tab as CSV, saves the cons
// in gftvonelink_furcons and the rest in the furcons_sync setting
// (migration 019). Vercel Cron runs it once a day (api/cron/furcons.js), and
// admins can run it from the dashboard (api/admin/furcons.js).
//
// Each year tab has a header row with Region, Furcons, Status, Start date,
// End date, Online, Coverage and Links (2020 and 2021 have one Date column,
// "7 - 9 May", instead of start and end). Columns are found by their header,
// so a column moving does not break the read. A year tab that reads as
// nothing is left as it was rather than emptied.
//
// Nothing here trusts the sheet: every cell is trimmed and capped, dates are
// checked to be real days, and the Links column is stored as text (the page
// only makes a link of an http or https address in it).

import { createHash } from 'node:crypto';
import { database, TABLES } from './supabase.js';
import { optionalEnv } from './env.js';
import { regionCountry } from './regions.js';
import { or, from } from './values.js';
import { missingSchema } from './link-cap.js';

// GFTV FURST. Another copy of the sheet can be used with FURST_SHEET_ID.
const DEFAULT_SHEET_ID = '1RsV9ZaO-l7Vymgsb8PoLD1iRgQtRLGifir-0Hl23-VI';
export const FIRST_YEAR = 2020;
export const SYNC_SETTING = 'furcons_sync';
// The sync's error, and the routes' reason, when migration 019 has not been run.
export const MIGRATION_MISSING = 'The furcon table is not there yet: run migrations/019_furcons.sql';
// How many cons one page can pick (the database allows the same, 019).
export const MAX_ATTENDING = 60;
const FETCH_TIMEOUT_MS = 20_000;
const UPSERT_CHUNK = 500;
// A refetch within this long of the last one is answered with the last one.
export const REFETCH_COOLDOWN_MS = 30_000;

// The tabs as they were when this was written, used when the list of tabs
// cannot be read (it comes from the sheet's HTML view, which could change).
const KNOWN_SHEETS = {
  hello: '2055544664',
  years: {
    2020: '0',
    2021: '698725116',
    2022: '411394074',
    2023: '952442953',
    2024: '749700103',
    2025: '1177416500',
    2026: '1373021888',
    2027: '1692057109',
  },
};

export function sheetId() {
  const id = optionalEnv('FURST_SHEET_ID', DEFAULT_SHEET_ID);
  if (/^[A-Za-z0-9_-]{20,80}$/.test(id)) {
    return id;
  }
  return DEFAULT_SHEET_ID;
}

export function sheetUrl() {
  return `https://docs.google.com/spreadsheets/d/${sheetId()}/edit`;
}

// ---------------------------------------------------------------------------
// Reading CSV
// ---------------------------------------------------------------------------

// RFC 4180: fields in double quotes may hold commas, line breaks and doubled
// quotes. Returns an array of rows, each an array of strings.
export function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  const source = String(text).replace(/^﻿/, '');
  for (let index = 0; index < source.length; index += 1) {
    const char = source[index];
    if (quoted) {
      if (char === '"') {
        if (source[index + 1] === '"') {
          field += '"';
          index += 1;
        } else {
          quoted = false;
        }
      } else {
        field += char;
      }
      continue;
    }
    if (char === '"') {
      quoted = true;
    } else if (char === ',') {
      row.push(field);
      field = '';
    } else if (char === '\n' || char === '\r') {
      if (char === '\r' && source[index + 1] === '\n') {
        index += 1;
      }
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else {
      field += char;
    }
  }
  if (field !== '' || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

// One cell: whitespace collapsed, trimmed, capped.
function cell(row, index, max = 200) {
  if (index === undefined || index < 0 || !row) {
    return '';
  }
  const value = row[index];
  if (value === undefined || value === null) {
    return '';
  }
  return String(value).replace(/\s+/g, ' ').trim().slice(0, max);
}

// "-", "—", "N/A" and "#N/A" mean nothing there.
function blank(value) {
  if (!value) {
    return true;
  }
  return /^(-+|—|–|n\/?a|#n\/a|tba|tbc|tbd|\?|x\s*-\s*x)$/i.test(value);
}

// ---------------------------------------------------------------------------
// Dates
// ---------------------------------------------------------------------------

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

function monthOf(word) {
  const index = MONTHS.indexOf(String(word).slice(0, 3).toLowerCase());
  if (index < 0) {
    return null;
  }
  // "Sept" and "June" are fine; "Mayday" is not a month.
  if (word.length > 3 && !/^(january|february|march|april|may|june|july|august|september|sept|october|november|december)$/i.test(word)) {
    return null;
  }
  return index + 1;
}

function realDay(year, month, day) {
  if (!month || day < 1 || day > 31) {
    return false;
  }
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCMonth() === month - 1 && date.getUTCDate() === day) {
    return true;
  }
  return false;
}

// "20 Jun", "24 April", "03 Sep 2026", "1st May", "Jun 20", "Jun 20, 2026",
// "2026-06-20" to { year, month, day }, or null. year is used when the text
// has none.
export function parseDay(text, year) {
  const value = String(or(text, '')).replace(/,/g, ' ').replace(/\s+/g, ' ').trim();
  let match = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(value);
  if (match) {
    const parts = { year: Number(match[1]), month: Number(match[2]), day: Number(match[3]) };
    if (realDay(parts.year, parts.month, parts.day)) {
      return parts;
    }
    return null;
  }
  let day;
  let monthWord;
  let yearText;
  match = /^(\d{1,2})(?:st|nd|rd|th)?\s+([A-Za-z]{3,9})\.?(?:\s+(\d{4}))?$/.exec(value);
  if (match) {
    [, day, monthWord, yearText] = match;
  } else {
    match = /^([A-Za-z]{3,9})\.?\s+(\d{1,2})(?:st|nd|rd|th)?(?:\s+(\d{4}))?$/.exec(value);
    if (!match) {
      return null;
    }
    [, monthWord, day, yearText] = match;
  }
  const month = monthOf(monthWord);
  const parts = { year, month, day: Number(day) };
  if (yearText) {
    parts.year = Number(yearText);
  }
  if (!realDay(parts.year, parts.month, parts.day)) {
    return null;
  }
  return parts;
}

function iso(parts) {
  return `${parts.year}-${String(parts.month).padStart(2, '0')}-${String(parts.day).padStart(2, '0')}`;
}

function after(left, right) {
  return iso(left) > iso(right);
}

// An end that reads as before its start ran into the next year: 30 Dec to 2 Jan.
function orderRange(start, end) {
  if (start && end && after(start, end) && end.year === start.year) {
    const next = { ...end, year: end.year + 1 };
    if (realDay(next.year, next.month, next.day)) {
      return { start, end: next };
    }
  }
  return { start, end };
}

// One "Date" cell holding a range, as the 2020 and 2021 tabs have it:
// "7 - 9 May", "7 - 9 May 2021", "30 Jul - 1 Aug", "7 May".
export function parseRange(text, year) {
  const value = String(or(text, '')).replace(/[–—]/g, '-').replace(/\s+/g, ' ').trim();
  if (blank(value)) {
    return null;
  }
  const parts = value.split(/\s*(?:-|\bto\b)\s*/i).filter(Boolean);
  if (parts.length === 1) {
    const day = parseDay(parts[0], year);
    if (day) {
      return { start: day, end: day };
    }
    return null;
  }
  if (parts.length !== 2) {
    return null;
  }
  let end = parseDay(parts[1], year);
  if (!end) {
    // "Jan 11 - 12": only a day number after the dash, in the start's month.
    const first = parseDay(parts[0], year);
    const dayAfter = /^(\d{1,2})(?:\s+(\d{4}))?$/.exec(parts[1]);
    if (first && dayAfter) {
      let endYear = first.year;
      if (dayAfter[2]) {
        endYear = Number(dayAfter[2]);
      }
      if (realDay(endYear, first.month, Number(dayAfter[1]))) {
        end = { year: endYear, month: first.month, day: Number(dayAfter[1]) };
        return orderRange({ ...first, year: endYear }, end);
      }
    }
    return null;
  }
  let start = parseDay(parts[0], end.year);
  if (!start) {
    // Only a day number before the dash: the end's month and year.
    const dayOnly = /^(\d{1,2})$/.exec(parts[0]);
    if (dayOnly && realDay(end.year, end.month, Number(dayOnly[1]))) {
      start = { year: end.year, month: end.month, day: Number(dayOnly[1]) };
    }
  }
  if (!start) {
    return null;
  }
  // "30 Dec - 2 Jan 2027": the start is in the year before the end.
  if (after(start, end) && start.year === end.year) {
    const before = { ...start, year: start.year - 1 };
    if (/\d{4}$/.test(parts[1]) && !/\d{4}$/.test(parts[0]) && realDay(before.year, before.month, before.day)) {
      return { start: before, end };
    }
  }
  return orderRange(start, end);
}

// The dates of one row: { start, end, text }. start and end are ISO dates or
// null; text is the cell as written when no date could be read from it.
export function rowDates({ startText, endText, dateText }, year) {
  let range = null;
  let raw = '';
  if (dateText !== undefined) {
    raw = dateText;
    range = parseRange(dateText, year);
  } else {
    raw = [startText, endText].filter((value) => !blank(value)).join(' - ');
    let start = null;
    if (!blank(startText)) {
      start = parseDay(startText, year);
    }
    let end = null;
    if (!blank(endText)) {
      end = parseDay(endText, year);
    }
    if (start && !end && blank(endText)) {
      end = start;
    }
    if (start && end) {
      range = orderRange(start, end);
    } else if (!start && !blank(startText)) {
      // "7 - 9 May" typed into Start date.
      range = parseRange(startText, year);
    }
  }
  if (range) {
    return { start: iso(range.start), end: iso(range.end), text: null };
  }
  let text = null;
  if (!blank(raw)) {
    text = raw.slice(0, 80);
  }
  return { start: null, end: null, text };
}

// ---------------------------------------------------------------------------
// A year tab
// ---------------------------------------------------------------------------

const COVERAGE = { ':)': 'planned', ':D': 'attended', xD: 'published', XD: 'published', ':(': 'cancelled' };

function hashOf(text, length) {
  return createHash('sha256').update(text).digest('hex').slice(0, length);
}

// A con's name as an id reads it: case, width and spacing do not matter.
function nameKey(name) {
  return String(name).normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();
}

export function furconId(year, name) {
  return `${year}-${hashOf(nameKey(name), 10)}`;
}

// Finds the header row and which column holds what.
function headerOf(rows) {
  for (let index = 0; index < Math.min(rows.length, 30); index += 1) {
    const row = rows[index].map((value) => String(value).trim().toLowerCase());
    const name = row.findIndex((value) => /^(furcons?|conventions?|con names?)$/.test(value));
    const region = row.indexOf('region');
    if (name < 0 || region < 0) {
      continue;
    }
    const find = (test) => row.findIndex((value) => test.test(value));
    const columns = {
      name,
      region,
      status: find(/^status$/),
      start: find(/^start/),
      end: find(/^end/),
      date: find(/^dates?$/),
      online: find(/^online/),
      coverage: find(/coverage$/),
      links: find(/^links?$/),
    };
    return { index, columns };
  }
  return null;
}

// The cons on one year tab: [{ id, year, name, region, country, status,
// start_date, end_date, date_text, online, coverage, info }].
export function parseYearSheet(rows, year) {
  const header = headerOf(rows);
  if (!header) {
    return [];
  }
  const { columns } = header;
  const cons = [];
  const seen = new Map();
  for (const row of rows.slice(header.index + 1)) {
    const name = cell(row, columns.name, 200);
    const region = cell(row, columns.region, 80);
    const status = cell(row, columns.status, 40);
    if (!name || blank(name) || (!region && !status)) {
      continue;
    }
    let dates;
    if (columns.start >= 0) {
      dates = rowDates({ startText: cell(row, columns.start, 80), endText: cell(row, columns.end, 80) }, year);
    } else {
      dates = rowDates({ dateText: cell(row, columns.date, 80) }, year);
    }
    let online = cell(row, columns.online, 80);
    if (blank(online)) {
      online = null;
    }
    const info = or(cell(row, columns.links, 500), null);
    let id = furconId(year, name);
    // Two cons of the same name in one year: the second is told apart by region.
    if (seen.has(id)) {
      id = `${id}-${hashOf(nameKey(region), 6)}`;
      let extra = 2;
      while (seen.has(id)) {
        id = `${furconId(year, name)}-${extra}`;
        extra += 1;
      }
    }
    seen.set(id, true);
    cons.push({
      id,
      year,
      name,
      region,
      country: regionCountry(region),
      status,
      start_date: dates.start,
      end_date: dates.end,
      date_text: dates.text,
      online,
      coverage: or(COVERAGE[cell(row, columns.coverage, 10)], null),
      info,
    });
  }
  return cons;
}

// ---------------------------------------------------------------------------
// The Hello! tab
// ---------------------------------------------------------------------------

// Rows under a heading cell, until a row with nothing in the columns read.
function rowsUnder(rows, startIndex, columns) {
  const found = [];
  for (const row of rows.slice(startIndex)) {
    const values = columns.map((column) => cell(row, column, 200));
    if (values.every((value) => !value)) {
      break;
    }
    found.push(values);
  }
  return found;
}

// { upcoming: [{ when, region, name }], ongoing: [{ when, region, name }] }:
// the "Upcoming Cons (7 Days)" list and the "Ongoing Event(s) Now" list. The
// sheet works both out from today's date when it is read.
export function parseHelloSheet(rows) {
  const upcoming = [];
  const ongoing = [];
  for (let index = 0; index < rows.length; index += 1) {
    const row = rows[index].map((value) => String(value).trim());
    const upcomingAt = row.findIndex((value) => /^upcoming cons/i.test(value));
    if (upcomingAt >= 0 && upcoming.length === 0) {
      // The next row is the column heads: When?, Region(s), Con Name(s).
      const heads = (rows[index + 1] || []).map((value) => String(value).trim().toLowerCase());
      const when = heads.findIndex((value) => value.startsWith('when'));
      const region = heads.findIndex((value) => value.startsWith('region'));
      const name = heads.findIndex((value) => value.startsWith('con name'));
      if (when >= 0 && name >= 0) {
        for (const [whenText, regionText, nameText] of rowsUnder(rows, index + 2, [when, region, name])) {
          if (nameText && !blank(nameText) && !/^no /i.test(nameText)) {
            upcoming.push({ when: whenText, region: regionText, name: nameText });
          }
        }
      }
    }
    const ongoingAt = row.findIndex((value) => /^ongoing event/i.test(value));
    if (ongoingAt >= 0 && ongoing.length === 0) {
      const region = row.findIndex((value) => /^region/i.test(value));
      const when = row.findIndex((value) => /^start when/i.test(value));
      for (const [regionText, nameText, whenText] of rowsUnder(rows, index + 1, [region, ongoingAt, when])) {
        if (nameText && !blank(nameText) && !/^no /i.test(nameText) && !/^no /i.test(regionText)) {
          ongoing.push({ when: whenText, region: regionText, name: nameText });
        }
      }
    }
  }
  return { upcoming, ongoing };
}

// A Hello! entry with what the year tabs know about the con: its id, flag,
// dates, status and link. The match is by name, in the year the date falls
// in, then any year from the latest down.
export function matchHelloEntry(entry, cons, today) {
  const year = Number(today.slice(0, 4));
  let day = parseDay(entry.when.split(/\s+to\s+|\s+-\s+/i)[0], year);
  // The sheet says "4 Jan" in late December: next year's.
  if (day && iso(day) < shiftDays(today, -60)) {
    day = { ...day, year: day.year + 1 };
  }
  const wanted = nameKey(entry.name);
  const named = cons.filter((con) => nameKey(con.name) === wanted);
  let match = null;
  if (day) {
    match = named.find((con) => con.year === day.year);
  }
  if (!match) {
    match = or(named.sort((left, right) => right.year - left.year)[0], null);
  }
  let date = null;
  if (day) {
    date = iso(day);
  }
  return {
    id: from(match, 'id'),
    name: entry.name,
    region: or(entry.region, from(match, 'region', '')),
    country: or(regionCountry(entry.region), from(match, 'country')),
    when: entry.when,
    date,
    start: from(match, 'start_date'),
    end: from(match, 'end_date'),
    status: from(match, 'status', ''),
    coverage: from(match, 'coverage'),
    online: from(match, 'online'),
    info: from(match, 'info'),
  };
}

// ---------------------------------------------------------------------------
// Fetching
// ---------------------------------------------------------------------------

export function shiftDays(isoDate, days) {
  const date = new Date(`${isoDate}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

// Today in Singapore, where GFTV is, as YYYY-MM-DD.
export function todayInSingapore(now = new Date()) {
  return new Date(now.getTime() + 8 * 3600 * 1000).toISOString().slice(0, 10);
}

async function fetchText(url) {
  const response = await fetch(url, {
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    headers: { Accept: 'text/csv, text/html;q=0.9, */*;q=0.5' },
    redirect: 'follow',
  });
  if (!response.ok) {
    throw new Error(`HTTP ${response.status}`);
  }
  return response.text();
}

// The sheet's tabs: { hello, years: { 2026: gid, ... } }, read from its HTML
// view so a new year's tab is found by itself. Falls back on KNOWN_SHEETS.
export async function discoverSheets() {
  const found = { hello: KNOWN_SHEETS.hello, years: { ...KNOWN_SHEETS.years } };
  try {
    const html = await fetchText(`https://docs.google.com/spreadsheets/d/${sheetId()}/htmlview`);
    const pattern = /name:\s*"([^"]{1,80})",\s*pageUrl:\s*"[^"]*",\s*gid:\s*"(\d{1,12})"/g;
    let match;
    let any = false;
    const years = {};
    while ((match = pattern.exec(html)) !== null) {
      const [, name, gid] = match;
      any = true;
      if (/^\d{4}$/.test(name.trim())) {
        years[Number(name.trim())] = gid;
      } else if (/^hello/i.test(name.trim())) {
        found.hello = gid;
      }
    }
    if (any && Object.keys(years).length > 0) {
      found.years = years;
    }
  } catch (cause) {
    console.warn('[onelink] furcons: could not list the tabs, using the known ones:', or(from(cause, 'message'), cause));
  }
  return found;
}

function csvUrl(gid) {
  return `https://docs.google.com/spreadsheets/d/${sheetId()}/export?format=csv&gid=${encodeURIComponent(gid)}`;
}

// ---------------------------------------------------------------------------
// Saving
// ---------------------------------------------------------------------------

export async function readSyncState() {
  const { data, error } = await database().from(TABLES.settings).select('value, updated_at').eq('key', SYNC_SETTING).maybeSingle();
  if (error) {
    throw error;
  }
  if (!data || !data.value || typeof data.value !== 'object') {
    return null;
  }
  return data.value;
}

async function writeSyncState(value, staffId) {
  const { error } = await database()
    .from(TABLES.settings)
    .upsert({ key: SYNC_SETTING, value, updated_by: or(staffId, null), updated_at: new Date().toISOString() });
  if (error) {
    throw error;
  }
}

async function saveCons(cons, seenAt) {
  for (let index = 0; index < cons.length; index += UPSERT_CHUNK) {
    const chunk = cons.slice(index, index + UPSERT_CHUNK).map((con) => ({ ...con, seen_at: seenAt, gone_at: null, updated_at: seenAt }));
    const { error } = await database().from(TABLES.furcons).upsert(chunk, { onConflict: 'id' });
    if (error) {
      throw error;
    }
  }
}

// Cons of a year tab that read fine but no longer list a con are marked gone,
// not deleted: pages that picked it keep showing it.
async function markGone(year, seenAt) {
  const { error } = await database()
    .from(TABLES.furcons)
    .update({ gone_at: seenAt })
    .eq('year', year)
    .lt('seen_at', seenAt)
    .is('gone_at', null);
  if (error) {
    throw error;
  }
}

// Reads the whole sheet and saves it. trigger: 'cron' or 'admin'; staff: the
// admin who asked ({ id, username }), if any. Returns the new sync state.
// A tab that cannot be read is listed in errors and left as it was; if no
// tab can be read, the last good state is kept and only the error is added.
export async function syncFurcons({ trigger = 'cron', staff = null } = {}) {
  const startedAt = new Date().toISOString();
  const today = todayInSingapore();
  const previous = await readSyncState().catch(() => null);
  const sheets = await discoverSheets();
  const years = Object.keys(sheets.years).map(Number).filter((year) => year >= FIRST_YEAR).sort();

  const tabs = [...years.map((year) => ({ year, gid: sheets.years[year] })), { hello: true, gid: sheets.hello }];
  const results = await Promise.allSettled(tabs.map((tab) => fetchText(csvUrl(tab.gid))));

  const errors = [];
  const counts = {};
  const cons = [];
  let hello = { upcoming: [], ongoing: [] };
  let helloRead = false;
  results.forEach((result, index) => {
    const tab = tabs[index];
    let label = String(tab.year);
    if (tab.hello) {
      label = 'Hello!';
    }
    if (result.status === 'rejected') {
      errors.push({ tab: label, error: String(or(from(result.reason, 'message'), result.reason)).slice(0, 200) });
      return;
    }
    const rows = parseCsv(result.value);
    if (tab.hello) {
      hello = parseHelloSheet(rows);
      helloRead = true;
      return;
    }
    const found = parseYearSheet(rows, tab.year);
    if (found.length === 0) {
      errors.push({ tab: label, error: 'No cons found: the tab may have changed layout' });
      return;
    }
    counts[tab.year] = found.length;
    cons.push(...found);
  });

  const staffId = from(staff, 'id');
  const yearsRead = Object.keys(counts).map(Number);
  if (yearsRead.length === 0 && !helloRead) {
    const failed = {
      ...or(previous, {}),
      lastAttemptAt: startedAt,
      lastError: or(errors.map((entry) => `${entry.tab}: ${entry.error}`).join('; ').slice(0, 500), 'Nothing could be read'),
    };
    await writeSyncState(failed, staffId);
    return failed;
  }

  try {
    await saveCons(cons, startedAt);
    for (const year of yearsRead) {
      await markGone(year, startedAt);
    }
  } catch (cause) {
    // Deployed before migration 019: the sheet was read, but there is nowhere
    // to keep it yet. Said in the admin tab, not thrown.
    if (!missingSchema(cause)) {
      throw cause;
    }
    const failed = { ...or(previous, {}), lastAttemptAt: startedAt, lastError: MIGRATION_MISSING };
    await writeSyncState(failed, staffId);
    return failed;
  }

  // The Hello! lists are matched against every con read now, plus any saved
  // year this run could not read.
  let known = cons;
  if (years.some((year) => !counts[year])) {
    known = cons.concat(await loadFurcons({ includeGone: false }).catch(() => []));
  }
  // The Hello! tab could not be read: the last lists stand.
  let upcoming = from(previous, 'upcoming', []);
  let ongoing = from(previous, 'ongoing', []);
  if (helloRead) {
    upcoming = hello.upcoming.map((entry) => matchHelloEntry(entry, known, today));
    ongoing = hello.ongoing.map((entry) => matchHelloEntry(entry, known, today));
  }
  const state = {
    fetchedAt: new Date().toISOString(),
    lastAttemptAt: startedAt,
    trigger,
    by: from(staff, 'username'),
    today,
    total: cons.length,
    years: counts,
    upcoming,
    ongoing,
    errors,
    lastError: null,
  };
  await writeSyncState(state, staffId);
  forgetCatalogue();
  return state;
}

// ---------------------------------------------------------------------------
// Reading what was saved
// ---------------------------------------------------------------------------

const COLUMNS = 'id, year, name, region, country, status, start_date, end_date, date_text, online, coverage, info, gone_at';
const PAGE = 1000;

// Every saved con, in pages (PostgREST answers at most 1000 rows at a time).
export async function loadFurcons({ includeGone = false } = {}) {
  const all = [];
  for (let from = 0; from < 20_000; from += PAGE) {
    let request = database().from(TABLES.furcons).select(COLUMNS);
    if (!includeGone) {
      request = request.is('gone_at', null);
    }
    const { data, error } = await request.order('id').range(from, from + PAGE - 1);
    if (error) {
      throw error;
    }
    const rows = or(data, []);
    all.push(...rows);
    if (rows.length < PAGE) {
      break;
    }
  }
  return all;
}

// The picker's list, kept per server instance until the sheet is read again:
// version is the sync state's fetchedAt, so a refetch on any instance (or by
// the cron) shows on every instance at once.
let catalogue = null;

export async function furconCatalogue(version = null) {
  if (catalogue && catalogue.version === version) {
    return catalogue.rows;
  }
  const rows = await loadFurcons();
  catalogue = { version, rows };
  return rows;
}

export function forgetCatalogue() {
  catalogue = null;
}

// The cons with these ids, gone or not, for a page's pills.
export async function furconsById(ids) {
  const wanted = [...new Set((ids || []).filter((id) => typeof id === 'string'))];
  if (wanted.length === 0) {
    return [];
  }
  const { data, error } = await database().from(TABLES.furcons).select(COLUMNS).in('id', wanted);
  if (error) {
    throw error;
  }
  return or(data, []);
}

// Over: a con whose last day (or only day) is before today; one with no date
// is over once its year is.
export function furconEnded(con, today) {
  const last = or(con.end_date, con.start_date);
  if (last) {
    return last < today;
  }
  return Number(con.year) < Number(today.slice(0, 4));
}

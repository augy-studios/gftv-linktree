// GET /api/admin/audit?action=&offset=   the audit log, newest first. Admin only.
// action filters by prefix: "mod." for moderation, "login." for owner sign
// ins, "staff." for staff sign ins, and so on.
//
// GET /api/admin/audit?export=1&from=&to=&categories=&format=
//   the entries for an export, oldest first. from and to are ISO times (from
//   inclusive, to exclusive), which the dashboard works out from the dates the
//   admin picked in their own time zone. categories is a comma-separated list
//   of the prefixes below; leaving it out, or naming them all, takes every
//   entry. format (txt or json) is only recorded: the dashboard writes the
//   file. Up to EXPORT_LIMIT entries; truncated says there were more. Each
//   entry adds its id, the page id and slug, and the staff member's name.
//   Never the address or device hashes: those stay on the server. The export
//   itself is logged as staff.audit_exported.

import { route, guard, ok, fail, query } from '../_lib/http.js';
import { database, TABLES } from '../_lib/supabase.js';
import { requireStaff } from '../_lib/staff.js';
import { adminAuditRow } from '../_lib/serialize.js';
import { PAGE_SIZE, offsetOf } from '../_lib/admin.js';
import { audit, limited } from '../_lib/guards.js';

// The categories the dashboard offers, by action prefix.
export const AUDIT_CATEGORIES = Object.freeze(['mod.', 'staff.', 'login.', 'security.', 'recover.', 'page.', 'report.']);
export const EXPORT_LIMIT = 10_000;
// Rows per read: PostgREST serves at most 1,000 at a time.
const BATCH = 1000;
// Ids per .in() lookup, to keep the request address short.
const LOOKUP_CHUNK = 200;

const COLUMNS = 'id, action, details, actor_type, actor_id, page_id, created_at';

// Checks the caller is an admin, then answers with one page of the log or
// with an export.
export default route('admin/audit', async (request, response) => {
  if (guard(request, response, ['GET'])) {
    return;
  }
  const staff = await requireStaff(request, response, { admin: true });
  if (!staff) {
    return;
  }
  if (query(request, 'export') === '1') {
    await exportLog(request, response, staff);
    return;
  }
  await onePage(request, response);
});

// One page of the log (filtered by action prefix when one is given), with the
// staff names behind it.
async function onePage(request, response) {
  const offset = offsetOf(request);
  const prefix = query(request, 'action').replace(/[^a-z_.]/g, '').slice(0, 40);
  let auditQuery = database()
    .from(TABLES.audit)
    .select(COLUMNS, { count: 'exact' })
    .order('created_at', { ascending: false })
    .range(offset, offset + PAGE_SIZE - 1);
  if (prefix) {
    auditQuery = auditQuery.like('action', `${prefix}%`);
  }
  const { data, error, count } = await auditQuery;
  if (error) {
    throw error;
  }
  let rows = [];
  if (data) {
    rows = data;
  }
  const names = await staffNames(rows);

  let total = 0;
  if (count !== null && count !== undefined) {
    total = count;
  }
  ok(response, {
    total,
    offset,
    pageSize: PAGE_SIZE,
    entries: rows.map((row) => {
      let actorName = names[row.actor_id];
      if (actorName === null || actorName === undefined) {
        actorName = null;
      }
      return { ...adminAuditRow(row), actorName };
    }),
  });
}

// An ISO time from the query, as a Date, or null when it is missing or not a
// time.
function timeParameter(request, name) {
  const value = query(request, name).slice(0, 40);
  if (!value) {
    return null;
  }
  const time = new Date(value);
  if (Number.isNaN(time.getTime())) {
    return null;
  }
  return time;
}

// The categories asked for, in the order offered. Unknown names are dropped.
function categoriesParameter(request) {
  const asked = query(request, 'categories').slice(0, 200).split(',').map((part) => part.trim());
  return AUDIT_CATEGORIES.filter((category) => asked.includes(category));
}

// Reads the entries in range, oldest first, in batches, stopping at
// EXPORT_LIMIT. Ordered by id too, so batches never skip or repeat a row that
// shares its time with another.
async function readRange({ from, to, categories }) {
  const rows = [];
  let truncated = false;
  while (rows.length < EXPORT_LIMIT + 1) {
    const start = rows.length;
    const end = Math.min(start + BATCH, EXPORT_LIMIT + 1) - 1;
    let batchQuery = database()
      .from(TABLES.audit)
      .select(COLUMNS)
      .gte('created_at', from.toISOString())
      .lt('created_at', to.toISOString());
    // Every category means every entry, whatever its prefix.
    if (categories.length < AUDIT_CATEGORIES.length) {
      batchQuery = batchQuery.or(categories.map((category) => `action.like.${category}%`).join(','));
    }
    const { data, error } = await batchQuery
      .order('created_at', { ascending: true })
      .order('id', { ascending: true })
      .range(start, end);
    if (error) {
      throw error;
    }
    let batch = [];
    if (data) {
      batch = data;
    }
    rows.push(...batch);
    if (batch.length < end - start + 1) {
      break;
    }
  }
  if (rows.length > EXPORT_LIMIT) {
    rows.length = EXPORT_LIMIT;
    truncated = true;
  }
  return { rows, truncated };
}

// The export: checks the range and categories, reads the entries, adds page
// slugs and staff names, logs the export, then answers with the entries.
async function exportLog(request, response, staff) {
  if (await limited(request, response, 'auditExport', [`staff:${staff.user.id}`])) {
    return;
  }
  const from = timeParameter(request, 'from');
  const to = timeParameter(request, 'to');
  if (!from || !to || to <= from) {
    fail(response, 400, 'bad_range');
    return;
  }
  const categories = categoriesParameter(request);
  if (categories.length === 0) {
    fail(response, 400, 'no_categories');
    return;
  }
  let format = 'txt';
  if (query(request, 'format') === 'json') {
    format = 'json';
  }

  const { rows, truncated } = await readRange({ from, to, categories });

  const [names, slugs] = await Promise.all([staffNames(rows), pageSlugs(rows)]);

  await audit(request, {
    action: 'staff.audit_exported',
    actorType: 'staff',
    actorId: staff.user.id,
    details: { from: from.toISOString(), to: to.toISOString(), categories, format, entries: rows.length, truncated },
  });

  ok(response, {
    from: from.toISOString(),
    to: to.toISOString(),
    categories,
    limit: EXPORT_LIMIT,
    truncated,
    entries: rows.map((row) => exportRow(row, names, slugs)),
  });
}

// One exported entry: what the dashboard shows, plus the ids and names.
function exportRow(row, names, slugs) {
  let details = {};
  if (row.details !== null && row.details !== undefined) {
    details = row.details;
  }
  return {
    id: row.id,
    createdAt: row.created_at,
    action: row.action,
    actorType: row.actor_type,
    actorId: orNull(row.actor_id),
    actorName: orNull(names[row.actor_id]),
    pageId: orNull(row.page_id),
    pageSlug: orNull(slugs[row.page_id]),
    details,
  };
}

function orNull(value) {
  if (value === undefined || value === null || value === '') {
    return null;
  }
  return value;
}

// Looks up one column for a set of ids, a chunk at a time. Returns id -> value.
async function lookup(table, column, ids) {
  const found = {};
  for (let index = 0; index < ids.length; index += LOOKUP_CHUNK) {
    const chunk = ids.slice(index, index + LOOKUP_CHUNK);
    const { data, error } = await database().from(table).select(`id, ${column}`).in('id', chunk);
    if (error) {
      throw error;
    }
    let rows = [];
    if (data) {
      rows = data;
    }
    for (const row of rows) {
      found[row.id] = row[column];
    }
  }
  return found;
}

// Staff names for the staff actors among the rows, so the log reads as people
// rather than ids. Usernames only, never emails.
function staffNames(rows) {
  const staffRows = rows.filter((row) => {
    if (row.actor_type === 'staff' && row.actor_id) {
      return true;
    }
    return false;
  });
  const staffIds = [...new Set(staffRows.map((row) => row.actor_id))];
  return lookup(TABLES.staffUsers, 'username', staffIds);
}

// The current slug of each page the rows name. A deleted page has none.
function pageSlugs(rows) {
  const pageIds = [...new Set(rows.filter((row) => row.page_id).map((row) => row.page_id))];
  return lookup(TABLES.pages, 'slug', pageIds);
}

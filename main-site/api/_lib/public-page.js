// Loading a page the way a visitor sees it. Shared by the JSON route and the
// server-rendered /<slug> route.

import { database, TABLES } from './supabase.js';
import { normaliseSlug, isDormant } from './validate.js';
import { blockLists } from './guards.js';
import { publicPage } from './serialize.js';
import { slugMovedTo } from './slug-changes.js';
import { furconsById } from './furcons.js';
import { missingSchema } from './link-cap.js';

const PAGE_COLUMNS = 'id, slug, display_name, bio, avatar_path, status, redirect_url, last_sign_in_at, needs_review, reviewed_at, quarantined_at, team_verified_at, team_role';
// From migration 019. Until it is run, pages load without them: no con pills.
const FURCON_COLUMNS = 'attending_furcons, show_attended';

async function readPage(slug) {
  const first = await database().from(TABLES.pages).select(`${PAGE_COLUMNS}, ${FURCON_COLUMNS}`).eq('slug', slug).maybeSingle();
  if (!missingSchema(first.error)) {
    return first;
  }
  return database().from(TABLES.pages).select(PAGE_COLUMNS).eq('slug', slug).maybeSingle();
}

// { state: "active", page } | { state: "banned" | "dormant" | "review", slug }
// | { state: "moved", slug } | { state: "missing" }. Moved: slug is a name
// the page was renamed away from, still held for it, and slug in the answer
// is its name now. Dormant: live, but the owner has not signed in for
// a year, so it is not shown until they do. Review: its name is on the staff
// review list and nobody has approved it yet.
export async function loadPublicPage(slugInput) {
  const slug = normaliseSlug(slugInput);
  if (!/^[a-z0-9-]{2,32}$/.test(slug)) {
    return { state: 'missing' };
  }

  const { data: page, error } = await readPage(slug);
  if (error) {
    throw error;
  }
  if (!page) {
    // Perhaps an old name, still held for the page that had it.
    const movedTo = await slugMovedTo(slug);
    if (movedTo) {
      return { state: 'moved', slug: movedTo };
    }
    return { state: 'missing' };
  }
  if (page.status === 'pending') {
    return { state: 'missing' };
  }
  if (page.status === 'banned') {
    return { state: 'banned', slug: page.slug };
  }
  // Quarantined pages read the same as ones awaiting approval: being checked.
  if ((page.needs_review && !page.reviewed_at) || page.quarantined_at) {
    return { state: 'review', slug: page.slug };
  }
  if (isDormant(page.last_sign_in_at)) {
    return { state: 'dormant', slug: page.slug };
  }

  const [{ data: links, error: linkError }, blocked, cons] = await Promise.all([
    database()
      .from(TABLES.links)
      .select('id, title, url, icon, order_index, is_active, removed_at')
      .eq('page_id', page.id)
      .eq('is_active', true)
      .is('removed_at', null),
    blockLists(),
    attendingCons(page),
  ]);
  if (linkError) {
    throw linkError;
  }
  // Yesterday in UTC: a con is only left out as over once it is over everywhere.
  const today = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
  return { state: 'active', page: publicPage(page, links, blocked, cons, today) };
}

// The cons the page picked. A failure to read them costs the page its pills,
// never the page itself.
async function attendingCons(page) {
  if (!Array.isArray(page.attending_furcons) || page.attending_furcons.length === 0) {
    return [];
  }
  try {
    return await furconsById(page.attending_furcons);
  } catch (cause) {
    let detail = cause;
    if (cause && cause.message) {
      detail = cause.message;
    }
    console.error('[onelink] attending cons:', detail);
    return [];
  }
}

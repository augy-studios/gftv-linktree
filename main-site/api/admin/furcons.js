// GET  /api/admin/furcons   when GFTV FURST was last read, and what it found
// POST /api/admin/furcons   read it again now: { action: "refetch" }
//
// Admins only. The site reads GFTV FURST, GFTV's furry convention status
// tracker, once a day by itself (api/cron/furcons.js); this is for when the
// sheet has just changed and the site should catch up straight away. A
// refetch within REFETCH_COOLDOWN_MS of the last one answers the last one.

import { route, guard, readJson, ok, fail } from '../_lib/http.js';
import { requireStaff } from '../_lib/staff.js';
import { limited, audit } from '../_lib/guards.js';
import { readSyncState, syncFurcons, sheetUrl, REFETCH_COOLDOWN_MS } from '../_lib/furcons.js';
import { or, from } from '../_lib/values.js';

// What the dashboard shows: the sync state, less the long lists.
function summary(state) {
  return {
    fetchedAt: from(state, 'fetchedAt'),
    lastAttemptAt: from(state, 'lastAttemptAt'),
    trigger: from(state, 'trigger'),
    by: from(state, 'by'),
    total: from(state, 'total', 0),
    years: from(state, 'years', {}),
    upcoming: from(state, 'upcoming', []).length,
    ongoing: from(state, 'ongoing', []).length,
    errors: from(state, 'errors', []),
    lastError: from(state, 'lastError'),
    sheetUrl: sheetUrl(),
  };
}

export default route('admin/furcons', async (request, response) => {
  if (guard(request, response, ['GET', 'POST'])) {
    return;
  }
  const staff = await requireStaff(request, response, { admin: true });
  if (!staff) {
    return;
  }
  if (request.method === 'GET') {
    return ok(response, { sync: summary(await readSyncState()) });
  }

  const body = await readJson(request, response);
  if (!body) {
    return;
  }
  if (body.action !== 'refetch') {
    return fail(response, 400, 'bad_request');
  }
  if (await limited(request, response, 'staffWrite', [`staff:${staff.user.id}`])) {
    return;
  }
  const previous = await readSyncState();
  let last = 0;
  if (previous && previous.lastAttemptAt) {
    last = Date.parse(previous.lastAttemptAt);
  }
  if (last && Date.now() - last < REFETCH_COOLDOWN_MS) {
    return ok(response, { sync: summary(previous), recent: true });
  }
  const state = await syncFurcons({ trigger: 'admin', staff: { id: staff.user.id, username: staff.user.username } });
  await audit(request, {
    action: 'mod.furcons_refetched',
    actorType: 'staff',
    actorId: staff.user.id,
    details: { total: or(state.total, 0), errors: from(state, 'errors', []).length, failed: Boolean(state.lastError) },
  });
  ok(response, { sync: summary(state) });
});

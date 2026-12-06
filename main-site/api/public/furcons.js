// GET /api/public/furcons             every con, for the editor's picker
// GET /api/public/furcons?view=week   the cons happening now and in the next
//                                     seven days, for the home page
//
// From GFTV FURST, GFTV's furry convention status tracker, as the site last
// read it (api/_lib/furcons.js; daily, or when an admin refetches). Cached at
// the edge for a few minutes: the sheet itself changes at most a few times a
// day.

import { route, guard, ok, fail, query } from '../_lib/http.js';
import { publicFurcon } from '../_lib/serialize.js';
import { furconCatalogue, readSyncState, sheetUrl } from '../_lib/furcons.js';
import { from } from '../_lib/values.js';
import { missingSchema } from '../_lib/link-cap.js';

// A Hello! entry as the home page shows it.
function weekEntry(entry) {
  return {
    id: from(entry, 'id'),
    name: String(from(entry, 'name', '')),
    region: String(from(entry, 'region', '')),
    country: from(entry, 'country'),
    when: String(from(entry, 'when', '')),
    date: from(entry, 'date'),
    start: from(entry, 'start'),
    end: from(entry, 'end'),
    status: String(from(entry, 'status', '')),
    coverage: from(entry, 'coverage'),
    online: from(entry, 'online'),
    info: from(entry, 'info'),
  };
}

export default route('public/furcons', async (request, response) => {
  if (guard(request, response, ['GET'])) {
    return;
  }
  response.setHeader('Cache-Control', 'public, max-age=300, s-maxage=600, stale-while-revalidate=86400');
  const state = await readSyncState();
  const fetchedAt = from(state, 'fetchedAt');
  if (query(request, 'view') === 'week') {
    return ok(response, {
      fetchedAt,
      sheetUrl: sheetUrl(),
      ongoing: from(state, 'ongoing', []).map(weekEntry),
      upcoming: from(state, 'upcoming', []).map(weekEntry),
    });
  }
  let cons;
  try {
    cons = await furconCatalogue();
  } catch (cause) {
    // Deployed before migration 019: no list yet, and nothing to cache.
    if (missingSchema(cause)) {
      response.setHeader('Cache-Control', 'no-store');
      return fail(response, 503, 'furcons_unavailable');
    }
    throw cause;
  }
  ok(response, { fetchedAt, sheetUrl: sheetUrl(), cons: cons.map(publicFurcon) });
});

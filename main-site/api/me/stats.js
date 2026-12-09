// GET /api/me/stats?days=7|30|90
//
// The signed-in owner's insights over the last 7, 30 or 90 Singapore days:
//
//   totals     { visits, clicks }
//   daily      [{ day, visits, clicks }], one entry per day, oldest first,
//              zeros included so a chart has no gaps
//   countries  [{ key, hits }]  top ten, XX for unknown
//   devices    [{ key, hits }]  mobile, tablet, desktop
//   referrers  [{ key, hits }]  top ten sites, '' for direct
//
// Clicks per link, all time, are on the links themselves (/api/me/page).

import { route, guard, ok, query } from '../_lib/http.js';
import { limited } from '../_lib/guards.js';
import { requireOwner } from '../_lib/session.js';
import { periodOf, dayList, pageInsights } from '../_lib/page-insights.js';

export { singaporeDay } from '../_lib/page-insights.js';

// Signs the owner in and applies the read rate limit, then answers with the
// page's insights for the period (30 days unless 7 or 90 is asked for).
export default route('me/stats', async (request, response) => {
  if (guard(request, response, ['GET'])) {
    return;
  }
  const owner = await requireOwner(request, response);
  if (!owner) {
    return;
  }
  if (await limited(request, response, 'ownerRead', [`page:${owner.page.id}`])) {
    return;
  }

  const days = periodOf(query(request, 'days'));
  ok(response, { days, ...(await pageInsights(owner.page.id, dayList(days))) });
});

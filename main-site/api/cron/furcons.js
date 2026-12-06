// GET /api/cron/furcons, run daily by Vercel Cron (vercel.json).
// Vercel sends Authorization: Bearer $CRON_SECRET; anything else is refused.
//
// Reads GFTV FURST again (api/_lib/furcons.js): every year tab's cons, and
// the Hello! tab's cons happening now and in the next seven days. Admins can
// run the same thing at any time from the dashboard (api/admin/furcons.js).

import { route, send } from '../_lib/http.js';
import { optionalEnv } from '../_lib/env.js';
import { safeEqual } from '../_lib/crypto.js';
import { syncFurcons } from '../_lib/furcons.js';
import { or } from '../_lib/values.js';

export default route('cron/furcons', async (request, response) => {
  const secret = optionalEnv('CRON_SECRET');
  const given = String(or(request.headers.authorization, ''));
  if (!secret || !safeEqual(given, `Bearer ${secret}`)) {
    return send(response, 401, { ok: false });
  }
  const state = await syncFurcons({ trigger: 'cron' });
  console.log('[onelink] furcons:', JSON.stringify({ total: state.total, years: state.years, upcoming: or(state.upcoming, []).length, errors: state.errors, lastError: state.lastError }));
  send(response, 200, { ok: !state.lastError, total: state.total, years: state.years, errors: state.errors, lastError: state.lastError });
});

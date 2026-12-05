// Rate limits for the email routes, counted in Postgres
// (<prefix>_email_rate_hit), since serverless functions keep no memory
// between requests. Each limit is counted per connection (a salted hash of
// the address) and per subject (an account, a flow). If the project
// already has a limiter with the same behaviour, use it here instead.
//
// A limiter that fails lets the request through and logs it: a broken
// limiter must not lock everybody out of signing in.

import { database } from './db.js';
import { RPC, APP_TAG, optionalEnv, logTag } from './config.js';
import { sha256 } from './crypto.js';
import { clientIp, fail, errorDetail } from './http.js';

// [allowed hits, window in seconds]
export const LIMITS = Object.freeze({
  // Three emails per account (and per connection) in 15 minutes. With the
  // free plan's 100 a day shared by every GFTV project, this is what keeps
  // one person from eating the day's quota.
  emailSend: [3, 900],
  // Typed codes and followed links.
  codeCheck: [10, 900],
  // The password asked for again before adding or removing the address.
  reauth: [8, 900],
  // Looking a name up to reset its password.
  resetLookup: [10, 900],
});

function hashIp(ipAddress) {
  return sha256(`${optionalEnv('IP_HASH_SALT', APP_TAG)}:${ipAddress}`);
}

// True after answering 429 rate_limited; the route stops.
export async function limited(request, response, name, subjects = []) {
  const [allowedHits, windowSeconds] = LIMITS[name];
  const buckets = [`${name}:ip:${hashIp(clientIp(request))}`, ...subjects.map((subject) => `${name}:${subject}`)];
  try {
    for (const bucket of buckets) {
      const { data: hits, error } = await database().rpc(RPC.rateHit, { p_bucket: bucket, p_window_seconds: windowSeconds });
      if (error) {
        throw error;
      }
      if (Number(hits) > allowedHits) {
        response.setHeader('Retry-After', String(windowSeconds));
        fail(response, 429, 'rate_limited');
        return true;
      }
    }
  } catch (cause) {
    console.error(`${logTag()} email rate limiter:`, errorDetail(cause));
  }
  return false;
}

// Everything a project sets when it adopts docs/email-verification.md, and
// the environment variables the email files read. Change the lines marked
// CHANGE; leave the rest alone.

// CHANGE: this project's table prefix, the same one its other tables use
// (HelloEvents uses "gftvevents_"). It must match the prefix used in the
// migration.
const PREFIX = 'gftvonelink_';

// CHANGE: a short lowercase tag for log lines and the browser cookie's name.
export const APP_TAG = 'onelink';

// CHANGE (only if this project's pages live elsewhere): where each email's
// link lands. The sign-in and reset links carry the token after "#", so it
// never reaches a server log; the account page reads its token from the
// query string. OneLink's account page is the editor, /edit.
export const LINK_PATHS = Object.freeze({
  'sign-in': (token) => `/login#email=${token}`,
  reset: (token) => `/reset#email=${token}`,
  confirm: (token) => `/edit?emailConfirm=${token}`,
});

// CHANGE (optional): the colour of the button inside each email. Mail
// clients ignore CSS variables, so it is a plain hex value. OneLink's
// --brand-dark, the fill of its primary buttons.
export const EMAIL_BUTTON_COLOUR = '#4a6a8a';

export const TABLES = Object.freeze({
  confirmed: `${PREFIX}email_confirmed`,
  codes: `${PREFIX}email_codes`,
  // OneLink's own rate-limit table and function (migration 001), which
  // behave as the spec's do, so the email limits share them. The daily
  // cron (api/cron/cleanup.js) already sweeps the table.
  rateLimits: `${PREFIX}rate_limits`,
  // Shared by every GFTV project on the same Supabase project: one Resend
  // account, one quota, one row. Never prefixed.
  quota: 'gftv_email_quota',
});

export const RPC = Object.freeze({
  rateHit: `${PREFIX}rate_hit`,
  quotaRecord: 'gftv_email_quota_record',
});

// Each emailed code and link lasts this long; five wrong codes end it.
export const CODE_MINUTES = 10;
export const CODE_ATTEMPTS = 5;

// The browser that asked for a sign-in or reset email holds a random value
// in this cookie; only that browser can use the email's link.
export const BROWSER_COOKIE = `__Host-${APP_TAG}_email_browser`;
export const BROWSER_COOKIE_SECONDS = 30 * 60;

export function optionalEnv(name, fallback = '') {
  const value = process.env[name];
  if (typeof value === 'string' && value.trim() !== '') {
    return value.trim();
  }
  return fallback;
}

export function requiredEnv(name) {
  const value = optionalEnv(name);
  if (value === '') {
    throw new Error(`missing environment variable ${name}`);
  }
  return value;
}

// The public origin, with no trailing slash: SITE_URL, or Vercel's
// production hostname when SITE_URL is not set.
export function siteUrl() {
  let url = optionalEnv('SITE_URL');
  if (url === '' && optionalEnv('VERCEL_PROJECT_PRODUCTION_URL') !== '') {
    url = `https://${optionalEnv('VERCEL_PROJECT_PRODUCTION_URL')}`;
  }
  if (url === '') {
    throw new Error('missing environment variable SITE_URL');
  }
  return url.replace(/\/+$/, '');
}

export function siteOrigin() {
  return new URL(siteUrl()).origin;
}

export function siteHost() {
  return new URL(siteUrl()).host;
}

// The sender's display name ("GFTV Tickets" from
// "GFTV Tickets <tickets@noreply.globalfurry.tv>"), used in the emails'
// words and footer. The site's hostname when EMAIL_FROM has no name.
export function appName() {
  const from = optionalEnv('EMAIL_FROM');
  const match = /^\s*"?([^"<]+?)"?\s*</.exec(from);
  if (match) {
    return match[1].trim();
  }
  return siteHost();
}

export function logTag() {
  return `[${APP_TAG}]`;
}

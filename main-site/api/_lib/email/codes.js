// Confirmed addresses, and the codes and links emailed to them.
//
// An account first confirms its address (a code or a link emailed to it).
// Only that exact address counts: when the account's email changes, the
// confirmation stops holding. Sign-in codes and reset codes go only to a
// confirmed address.
//
// Each email carries a six-digit code and a link, kept as one row in
// <prefix>_email_codes (scrypt of the code, SHA-256 of the link's token),
// both expiring after CODE_MINUTES, five wrong codes ending it. One live
// row per account and purpose: sending again replaces it.
//
//   code  works anywhere it is typed, for the flow it was sent for.
//   link  for sign-in and reset, works only in the browser that asked for
//         the email: that browser holds a random value in an HttpOnly
//         cookie, and the row its SHA-256. A link opened elsewhere,
//         forwarded, or fetched by a mail scanner does nothing; opening it
//         only shows a page, which then asks with a POST. For confirming an
//         address, the link needs no cookie: it needs the signed-in session
//         of the same account.
//
// flow: the caller's own reference for what the code belongs to (a sign-in
// challenge's id, a reset flow's token). Only its SHA-256 is stored, and a
// code is accepted only with the same flow.
//
// An account, everywhere in these files: { id, email, username, locale },
// email lowercased (host.js builds it).

import { database } from './db.js';
import { TABLES, CODE_MINUTES, CODE_ATTEMPTS, BROWSER_COOKIE, BROWSER_COOKIE_SECONDS, LINK_PATHS, siteUrl } from './config.js';
import { randomDigits, randomToken, safeEqual, sha256, hashCode, codeMatches } from './crypto.js';
import { readCookie, setCookie, fail } from './http.js';
import { emailConfigured, sendEmail, codeEmail } from './send.js';
import { EMAIL_KINDS, EmailQuotaError, emailQuotaState } from './quota.js';

const TOKEN = /^[A-Za-z0-9_-]{32,64}$/;
const CODE_COLUMNS = 'id, user_id, purpose, address, flow_hash, code_hash, link_hash, browser_hash, attempts, verified_at, expires_at';

export { EMAIL_KINDS, EmailQuotaError };

// ---------------------------------------------------------------------------
// Confirmed addresses
// ---------------------------------------------------------------------------

export function normaliseEmail(address) {
  if (typeof address !== 'string') {
    return null;
  }
  const trimmed = address.trim().toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(trimmed) || trimmed.length > 254) {
    return null;
  }
  return trimmed;
}

// The address the account confirmed, while it is still the account's
// email; otherwise null.
export async function confirmedEmail(account) {
  if (!account) {
    return null;
  }
  const current = normaliseEmail(account.email);
  if (!current) {
    return null;
  }
  const { data, error } = await database().from(TABLES.confirmed).select('email').eq('user_id', account.id).maybeSingle();
  if (error) {
    throw error;
  }
  if (!data || normaliseEmail(data.email) !== current) {
    return null;
  }
  return current;
}

// Whether email can be used for this account now: sending is set up and
// its address is confirmed.
export async function emailUsable(account) {
  if (!emailConfigured()) {
    return false;
  }
  return Boolean(await confirmedEmail(account));
}

export async function saveConfirmedEmail(account, address) {
  const { error } = await database()
    .from(TABLES.confirmed)
    .upsert({ user_id: account.id, email: address, confirmed_at: new Date().toISOString() }, { onConflict: 'user_id' });
  if (error) {
    throw error;
  }
}

export async function removeConfirmedEmail(userId) {
  const { error } = await database().from(TABLES.confirmed).delete().eq('user_id', userId);
  if (error) {
    throw error;
  }
}

// "otter@example.com" as "o***r@example.com". Pages never show the whole
// address.
export function maskEmail(address) {
  if (typeof address !== 'string' || !address.includes('@')) {
    return null;
  }
  const at = address.lastIndexOf('@');
  const name = address.slice(0, at);
  const domain = address.slice(at + 1);
  if (name.length <= 2) {
    return `${name.charAt(0)}***@${domain}`;
  }
  return `${name.charAt(0)}***${name.charAt(name.length - 1)}@${domain}`;
}

// ---------------------------------------------------------------------------
// The browser that asked
// ---------------------------------------------------------------------------

// This browser's random value, made and set if it has none yet (a browser
// that has one keeps it, so its sign-in and reset links both work).
function browserValue(request, response) {
  let value = readCookie(request, BROWSER_COOKIE);
  if (!TOKEN.test(value)) {
    value = randomToken(32);
  }
  setCookie(response, BROWSER_COOKIE, value, BROWSER_COOKIE_SECONDS);
  return value;
}

export function sameBrowser(request, row) {
  const value = readCookie(request, BROWSER_COOKIE);
  if (!TOKEN.test(value) || !row.browser_hash) {
    return false;
  }
  return safeEqual(sha256(value), row.browser_hash);
}

// ---------------------------------------------------------------------------
// Codes and links
// ---------------------------------------------------------------------------

// Reset codes keep the last of the day's quota; the rest are ordinary.
export function emailKindFor(purpose) {
  if (purpose === 'reset') {
    return EMAIL_KINDS.reserved;
  }
  return EMAIL_KINDS.ordinary;
}

function live(row, now = Date.now()) {
  if (!row) {
    return false;
  }
  if (row.attempts >= CODE_ATTEMPTS) {
    return false;
  }
  return new Date(row.expires_at).getTime() > now;
}

async function deleteRow(id) {
  const { error } = await database().from(TABLES.codes).delete().eq('id', id);
  if (error) {
    throw error;
  }
}

export async function deleteEmailCode(row) {
  await deleteRow(row.id);
}

async function updateRow(row, fields) {
  const { error } = await database().from(TABLES.codes).update(fields).eq('id', row.id);
  if (error) {
    throw error;
  }
}

async function countWrongTry(row) {
  await updateRow(row, { attempts: row.attempts + 1 });
}

// The live row for a purpose, found by flow or by account, or null. A dead
// row (expired, out of tries) is deleted on sight.
async function findRow(purpose, { flow = null, userId = null }) {
  let lookup = database().from(TABLES.codes).select(CODE_COLUMNS).eq('purpose', purpose);
  if (flow !== null) {
    if (typeof flow !== 'string' || flow.length < 8 || flow.length > 200) {
      return null;
    }
    lookup = lookup.eq('flow_hash', sha256(flow));
  } else if (userId !== null) {
    lookup = lookup.eq('user_id', userId);
  } else {
    return null;
  }
  const { data, error } = await lookup.maybeSingle();
  if (error) {
    throw error;
  }
  if (data && !live(data)) {
    await deleteRow(data.id);
    return null;
  }
  return data;
}

// Emails a fresh code and link, replacing any earlier one for this account
// and purpose. purpose: "sign-in", "reset" or "confirm". flow: required for
// sign-in and reset, none for confirm. Throws when the email could not be
// sent (and leaves no live code): EmailQuotaError when the quota is
// reached (answer with quotaFailure), otherwise answer email_send_failed.
export async function sendEmailCode({ request, response, purpose, account, address, flow = null }) {
  if (purpose !== 'confirm' && (typeof flow !== 'string' || flow.length < 8)) {
    throw new Error(`a ${purpose} code needs a flow`);
  }
  const code = randomDigits();
  const token = randomToken(32);
  let flowHash = null;
  if (flow !== null) {
    flowHash = sha256(flow);
  }
  let browserHash = null;
  if (purpose !== 'confirm') {
    browserHash = sha256(browserValue(request, response));
  }
  const row = {
    user_id: account.id,
    purpose,
    address,
    flow_hash: flowHash,
    code_hash: await hashCode(code),
    link_hash: sha256(token),
    browser_hash: browserHash,
    attempts: 0,
    verified_at: null,
    expires_at: new Date(Date.now() + CODE_MINUTES * 60_000).toISOString(),
  };
  const { data, error } = await database().from(TABLES.codes).upsert(row, { onConflict: 'user_id,purpose' }).select('id').single();
  if (error) {
    throw error;
  }
  const link = `${siteUrl()}${LINK_PATHS[purpose](token)}`;
  try {
    await sendEmail({
      to: address,
      kind: emailKindFor(purpose),
      ...codeEmail({ purpose, username: account.username, code, link, minutes: CODE_MINUTES, locale: account.locale }),
    });
  } catch (cause) {
    await deleteRow(data.id);
    throw cause;
  }
}

function digitsOf(typed) {
  if (typed === null || typed === undefined) {
    return '';
  }
  return String(typed).replace(/\D/g, '');
}

// The live row when typed is its code, otherwise null. A wrong code counts
// a try. Give flow (sign-in, reset) or userId (confirm). Nothing is deleted:
// the caller deletes the row once the step it guards is done.
export async function checkEmailCode({ purpose, flow = null, userId = null, typed }) {
  const row = await findRow(purpose, { flow, userId });
  if (!row) {
    return null;
  }
  const digits = digitsOf(typed);
  if (digits.length !== 6 || !(await codeMatches(digits, row.code_hash))) {
    await countWrongTry(row);
    return null;
  }
  return row;
}

// A link token as a page sends it back, or null when it cannot be one.
export function linkToken(value) {
  if (typeof value !== 'string' || !TOKEN.test(value)) {
    return null;
  }
  return value;
}

// The emailed link, sent back by the page it landed on. -> { row } with the
// row now marked verified and the link spent, or { error } with
// "email_link_expired" or "email_link_other_browser" (which counts a try).
// For sign-in and reset the request must come from the browser that asked.
export async function useEmailLink({ request, purpose, token }) {
  const link = linkToken(token);
  if (!link) {
    return { error: 'email_link_expired' };
  }
  const { data, error } = await database()
    .from(TABLES.codes)
    .select(CODE_COLUMNS)
    .eq('purpose', purpose)
    .eq('link_hash', sha256(link))
    .maybeSingle();
  if (error) {
    throw error;
  }
  if (!live(data)) {
    return { error: 'email_link_expired' };
  }
  if (purpose !== 'confirm' && !sameBrowser(request, data)) {
    await countWrongTry(data);
    return { error: 'email_link_other_browser' };
  }
  const verifiedAt = new Date().toISOString();
  await updateRow(data, { verified_at: verifiedAt, link_hash: null });
  return { row: { ...data, verified_at: verifiedAt, link_hash: null } };
}

// The live row for a flow once its email is proven: the link was followed,
// or the code was right (which also marks it verified). Otherwise null.
export async function proveEmail({ purpose, flow, typed }) {
  const found = await findRow(purpose, { flow });
  if (found && found.verified_at) {
    return found;
  }
  if (typed === undefined || typed === null || typed === '') {
    return null;
  }
  const row = await checkEmailCode({ purpose, flow, typed });
  if (!row) {
    return null;
  }
  const verifiedAt = new Date().toISOString();
  await updateRow(row, { verified_at: verifiedAt });
  return { ...row, verified_at: verifiedAt };
}

// Gives a row a new flow token (the old one stops working) and returns it.
// For a reset whose link was followed in a new tab: that tab carries on.
export async function renewFlow(row) {
  const flow = randomToken(32);
  await updateRow(row, { flow_hash: sha256(flow) });
  return flow;
}

// Counts a wrong try against a flow's row (a wrong second factor at the
// end of a reset, say), so five of anything end it.
export async function failFlowTry(row) {
  await countWrongTry(row);
}

// ---------------------------------------------------------------------------
// What pages are told
// ---------------------------------------------------------------------------

// { resting, until } for one kind of email, so a page can grey out its
// button. Never resting when email is off.
export async function emailQuotaView(kind) {
  if (!emailConfigured()) {
    return { resting: false, until: null };
  }
  return emailQuotaState(kind);
}

// Answers 503 email_quota_reached, with until, when cause is the quota;
// returns whether it did.
export function quotaFailure(response, cause) {
  if (!(cause instanceof EmailQuotaError)) {
    return false;
  }
  fail(response, 503, 'email_quota_reached', { until: cause.until });
  return true;
}

// Every code row an account has, live or not: for an account that takes
// its address off (OneLink's "clear"), so no code stays on its way to it.
export async function forgetEmailCodes(userId) {
  const { error } = await database().from(TABLES.codes).delete().eq('user_id', userId);
  if (error) {
    throw error;
  }
}

// Expired rows, for a daily clean-up. Live rows are never touched.
export async function sweepEmailCodes() {
  const { error } = await database().from(TABLES.codes).delete().lt('expires_at', new Date().toISOString());
  if (error) {
    throw error;
  }
}

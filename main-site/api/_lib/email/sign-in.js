// Email as a backup sign-in step, for a project whose sign-in already has
// a second step (an authenticator app, a passkey, Telegram). These helpers
// are called from the project's own sign-in route; nothing here creates a
// sign-in challenge or a session by itself.
//
// Email is never enough to turn 2FA on: an account whose only "factor"
// would be email has no 2FA. Once 2FA is on, email is accepted as the
// second step, as Telegram is: offer it when emailUsable(account).
//
// flow: the sign-in challenge's own reference (its id, or the token the
// page holds), so a code only works for the sign-in it was sent for.

import { errorDetail, fail, ok } from './http.js';
import { limited } from './limits.js';
import { host } from './host.js';
import { logTag } from './config.js';
import { emailConfigured } from './send.js';
import { sha256 } from './crypto.js';
import {
  EMAIL_KINDS,
  confirmedEmail,
  emailUsable,
  sendEmailCode,
  checkEmailCode,
  useEmailLink,
  deleteEmailCode,
  emailQuotaView,
  quotaFailure,
} from './codes.js';

// What the sign-in step's answer says about email, next to the project's
// other methods: { email, emailQuota }. email: offer it. emailQuota:
// { resting, until }, to grey out "Email me a code".
export async function emailSignInOffer(account) {
  const email = await emailUsable(account);
  let emailQuota = { resting: false, until: null };
  if (email) {
    emailQuota = await emailQuotaView(EMAIL_KINDS.ordinary);
  }
  return { email, emailQuota };
}

// "Email me a code" on the sign-in step: answers { sent: true } or an
// error (email_off, email_not_confirmed, rate_limited,
// email_quota_reached, email_send_failed).
export async function sendSignInEmail(request, response, { account, flow }) {
  if (!emailConfigured()) {
    return fail(response, 400, 'email_off');
  }
  const address = await confirmedEmail(account);
  if (!address) {
    return fail(response, 400, 'email_not_confirmed');
  }
  if (await limited(request, response, 'emailSend', [`u:${account.id}`])) {
    return;
  }
  try {
    await sendEmailCode({ request, response, purpose: 'sign-in', account, address, flow });
  } catch (cause) {
    if (quotaFailure(response, cause)) {
      return;
    }
    console.error(`${logTag()} sign-in email:`, errorDetail(cause));
    return fail(response, 502, 'email_send_failed');
  }
  return ok(response, { sent: true });
}

// Whether typed is the code emailed for this sign-in. When it is, the code
// is spent; the caller then signs the account in as it does for its other
// second steps. A wrong code counts a try on the code as well.
export async function signInCodeRight({ account, flow, typed }) {
  if (!(await emailUsable(account))) {
    return false;
  }
  const row = await checkEmailCode({ purpose: 'sign-in', flow, typed });
  if (!row || row.user_id !== account.id) {
    return false;
  }
  await deleteEmailCode(row);
  return true;
}

// The emailed sign-in link, sent back from /login#email=<token> by the
// page it landed on. Signs that browser in (host.signIn) and answers
// { ok: true }, or answers an error. flowStillLive(account, flowHash):
// optional, the project's own check that the sign-in the email was sent
// for is still open; flowHash is the SHA-256 (hex, crypto.js sha256) of the
// flow given to sendSignInEmail. The project then ends that sign-in
// challenge itself, as after any other second step.
export async function signInWithLink(request, response, token, { flowStillLive = async () => true } = {}) {
  if (await limited(request, response, 'codeCheck', [`l:${sha256(String(token))}`])) {
    return;
  }
  const used = await useEmailLink({ request, purpose: 'sign-in', token });
  if (used.error) {
    return fail(response, 401, used.error);
  }
  await deleteEmailCode(used.row);
  const account = await host.loadAccount(used.row.user_id);
  if (!account || (await confirmedEmail(account)) !== used.row.address || !(await flowStillLive(account, used.row.flow_hash))) {
    return fail(response, 401, 'email_link_expired');
  }
  await host.signIn(request, response, account, 'email');
  await host.audit(request, 'auth.signed_in', account, { method: 'email-link' });
  return ok(response);
}

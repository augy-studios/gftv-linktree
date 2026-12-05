// /api/email/address  Confirming the signed-in account's email address.
//
// GET                                   -> status (below)
// POST { action: "start", password }    -> { sent: true }  emails a code and
//                                          a link to the account's address
// POST { action: "confirm", code }      -> status          the emailed code
// POST { action: "confirm", link }      -> status          the link's token,
//                                          from /account?emailConfirm=
// POST { action: "remove", password }   -> status          email codes stop
// POST { action: "set", email, password }
//                                       -> status + { sent, sendError }
//                                          only where host.canSetEmail: saves
//                                          the account's email and emails a
//                                          code to confirm it
// POST { action: "clear", password }    -> status          only where
//                                          host.canSetEmail (OneLink): takes
//                                          the address off the account, with
//                                          its confirmation and any code
//
// status: { available, confirmed, address, resting, until, asksPassword,
//           canSetEmail }
//   available     the site sends email (RESEND_API_KEY and EMAIL_FROM set)
//   confirmed     the account's current address is confirmed
//   address       the address masked ("o***r@example.com"), never whole
//   resting       the quota for ordinary email is used up until "until", so
//                 Confirm my email is greyed out
//   asksPassword  the page asks for the password before a change; false for
//                 an account with no password (host.sessionFresh decides)
//   canSetEmail   the page offers to add or change the address
//
// The password is asked for again before adding, changing or removing the
// address. OneLink: the language the page shows (the X-Email-Locale header
// email-ui.js sends) is remembered for the account's emails when the
// address is saved or confirmed (host.rememberLocale). The confirmation is for the address the code was sent to: if
// the account's email changed in between, it is refused (email_changed).

import { route, guard, readJson, ok, fail, errorDetail } from '../_lib/email/http.js';
import { limited } from '../_lib/email/limits.js';
import { host } from '../_lib/email/host.js';
import { emailConfigured } from '../_lib/email/send.js';
import { logTag } from '../_lib/email/config.js';
import {
  EMAIL_KINDS,
  EmailQuotaError,
  normaliseEmail,
  confirmedEmail,
  saveConfirmedEmail,
  removeConfirmedEmail,
  forgetEmailCodes,
  maskEmail,
  sendEmailCode,
  checkEmailCode,
  useEmailLink,
  deleteEmailCode,
  emailQuotaView,
} from '../_lib/email/codes.js';

async function status(account) {
  const [confirmed, quota, asksPassword, canSetEmail] = await Promise.all([
    confirmedEmail(account),
    emailQuotaView(EMAIL_KINDS.ordinary),
    host.asksPassword(account),
    host.canSetEmail(account),
  ]);
  return {
    available: emailConfigured(),
    confirmed: Boolean(confirmed),
    address: maskEmail(normaliseEmail(account.email)),
    resting: quota.resting,
    until: quota.until,
    asksPassword,
    canSetEmail,
  };
}

// The password again, under its own limit; for an account with no
// password, a recent sign-in instead. True when it holds; otherwise false
// after answering.
async function reauthenticated(request, response, body, account) {
  if (await limited(request, response, 'reauth', [`u:${account.id}`])) {
    return false;
  }
  if (!(await host.asksPassword(account))) {
    if (await host.sessionFresh(request, account)) {
      return true;
    }
    fail(response, 401, 'reauth_needed');
    return false;
  }
  if (typeof body.password !== 'string' || !(await host.passwordRight(account, body.password))) {
    fail(response, 401, 'password_wrong');
    return false;
  }
  return true;
}

// Emails a confirming code to address. Returns null when it went, or the
// error code when it did not (the caller decides whether that fails).
async function sendConfirmCode(request, response, account, address) {
  try {
    await sendEmailCode({ request, response, purpose: 'confirm', account, address });
  } catch (cause) {
    if (cause instanceof EmailQuotaError) {
      return { code: 'email_quota_reached', until: cause.until };
    }
    console.error(`${logTag()} confirm email:`, errorDetail(cause));
    return { code: 'email_send_failed' };
  }
  return null;
}

async function start(request, response, body, account) {
  if (!emailConfigured()) {
    return fail(response, 400, 'email_off');
  }
  const address = normaliseEmail(account.email);
  if (!address) {
    return fail(response, 400, 'email_missing');
  }
  if (!(await reauthenticated(request, response, body, account))) {
    return;
  }
  if (await limited(request, response, 'emailSend', [`u:${account.id}`])) {
    return;
  }
  const failure = await sendConfirmCode(request, response, account, address);
  if (failure && failure.code === 'email_quota_reached') {
    return fail(response, 503, failure.code, { until: failure.until });
  }
  if (failure) {
    return fail(response, 502, failure.code);
  }
  return ok(response, { sent: true });
}

// "set": a new address for the account, where the project had no way to set
// one. Saved even when the confirming email cannot go out now: the page
// then offers Confirm my email again later.
async function setAddress(request, response, body, account) {
  if (!(await host.canSetEmail(account))) {
    return fail(response, 400, 'bad_request');
  }
  const address = normaliseEmail(body.email);
  if (!address) {
    return fail(response, 400, 'email_invalid');
  }
  if (!(await reauthenticated(request, response, body, account))) {
    return;
  }
  if (address !== normaliseEmail(account.email)) {
    const problem = await host.setEmail(account, address);
    if (problem) {
      return fail(response, 409, problem);
    }
    await removeConfirmedEmail(account.id);
    await host.audit(request, 'email.changed', account);
  }
  await host.rememberLocale(request, account);
  const updated = { ...account, email: address };
  if ((await confirmedEmail(updated)) || !emailConfigured()) {
    return ok(response, { ...(await status(updated)), sent: false, sendError: null });
  }
  if (await limited(request, response, 'emailSend', [`u:${account.id}`])) {
    return;
  }
  const failure = await sendConfirmCode(request, response, updated, address);
  let sendError = null;
  if (failure) {
    sendError = failure.code;
  }
  return ok(response, { ...(await status(updated)), sent: failure === null, sendError });
}

async function confirm(request, response, body, account) {
  if (await limited(request, response, 'codeCheck', [`u:${account.id}`])) {
    return;
  }
  let row;
  if (body.link !== undefined) {
    const used = await useEmailLink({ request, purpose: 'confirm', token: body.link });
    if (used.error || used.row.user_id !== account.id) {
      return fail(response, 400, 'email_link_expired');
    }
    row = used.row;
  } else {
    row = await checkEmailCode({ purpose: 'confirm', userId: account.id, typed: body.code });
    if (!row) {
      return fail(response, 401, 'code_wrong');
    }
  }
  await deleteEmailCode(row);
  if (normaliseEmail(account.email) !== row.address) {
    return fail(response, 409, 'email_changed');
  }
  await saveConfirmedEmail(account, row.address);
  await host.rememberLocale(request, account);
  await host.audit(request, 'email.confirmed', account);
  return ok(response, await status(account));
}

async function remove(request, response, body, account) {
  if (!(await reauthenticated(request, response, body, account))) {
    return;
  }
  await removeConfirmedEmail(account.id);
  await host.audit(request, 'email.removed', account);
  return ok(response, await status(account));
}

// "clear" (OneLink): the owner takes their address off the page altogether.
// Nothing about it is kept: not the address, its confirmation, the language
// its emails went in, or a code on its way to it.
async function clearAddress(request, response, body, account) {
  if (!(await host.canSetEmail(account))) {
    return fail(response, 400, 'bad_request');
  }
  if (!(await reauthenticated(request, response, body, account))) {
    return;
  }
  await host.clearEmail(account);
  await removeConfirmedEmail(account.id);
  await forgetEmailCodes(account.id);
  await host.audit(request, 'email.cleared', account);
  return ok(response, await status({ ...account, email: null }));
}

const ACTIONS = new Map([
  ['start', start],
  ['confirm', confirm],
  ['remove', remove],
  ['set', setAddress],
  ['clear', clearAddress],
]);

export default route('email/address', async (request, response) => {
  if (guard(request, response, ['GET', 'POST'])) {
    return;
  }
  const account = await host.currentAccount(request);
  if (!account) {
    return fail(response, 401, 'signed_out');
  }
  if (request.method === 'GET') {
    return ok(response, await status(account));
  }
  const body = await readJson(request, response);
  if (!body) {
    return;
  }
  const action = ACTIONS.get(body.action);
  if (!action) {
    return fail(response, 400, 'bad_request');
  }
  await action(request, response, body, account);
});

// /api/email/reset  A forgotten password, reset with a code or link emailed
// to the account's confirmed address. POST { action, ... }.
//
//   status   {}                            -> { available, emailQuota }
//            available: the site sends email. emailQuota: { resting, until }
//            for reset emails, so the page can grey out its button first.
//   send     { identifier }                -> { sent: true, flow }
//            Emails a code and a link when the name belongs to an account
//            that may reset here and has a confirmed address. The answer is
//            the same either way (a flow nobody can finish when nothing was
//            sent), so it never says whether an account exists.
//   check    { flow, code }                -> { proven: true, secondFactor }
//            The code from the email. secondFactor: finish also needs the
//            account's second factor (2FA is on).
//   link     { link }                      -> { proven: true, flow, secondFactor }
//            The link's token, from /reset#email=, in the browser that asked
//            for the email. That tab carries on with the new flow; the old
//            one stops working.
//   passkey-options { flow }               -> { options }
//            OneLink: once the email is proven, the passkey prompt's options,
//            for a page with a passkey that finishes with it.
//   finish   { flow, newPassword, factor?, factorCode?, factorResponse? }
//                                          -> { signedIn: true }
//            Once the email is proven: sets the new password, signs every
//            other device out, signs this one in, and emails a notice.
//            factor: "totp", "backup" or "passkey" (host.secondFactorRight).
//
// When secondFactor is true, check and link also say which second steps the
// page has (factors: { totp, passkey }; a backup code always works), so the
// reset page offers only those.
//
// Reset emails are reserved email (quota.js): they keep the last of the
// day's quota, after sign-in and confirming emails have stopped.

import { route, guard, readJson, ok, fail, errorDetail } from '../_lib/email/http.js';
import { limited } from '../_lib/email/limits.js';
import { host } from '../_lib/email/host.js';
import { emailConfigured, sendEmail, resetNoticeEmail } from '../_lib/email/send.js';
import { randomToken, sha256 } from '../_lib/email/crypto.js';
import { logTag } from '../_lib/email/config.js';
import {
  EMAIL_KINDS,
  confirmedEmail,
  sendEmailCode,
  useEmailLink,
  proveEmail,
  renewFlow,
  failFlowTry,
  deleteEmailCode,
  emailQuotaView,
  quotaFailure,
} from '../_lib/email/codes.js';

async function status(response) {
  return ok(response, { available: emailConfigured(), emailQuota: await emailQuotaView(EMAIL_KINDS.reserved) });
}

async function send(request, response, body) {
  if (!emailConfigured()) {
    return fail(response, 400, 'email_off');
  }
  let typed = '';
  if (body.identifier !== undefined && body.identifier !== null) {
    typed = String(body.identifier);
  }
  const identifier = typed.trim().toLowerCase().slice(0, 254);
  if (identifier === '') {
    return fail(response, 400, 'bad_request');
  }
  if (await limited(request, response, 'resetLookup', [`id:${sha256(identifier)}`])) {
    return;
  }
  if (await host.refusedAsBot(request, response, body)) {
    return;
  }
  // Resting is said to everyone alike, before the name is looked up.
  const quota = await emailQuotaView(EMAIL_KINDS.reserved);
  if (quota.resting) {
    return fail(response, 503, 'email_quota_reached', { until: quota.until });
  }
  const flow = randomToken(32);
  const account = await host.findAccountForReset(identifier);
  let address = null;
  if (account) {
    address = await confirmedEmail(account);
  }
  if (!account || !address) {
    return ok(response, { sent: true, flow });
  }
  if (await limited(request, response, 'emailSend', [`u:${account.id}`])) {
    return;
  }
  try {
    await sendEmailCode({ request, response, purpose: 'reset', account, address, flow });
  } catch (cause) {
    if (quotaFailure(response, cause)) {
      return;
    }
    console.error(`${logTag()} reset email:`, errorDetail(cause));
    return fail(response, 502, 'email_send_failed');
  }
  await host.audit(request, 'reset.email_sent', account);
  return ok(response, { sent: true, flow });
}

// The account a proven row belongs to, while it may still reset here with
// the same address; otherwise null (and the row is ended).
async function accountFor(row) {
  const account = await host.loadAccount(row.user_id);
  if (!account || (await confirmedEmail(account)) !== row.address) {
    await deleteEmailCode(row);
    return null;
  }
  return account;
}

async function check(request, response, body) {
  if (await limited(request, response, 'codeCheck', [`f:${sha256(String(body.flow))}`])) {
    return;
  }
  const row = await proveEmail({ purpose: 'reset', flow: body.flow, typed: body.code });
  if (!row) {
    return fail(response, 401, 'code_wrong');
  }
  const account = await accountFor(row);
  if (!account) {
    return fail(response, 401, 'flow_expired');
  }
  return ok(response, { proven: true, ...(await secondFactorView(account)) });
}

// { secondFactor } and, when it is needed, { factors }.
async function secondFactorView(account) {
  const secondFactor = await host.secondFactorRequired(account);
  if (!secondFactor) {
    return { secondFactor };
  }
  return { secondFactor, factors: await host.secondFactors(account) };
}

async function passkeyOptions(request, response, body) {
  if (await limited(request, response, 'codeCheck', [`f:${sha256(String(body.flow))}`])) {
    return;
  }
  const row = await proveEmail({ purpose: 'reset', flow: body.flow });
  if (!row) {
    return fail(response, 401, 'flow_expired');
  }
  const account = await accountFor(row);
  if (!account) {
    return fail(response, 401, 'flow_expired');
  }
  const options = await host.passkeyOptions(account);
  if (!options) {
    return fail(response, 400, 'no_passkeys');
  }
  return ok(response, { options });
}

async function followLink(request, response, body) {
  if (await limited(request, response, 'codeCheck', [`l:${sha256(String(body.link))}`])) {
    return;
  }
  const used = await useEmailLink({ request, purpose: 'reset', token: body.link });
  if (used.error) {
    return fail(response, 401, used.error);
  }
  const account = await accountFor(used.row);
  if (!account) {
    return fail(response, 401, 'flow_expired');
  }
  const flow = await renewFlow(used.row);
  return ok(response, { proven: true, flow, ...(await secondFactorView(account)) });
}

async function finish(request, response, body) {
  if (await limited(request, response, 'codeCheck', [`f:${sha256(String(body.flow))}`])) {
    return;
  }
  const row = await proveEmail({ purpose: 'reset', flow: body.flow });
  if (!row) {
    return fail(response, 401, 'flow_expired');
  }
  const account = await accountFor(row);
  if (!account) {
    return fail(response, 401, 'flow_expired');
  }
  const problem = await host.passwordProblem(account, body.newPassword);
  if (problem) {
    return fail(response, 400, problem);
  }
  if ((await host.secondFactorRequired(account)) && !(await host.secondFactorRight(account, body))) {
    await failFlowTry(row);
    await host.audit(request, 'reset.failed', account, { reason: 'second_factor' });
    return fail(response, 401, 'code_wrong');
  }
  await deleteEmailCode(row);
  await host.setPassword(account, body.newPassword);
  await host.signIn(request, response, account, 'email-reset');
  await host.audit(request, 'reset.password_reset', account, { method: 'email' });
  // Awaited, since a serverless function may stop once it has answered; a
  // notice that fails is logged and the reset still stands.
  try {
    await sendEmail({ to: row.address, kind: EMAIL_KINDS.reserved, ...resetNoticeEmail({ username: account.username, locale: account.locale }) });
  } catch (cause) {
    console.warn(`${logTag()} reset notice not sent:`, errorDetail(cause));
  }
  return ok(response, { signedIn: true });
}

const ACTIONS = new Map([
  ['send', send],
  ['check', check],
  ['link', followLink],
  ['passkey-options', passkeyOptions],
  ['finish', finish],
]);

export default route('email/reset', async (request, response) => {
  if (guard(request, response, ['POST'])) {
    return;
  }
  const body = await readJson(request, response);
  if (!body) {
    return;
  }
  if (body.action === 'status') {
    return status(response);
  }
  const action = ACTIONS.get(body.action);
  if (!action) {
    return fail(response, 400, 'bad_request');
  }
  await action(request, response, body);
});

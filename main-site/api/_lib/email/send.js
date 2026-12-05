// Sending email through Resend's HTTP API with fetch: no package.
//
//   RESEND_API_KEY  this project's own key (Resend > API Keys), sending
//                   access only, limited to the sending domain
//   EMAIL_FROM      the sender on the verified domain, for example
//                   "GFTV Tickets <tickets@noreply.globalfurry.tv>"
//
// With either blank, emailConfigured() is false and nothing offers email.
// Before each send the shared quota is checked, and after it what Resend
// said is kept (quota.js): an email over the quota throws EmailQuotaError
// without reaching Resend. Every email is in the account's language
// (text.js) and carries a plain text part with the same content as the HTML.

import { optionalEnv, siteHost, appName, EMAIL_BUTTON_COLOUR } from './config.js';
import { translator, emailLocale } from './text.js';
import { EMAIL_KINDS, EmailQuotaError, emailQuotaState, recordSend } from './quota.js';

const RESEND_URL = 'https://api.resend.com/emails';
const SEND_TIMEOUT_MS = 10000;

export function emailConfigured() {
  if (optionalEnv('RESEND_API_KEY') === '' || optionalEnv('EMAIL_FROM') === '') {
    return false;
  }
  return true;
}

// The "name" in a Resend error answer ("daily_quota_exceeded"), or null.
async function errorName(response) {
  try {
    const body = await response.json();
    if (body && typeof body.name === 'string') {
      return body.name;
    }
  } catch {
    // Not JSON: no name.
  }
  return null;
}

// Sends one email. The address is checked by the caller. kind: "ordinary"
// or "reserved" (quota.js). Throws EmailQuotaError when the quota is
// reached, and an Error when Resend refuses otherwise or does not answer
// in time.
export async function sendEmail({ to, subject, html, text, kind }) {
  if (!emailConfigured()) {
    throw new Error('email is not set up');
  }
  if (kind !== EMAIL_KINDS.ordinary && kind !== EMAIL_KINDS.reserved) {
    throw new Error('email kind missing');
  }
  const quota = await emailQuotaState(kind);
  if (quota.resting) {
    throw new EmailQuotaError(quota.until);
  }
  const response = await fetch(RESEND_URL, {
    method: 'POST',
    headers: { authorization: `Bearer ${optionalEnv('RESEND_API_KEY')}`, 'content-type': 'application/json' },
    body: JSON.stringify({ from: optionalEnv('EMAIL_FROM'), to: [to], subject, html, text }),
    signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
  });
  let name = null;
  if (!response.ok) {
    name = await errorName(response);
  }
  const blockedUntil = await recordSend({ ok: response.ok, headers: response.headers, errorName: name });
  if (blockedUntil !== null) {
    throw new EmailQuotaError(blockedUntil);
  }
  if (!response.ok) {
    let reason = '';
    if (name) {
      reason = ` (${name})`;
    }
    throw new Error(`resend answered ${response.status}${reason}`);
  }
}

const HTML_SPECIAL = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
function escapeHtml(text) {
  return String(text).replace(/[&<>"']/g, (character) => HTML_SPECIAL[character]);
}

// The HTML around every email: inline styles only (mail clients drop style
// sheets), readable in a dark mail client, marked with its language.
function wrapHtml(heading, inner, locale) {
  const say = translator(locale);
  return [
    `<!doctype html><html lang="${escapeHtml(emailLocale(locale))}"><body style="margin:0;padding:24px;font-family:Arial,Helvetica,sans-serif;font-size:16px;line-height:1.5">`,
    '<div style="max-width:480px;margin:0 auto">',
    `<h1 style="font-size:22px;margin:0 0 16px">${escapeHtml(heading)}</h1>`,
    inner,
    `<p style="font-size:13px;color:#777;margin-top:32px">${escapeHtml(say('email.footer', { app: appName(), site: siteHost() }))}</p>`,
    '</div></body></html>',
  ].join('');
}

// Each purpose's words, as text.js keys.
const PURPOSE_KEYS = {
  'sign-in': { subject: 'email.sign-in-subject', heading: 'email.sign-in-heading', reason: 'email.sign-in-reason', button: 'email.sign-in-button' },
  reset: { subject: 'email.reset-subject', heading: 'email.reset-heading', reason: 'email.reset-reason', button: 'email.reset-button' },
  confirm: { subject: 'email.confirm-subject', heading: 'email.confirm-heading', reason: 'email.confirm-reason', button: 'email.confirm-button' },
};

// A code email: the six-digit code, a link that does the same, and when
// both expire. purpose: "sign-in", "reset" or "confirm".
export function codeEmail({ purpose, username, code, link, minutes, locale }) {
  const say = translator(locale);
  const keys = PURPOSE_KEYS[purpose];
  const reason = say(keys.reason, { username, site: siteHost() });
  const button = say(keys.button);
  let linkNote = say('email.expires', { count: minutes });
  if (purpose !== 'confirm') {
    linkNote = `${say('email.same-device')} ${linkNote}`;
  }
  const warning = say('email.not-you');
  const inner = [
    `<p>${escapeHtml(reason)}</p>`,
    `<p style="font-size:32px;font-weight:bold;letter-spacing:6px;margin:24px 0;font-family:'Courier New',monospace">${escapeHtml(code)}</p>`,
    `<p><a href="${escapeHtml(link)}" style="display:inline-block;padding:12px 20px;border-radius:8px;background:${EMAIL_BUTTON_COLOUR};color:#ffffff;text-decoration:none;font-weight:bold">${escapeHtml(button)}</a></p>`,
    `<p style="font-size:14px">${escapeHtml(linkNote)}</p>`,
    `<p style="font-size:14px;color:#777">${escapeHtml(warning)}</p>`,
  ].join('');
  const text = [reason, '', say('email.code', { code }), '', say('email.button-link', { button, link }), linkNote, '', warning].join('\n');
  return {
    subject: say('email.subject-code', { subject: say(keys.subject), code }),
    html: wrapHtml(say(keys.heading), inner, locale),
    text,
  };
}

// After a password reset: a notice to the confirmed address.
export function resetNoticeEmail({ username, locale }) {
  const say = translator(locale);
  const body = say('email.reset-notice', { username, app: appName() });
  return {
    subject: say('email.reset-notice-subject'),
    html: wrapHtml(say('email.reset-notice-heading'), `<p>${escapeHtml(body)}</p>`, locale),
    text: body,
  };
}

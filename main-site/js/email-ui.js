// What every page with an email button shares: talking to the email
// routes, error sentences, greying out a button while Resend's quota is
// used up, and taking a token out of the address bar.
//
// Strings: English is built in, so this works on a site with no i18n. A
// site with i18n hands over its own lookup once, at start-up:
//
//   setEmailUi({ t: translate, locale: getLocale, onLanguageChange: onChange });
//
// t(key, params) returns the sentence, locale() the reader's language for
// Intl, and onLanguageChange(callback) calls back after a switch. The keys
// are the ones in the spec's locale files (email.*, error.*).
//
// OneLink: every request also says which language the page is showing
// (X-Email-Locale), so the account's emails go out in it (host.js).

const ENGLISH = {
  'email.sent': 'Email sent. Check your inbox, and your spam folder too.',
  'email.state-confirmed': 'Confirmed. Codes go to {address}.',
  'email.state-none': 'Not confirmed. Codes would go to {address}.',
  'email.state-missing': 'This account has no email address.',
  'email.sent-to': 'We emailed a code to {address}. Type it here, or press the button in the email.',
  'email.done': 'Email confirmed.',
  'email.cleared': 'Email address removed.',
  'email.link-busy': 'Signing you in with the link from your email...',
  'email.reset-sent': 'If that account has a confirmed email, a code is on its way. It expires in 10 minutes.',
  'email.reset-proven': 'Email confirmed. Now choose a new password.',
  'email.reset-done': 'Password changed. You are signed in.',
  'email.resting': 'Email codes are unavailable until {time}. Use another way to continue, or try again then.',
  'error.email_quota_reached': 'Email codes are unavailable right now. Use another way to continue, or try again later.',
  'error.email_off': 'Email is not available on this site.',
  'error.email_not_confirmed': 'This account has no confirmed email address.',
  'error.email_missing': 'This account has no email address.',
  'error.email_send_failed': 'The email could not be sent right now. Try another way, or try again later.',
  'error.email_link_expired': 'That email link has expired or was already used. Start again.',
  'error.email_link_other_browser': 'Open the email link in the browser where you asked for it, or type the code from the email there.',
  'error.email_invalid': 'That email address does not look right.',
  'error.email_in_use': 'Another account already uses that email address.',
  'error.reauth_needed': 'For your security, sign in again, then try this again.',
  'error.email_changed': 'Your email address changed after the code was sent. Confirm the new one.',
  'error.flow_expired': 'That took too long. Start again.',
  'error.code_wrong': 'That code is not right.',
  'error.password_wrong': 'That password is not right.',
  'error.rate_limited': 'Too many tries. Wait a few minutes and try again.',
  'error.signed_out': 'You are signed out. Sign in and try again.',
  'error.bad_request': 'That request was not understood. Reload the page and try again.',
  'error.server_error': 'Something went wrong on our side. Please try again.',
  'error.offline': 'You appear to be offline.',
  'error.generic': 'Something went wrong. Please try again.',
};

function englishT(key, params) {
  let text = key;
  if (Object.prototype.hasOwnProperty.call(ENGLISH, key)) {
    text = ENGLISH[key];
  }
  return text.replace(/\{(\w+)\}/g, (whole, name) => {
    if (params && name in params) {
      return String(params[name]);
    }
    return whole;
  });
}

const noLocale = () => undefined;

let ui = { t: englishT, locale: noLocale, onLanguageChange: null };

export function setEmailUi({ t, locale, onLanguageChange } = {}) {
  ui = { t: englishT, locale: noLocale, onLanguageChange: null };
  if (typeof t === 'function') {
    ui.t = t;
  }
  if (typeof locale === 'function') {
    ui.locale = locale;
  }
  if (typeof onLanguageChange === 'function') {
    ui.onLanguageChange = onLanguageChange;
  }
  if (ui.onLanguageChange) {
    ui.onLanguageChange(redrawRestingNotes);
  }
}

export function emailT(key, params) {
  return ui.t(key, params);
}

// A failed request: code is the server's error code (or "offline",
// "generic"), detail the rest of its answer.
export class EmailApiError extends Error {
  constructor(code, status, detail = {}) {
    super(code);
    this.code = code;
    this.status = status;
    this.detail = detail;
  }
}

export async function emailApi(path, body) {
  const options = { method: 'GET', credentials: 'same-origin', headers: { Accept: 'application/json' } };
  const locale = ui.locale();
  if (typeof locale === 'string' && locale !== '') {
    options.headers['X-Email-Locale'] = locale;
  }
  if (body !== undefined) {
    options.method = 'POST';
    options.headers['Content-Type'] = 'application/json';
    options.body = JSON.stringify(body);
  }
  let response;
  try {
    response = await fetch(path, options);
  } catch {
    throw new EmailApiError('offline', 0);
  }
  let data = null;
  try {
    data = await response.json();
  } catch {
    // Not JSON: handled below.
  }
  if (!response.ok || !data || data.ok === false) {
    let code = 'generic';
    let detail = {};
    if (data) {
      detail = data;
      if (data.error) {
        code = data.error;
      }
    }
    throw new EmailApiError(code, response.status, detail);
  }
  return data;
}

// The sentence for an error, in the reader's language.
export function emailErrorText(error) {
  let code = 'generic';
  if (error && error.code) {
    code = error.code;
  }
  const key = `error.${code}`;
  const text = emailT(key);
  if (text === key) {
    return emailT('error.generic');
  }
  return text;
}

// Runs action with the button disabled; an error lands in errorBox.
export async function withButton(button, errorBox, action) {
  const wasDisabled = button.disabled;
  button.disabled = true;
  button.setAttribute('aria-busy', 'true');
  if (errorBox) {
    errorBox.textContent = '';
  }
  try {
    return await action();
  } catch (error) {
    if (errorBox) {
      errorBox.textContent = emailErrorText(error);
    }
    return undefined;
  } finally {
    button.removeAttribute('aria-busy');
    // A button greyed out while the action ran (email resting) stays so.
    if (button.dataset.resting !== 'true') {
      button.disabled = wasDisabled;
    }
  }
}

// "Email codes are unavailable until 8:00 am. ...": the time in the
// reader's own time zone, with the weekday when it is not today there.
// Without a time, the general sentence.
export function emailRestingText(until) {
  const date = new Date(until);
  if (!until || Number.isNaN(date.getTime())) {
    return emailT('error.email_quota_reached');
  }
  const options = { hour: 'numeric', minute: '2-digit' };
  if (date.toDateString() !== new Date().toDateString()) {
    options.weekday = 'short';
  }
  return emailT('email.resting', { time: new Intl.DateTimeFormat(ui.locale(), options).format(date) });
}

// Greys out an email button while the quota is used up, with one line in
// note saying when it will work again. quota: { resting, until } from the
// server. Not resting: the button works and the line is hidden. The button
// is never hidden, so nobody wonders where email went.
export function showEmailResting(button, note, quota) {
  let resting = false;
  if (quota && quota.resting === true) {
    resting = true;
  }
  button.dataset.resting = String(resting);
  button.disabled = resting;
  note.hidden = !resting;
  if (resting) {
    note.dataset.until = '';
    if (quota.until) {
      note.dataset.until = quota.until;
    }
    note.textContent = emailRestingText(note.dataset.until);
  } else {
    delete note.dataset.until;
    note.textContent = '';
  }
}

// Whether error is the server's email_quota_reached; if so the button is
// greyed out with its line, and the caller shows no other error.
export function restOnQuotaError(error, button, note) {
  if (!error || error.code !== 'email_quota_reached') {
    return false;
  }
  let until = null;
  if (error.detail && typeof error.detail.until === 'string') {
    until = error.detail.until;
  }
  showEmailResting(button, note, { resting: true, until });
  return true;
}

function redrawRestingNotes() {
  document.querySelectorAll('[data-until]').forEach((note) => {
    note.textContent = emailRestingText(note.dataset.until);
  });
}

// "#email=<token>" taken out of the address bar (so it is not kept in the
// history or a bookmark) and returned, or null.
export function takeHashToken(name = 'email') {
  const match = new RegExp(`^#${name}=([A-Za-z0-9_-]{32,64})$`).exec(location.hash);
  if (!match) {
    return null;
  }
  history.replaceState(null, '', location.pathname + location.search);
  return match[1];
}

// "?name=<token>" taken out of the address bar and returned, or null.
export function takeQueryToken(name) {
  const params = new URLSearchParams(location.search);
  const value = params.get(name);
  if (!value || !/^[A-Za-z0-9_-]{32,64}$/.test(value)) {
    return null;
  }
  params.delete(name);
  let search = params.toString();
  if (search !== '') {
    search = `?${search}`;
  }
  history.replaceState(null, '', location.pathname + search + location.hash);
  return value;
}

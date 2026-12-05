// The one file that knows this project's accounts and sessions. Every
// other email file talks to the project only through `host`, so adopting
// the spec means writing these functions against the project's own code
// and leaving everything else as it is.
//
// An account, as these functions hand it back:
//   { id, email, username, locale }
//   id        the account's primary key (uuid in GFTV projects)
//   email     its current address, or null; compared lowercased
//   username  how the emails name it ("Someone is signing in as {username}")
//   locale    "en", "ms", "ta" or "zh-SG"; anything else means English
//
// OneLink: an account is a page (gftvonelink_pages), its username is the page
// name (slug), and only live pages count: a pending page has not finished
// setting up, and a banned one cannot sign in. Staff accounts belong to
// gftv.asia and are never accounts here. The email address and the language
// its emails go out in are the page's email and email_locale columns
// (migration 018), read here by name and never through OWNER_PAGE_COLUMNS,
// so nothing else in the site depends on that migration having run.

import { database, TABLES } from '../supabase.js';
import { currentOwner, createOwnerSession, endAllOwnerSessions } from '../session.js';
import { pagePasswordOk, ownerTotpOk, spendBackupCode } from '../factors.js';
import { checkPassword, normaliseSlug } from '../validate.js';
import { hashPassword } from '../crypto.js';
import { authenticationOptions, countPasskeys, finishAuthentication } from '../webauthn.js';
import { refusedForTurnstile } from '../turnstile.js';
import { audit as auditLog } from '../guards.js';
import { headerText } from './http.js';

const ACCOUNT_COLUMNS = 'id, slug, status, email, email_locale';

// The site's languages (assets/i18n/locales.js). The emails come in four of
// them (text.js); zh is OneLink's Singapore Chinese, the emails' zh-SG, and
// id and tl get English.
const SITE_LOCALES = new Set(['en', 'zh', 'ms', 'ta', 'tl', 'id']);

// The account page sends the language it is showing (email-ui.js) in this
// header, so a confirming email goes out in it and it can be remembered.
const LOCALE_HEADER = 'x-email-locale';

function siteLocale(value) {
  if (typeof value !== 'string') {
    return null;
  }
  const code = value.trim().toLowerCase();
  if (SITE_LOCALES.has(code)) {
    return code;
  }
  return null;
}

function emailLocaleFor(code) {
  if (code === 'zh') {
    return 'zh-SG';
  }
  if (code === null) {
    return 'en';
  }
  return code;
}

function accountFrom(row, requestLocale = null) {
  let code = siteLocale(row.email_locale);
  if (requestLocale !== null) {
    code = requestLocale;
  }
  let email = null;
  if (typeof row.email === 'string') {
    email = row.email;
  }
  return { id: row.id, email, username: row.slug, locale: emailLocaleFor(code), siteLocale: code };
}

async function liveRow(column, value) {
  const { data, error } = await database().from(TABLES.pages).select(ACCOUNT_COLUMNS).eq(column, value).maybeSingle();
  if (error) {
    throw error;
  }
  if (!data || data.status !== 'active') {
    return null;
  }
  return data;
}

async function pageSecrets(account) {
  const { data, error } = await database().from(TABLES.pages).select('id, totp_secret').eq('id', account.id).maybeSingle();
  if (error) {
    throw error;
  }
  return data;
}

async function updatePage(account, fields) {
  return database().from(TABLES.pages).update(fields).eq('id', account.id);
}

export const host = {
  // REQUIRED. (request) -> the signed-in account for this request, or null.
  async currentAccount(request) {
    const owner = await currentOwner(request);
    if (!owner || owner.page.status !== 'active') {
      return null;
    }
    const row = await liveRow('id', owner.page.id);
    if (!row) {
      return null;
    }
    return accountFrom(row, siteLocale(headerText(request, LOCALE_HEADER)));
  },

  // REQUIRED. (userId) -> the account with this id, or null when there is
  // none or it may not sign in any more (suspended, deleted).
  async loadAccount(userId) {
    if (typeof userId !== 'string') {
      return null;
    }
    const row = await liveRow('id', userId);
    if (!row) {
      return null;
    }
    return accountFrom(row);
  },

  // REQUIRED. (account, password) -> whether password is the account's
  // current password, by the project's own check (bcrypt or whatever it
  // uses), ideally taking as long when wrong as when right.
  async passwordRight(account, password) {
    return pagePasswordOk(account.id, password);
  },

  // (account) -> whether adding or removing an address asks for the
  // password again. Every OneLink page has a password.
  async asksPassword() {
    return true;
  },

  // (request, account) -> for an account with no password. Never asked here.
  async sessionFresh() {
    return false;
  },

  // (account) -> whether the account page may set or change the account's
  // email. OneLink had no email before, so the editor offers it.
  async canSetEmail() {
    return true;
  },

  // Only when canSetEmail. (account, address) -> saves address (already
  // lowercased and checked for shape) as the account's email and returns
  // null, or returns an error code: "email_in_use" when another page has
  // it (the unique index in migration 018).
  async setEmail(account, address) {
    const { error } = await updatePage(account, { email: address });
    if (error && error.code === '23505') {
      return 'email_in_use';
    }
    if (error) {
      throw error;
    }
    return null;
  },

  // OneLink addition. (account) -> takes the address off the page, with the
  // language its emails went out in. The caller removes the confirmation.
  async clearEmail(account) {
    const { error } = await updatePage(account, { email: null, email_locale: null });
    if (error) {
      throw error;
    }
  },

  // OneLink addition. (request, account) -> remembers the language the
  // account page was showing when the owner saved or confirmed their
  // address, so later emails (sign-in, reset) go out in it.
  async rememberLocale(request, account) {
    const code = siteLocale(headerText(request, LOCALE_HEADER));
    if (code === null) {
      return;
    }
    const { error } = await updatePage(account, { email_locale: code });
    if (error) {
      console.warn('[onelink] email language not saved:', error.message);
    }
  },

  // REQUIRED for password reset. (identifier) -> the account a typed
  // page name or email names, or null. Only live pages reset here.
  async findAccountForReset(identifier) {
    if (identifier.includes('@')) {
      const row = await liveRow('email', identifier);
      if (!row) {
        return null;
      }
      return accountFrom(row);
    }
    const slug = normaliseSlug(identifier);
    if (slug === '') {
      return null;
    }
    const row = await liveRow('slug', slug);
    if (!row) {
      return null;
    }
    return accountFrom(row);
  },

  // REQUIRED for password reset. (account, newPassword) -> null when the
  // password is acceptable, otherwise the project's own error code for it.
  async passwordProblem(account, newPassword) {
    const check = checkPassword(newPassword);
    if (check.ok) {
      return null;
    }
    return check.error;
  },

  // REQUIRED for password reset. (account, newPassword) -> hashes and saves
  // the new password, and signs the page out on every other device.
  async setPassword(account, newPassword) {
    const { error } = await updatePage(account, {
      password_hash: await hashPassword(newPassword),
      password_changed_at: new Date().toISOString(),
    });
    if (error) {
      throw error;
    }
    await endAllOwnerSessions(account.id);
  },

  // REQUIRED for password reset and for the sign-in link. Signs this browser
  // in with OneLink's own session cookie.
  async signIn(request, response, account) {
    await createOwnerSession(response, account.id);
  },

  // (account) -> whether the account has 2FA on: an authenticator app or a
  // passkey. Every live page has one, since a page goes live only once its
  // second step is set up.
  async secondFactorRequired(account) {
    const factors = await host.secondFactors(account);
    if (factors.totp || factors.passkey) {
      return true;
    }
    return false;
  },

  // OneLink addition. (account) -> { totp, passkey }: which second steps the
  // reset page offers, besides a backup code.
  async secondFactors(account) {
    const page = await pageSecrets(account);
    if (!page) {
      return { totp: false, passkey: false };
    }
    return { totp: Boolean(page.totp_secret), passkey: (await countPasskeys('owner', account.id)) > 0 };
  },

  // OneLink addition. (account) -> the passkey prompt's options for the
  // account's passkeys, or null when it has none.
  async passkeyOptions(account) {
    return authenticationOptions('owner', account.id);
  },

  // (account, body) -> whether body carries a right second factor.
  //   factor "totp"     factorCode, an authenticator code
  //   factor "backup"   factorCode, a backup code (spent when right)
  //   factor "passkey"  factorResponse, the browser's passkey answer to the
  //                     options from the reset route's passkey-options step
  // With no factor named, factorCode is tried as an authenticator code, then
  // as a backup code.
  async secondFactorRight(account, body) {
    const page = await pageSecrets(account);
    if (!page) {
      return false;
    }
    if (body.factor === 'passkey') {
      return finishAuthentication('owner', account.id, body.factorResponse);
    }
    if (body.factor === 'totp') {
      return ownerTotpOk(page, body.factorCode);
    }
    if (body.factor === 'backup') {
      return spendBackupCode(account.id, body.factorCode);
    }
    if (ownerTotpOk(page, body.factorCode)) {
      return true;
    }
    return spendBackupCode(account.id, body.factorCode);
  },

  // (request, response, body) -> true after answering, when Cloudflare
  // Turnstile refuses the reset form. The email reset uses the same action
  // as the Telegram one, "recover".
  async refusedAsBot(request, response, body) {
    return refusedForTurnstile(request, response, body, 'recover');
  },

  // One security event in OneLink's audit log. Never a code, a password or
  // a whole address.
  async audit(request, action, account, details = {}) {
    let accountId = null;
    if (account) {
      accountId = account.id;
    }
    let actorType = 'owner';
    if (action === 'reset.email_sent' || action === 'reset.failed') {
      actorType = 'visitor';
    }
    let actorId = null;
    if (actorType === 'owner') {
      actorId = accountId;
    }
    await auditLog(request, { action, actorType, actorId, pageId: accountId, details });
  },
};

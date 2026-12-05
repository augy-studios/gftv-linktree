// Email verification (docs/email-verification.md), with no network and no
// database: an in-memory stand-in for the Supabase client, a stand-in for
// Resend in place of fetch, and a stand-in host. Run: node --test tests/

import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

process.env.SITE_URL = 'https://site.example';
process.env.RESEND_API_KEY = 're_test_key';
process.env.EMAIL_FROM = 'GFTV Test <test@noreply.globalfurry.tv>';

const { useTestClient } = await import('../api/_lib/email/db.js');
const { TABLES, BROWSER_COOKIE } = await import('../api/_lib/email/config.js');
const { emailQuotaState, recordSend, EMAIL_KINDS } = await import('../api/_lib/email/quota.js');
const { allTables, emailText } = await import('../api/_lib/email/text.js');
const { host } = await import('../api/_lib/email/host.js');
const { sendSignInEmail, signInCodeRight, signInWithLink } = await import('../api/_lib/email/sign-in.js');
const { webHandler } = await import('../api/_lib/email/web.js');
const address = (await import('../api/email/address.js')).default;
const reset = (await import('../api/email/reset.js')).default;
// OneLink's own host.js, kept before the tests swap in stand-ins.
const realHost = { ...host };

// ---------------------------------------------------------------------------
// Stand-ins
// ---------------------------------------------------------------------------

// Just enough of supabase-js for the email files.
function fakeDb() {
  const tables = new Map();
  const table = (name) => {
    if (!tables.has(name)) {
      tables.set(name, []);
    }
    return tables.get(name);
  };
  const quotaRecord = (p) => {
    const rows = table(TABLES.quota);
    const row = rows[0];
    if (!row) {
      rows.push({ id: 'resend', day: p.p_day, daily_used: p.p_daily_used ?? 0, monthly_used: p.p_monthly_used, blocked_until: p.p_blocked_until, monthly_blocked: p.p_monthly_blocked ?? false, updated_by: p.p_sender });
      return;
    }
    if (row.day === p.p_day) {
      row.daily_used = Math.max(row.daily_used, p.p_daily_used ?? row.daily_used);
    } else if (row.day < p.p_day) {
      row.daily_used = p.p_daily_used ?? 0;
    }
    row.day = row.day > p.p_day ? row.day : p.p_day;
    row.monthly_used = p.p_monthly_used ?? row.monthly_used;
    if (p.p_blocked_until !== null) {
      row.blocked_until = !row.blocked_until || p.p_blocked_until > row.blocked_until ? p.p_blocked_until : row.blocked_until;
    }
    row.monthly_blocked = p.p_monthly_blocked ?? row.monthly_blocked;
    row.updated_by = p.p_sender;
  };
  const hits = new Map();
  function query(name) {
    const filters = [];
    let op = { kind: 'select' };
    const matches = (row) => filters.every((filter) => filter(row));
    const run = () => {
      const rows = table(name);
      if (op.kind === 'update') {
        rows.filter(matches).forEach((row) => Object.assign(row, op.fields));
        return { data: null, error: null };
      }
      if (op.kind === 'delete') {
        tables.set(name, rows.filter((row) => !matches(row)));
        return { data: null, error: null };
      }
      if (op.kind === 'upsert') {
        const keys = op.onConflict.split(',');
        let row = rows.find((each) => keys.every((key) => each[key] === op.row[key]));
        if (row) {
          Object.assign(row, op.row);
        } else {
          row = { id: crypto.randomUUID(), ...op.row };
          rows.push(row);
        }
        return { data: [{ ...row }], error: null };
      }
      return { data: rows.filter(matches).map((row) => ({ ...row })), error: null };
    };
    const builder = {
      select() {
        return builder;
      },
      eq(column, value) {
        filters.push((row) => row[column] === value);
        return builder;
      },
      lt(column, value) {
        filters.push((row) => row[column] < value);
        return builder;
      },
      update(fields) {
        op = { kind: 'update', fields };
        return builder;
      },
      delete() {
        op = { kind: 'delete' };
        return builder;
      },
      upsert(row, { onConflict }) {
        op = { kind: 'upsert', row, onConflict };
        return builder;
      },
      async maybeSingle() {
        const { data } = run();
        return { data: data[0] ?? null, error: null };
      },
      async single() {
        const { data } = run();
        return { data: data[0], error: null };
      },
      then(resolve, reject) {
        return Promise.resolve(run()).then(resolve, reject);
      },
    };
    return builder;
  }
  return {
    table,
    from: query,
    async rpc(name, params) {
      if (name === 'gftv_email_quota_record') {
        quotaRecord(params);
        return { data: null, error: null };
      }
      const count = (hits.get(params.p_bucket) ?? 0) + 1;
      hits.set(params.p_bucket, count);
      return { data: count, error: null };
    },
  };
}

// The emails Resend was asked to send, and what it answers next.
let emails;
let answer;
globalThis.fetch = async (url, init) => {
  assert.equal(String(url), 'https://api.resend.com/emails');
  emails.push(JSON.parse(init.body));
  return new Response(JSON.stringify(answer.body), { status: answer.status, headers: answer.headers });
};

const codeIn = (email) => /Code: (\d{6})/.exec(email.text)[1];
const linkTokenIn = (email, pattern) => pattern.exec(email.text)[1];

// A browser: keeps its cookies, sends them back, calls a route.
function browser() {
  const jar = new Map();
  return {
    jar,
    async call(handler, { method = 'POST', body } = {}) {
      const headers = { origin: 'https://site.example', 'content-type': 'application/json', cookie: [...jar].map(([k, v]) => `${k}=${v}`).join('; ') };
      const request = { method, headers, body, socket: { remoteAddress: '203.0.113.9' } };
      const responseHeaders = new Map();
      const result = await new Promise((resolve) => {
        const response = {
          statusCode: 200,
          headersSent: false,
          setHeader: (name, value) => responseHeaders.set(name.toLowerCase(), value),
          getHeader: (name) => responseHeaders.get(name.toLowerCase()),
          end(text) {
            this.headersSent = true;
            resolve({ status: this.statusCode, json: JSON.parse(text) });
          },
        };
        handler(request, response);
      });
      for (const cookie of [].concat(responseHeaders.get('set-cookie') ?? [])) {
        const [pair] = cookie.split(';');
        const [name, value] = pair.split('=');
        jar.set(name, value);
      }
      return result;
    },
    request() {
      return { headers: { cookie: [...jar].map(([k, v]) => `${k}=${v}`).join('; ') } };
    },
  };
}

const ACCOUNT = { id: '00000000-0000-4000-8000-000000000001', email: 'otter@example.com', username: 'otter', locale: 'en' };
let db;
let signedIn;
let passwords;

beforeEach(() => {
  db = fakeDb();
  useTestClient(db);
  emails = [];
  answer = { status: 200, body: { id: 'email-1' }, headers: {} };
  delete process.env.EMAIL_DAILY_LIMIT;
  delete process.env.EMAIL_RESERVE;
  signedIn = null;
  passwords = new Map([[ACCOUNT.id, 'correct horse battery']]);
  ACCOUNT.email = 'otter@example.com';
  Object.assign(host, {
    currentAccount: async () => ({ ...ACCOUNT }),
    loadAccount: async (id) => (id === ACCOUNT.id ? { ...ACCOUNT } : null),
    passwordRight: async (account, password) => passwords.get(account.id) === password,
    findAccountForReset: async (identifier) => (identifier === 'otter' || identifier === ACCOUNT.email ? { ...ACCOUNT } : null),
    passwordProblem: async (account, password) => (typeof password === 'string' && password.length >= 10 ? null : 'password_short'),
    setPassword: async (account, password) => passwords.set(account.id, password),
    signIn: async (request, response, account, how) => {
      signedIn = { id: account.id, how };
    },
    secondFactorRequired: async () => false,
    secondFactorRight: async () => false,
    asksPassword: async () => true,
    sessionFresh: async () => false,
    canSetEmail: async () => false,
    setEmail: async (account, email) => {
      if (email === 'taken@example.com') {
        return 'email_in_use';
      }
      ACCOUNT.email = email;
      return null;
    },
    refusedAsBot: async () => false,
    audit: async () => {},
  });
});

const NOON = Date.parse('2026-12-02T12:00:00Z');
const MIDNIGHT = '2026-12-03T00:00:00.000Z';

function setUsed(dailyUsed, extra = {}) {
  db.table(TABLES.quota).length = 0;
  db.table(TABLES.quota).push({ id: 'resend', day: '2026-12-02', daily_used: dailyUsed, monthly_used: null, blocked_until: null, monthly_blocked: false, ...extra });
}

async function confirmEmail(b = browser()) {
  const started = await b.call(address, { body: { action: 'start', password: 'correct horse battery' } });
  assert.equal(started.status, 200, JSON.stringify(started.json));
  const confirmed = await b.call(address, { body: { action: 'confirm', code: codeIn(emails.at(-1)) } });
  assert.equal(confirmed.status, 200, JSON.stringify(confirmed.json));
  return b;
}

// ---------------------------------------------------------------------------
// The quota
// ---------------------------------------------------------------------------

test('ordinary email stops at 90, reserved at 100', async () => {
  setUsed(89);
  assert.equal((await emailQuotaState(EMAIL_KINDS.ordinary, NOON)).resting, false);
  setUsed(90);
  assert.deepEqual(await emailQuotaState(EMAIL_KINDS.ordinary, NOON), { resting: true, until: MIDNIGHT });
  assert.equal((await emailQuotaState(EMAIL_KINDS.reserved, NOON)).resting, false);
  setUsed(100);
  assert.equal((await emailQuotaState(EMAIL_KINDS.reserved, NOON)).resting, true);
});

test('a new UTC day counts from 0, and the settings move the cut-offs', async () => {
  setUsed(100);
  assert.equal((await emailQuotaState(EMAIL_KINDS.ordinary, Date.parse('2026-12-03T00:00:01Z'))).resting, false);
  process.env.EMAIL_DAILY_LIMIT = '3000';
  process.env.EMAIL_RESERVE = '50';
  setUsed(2949);
  assert.equal((await emailQuotaState(EMAIL_KINDS.ordinary, NOON)).resting, false);
  setUsed(2950);
  assert.equal((await emailQuotaState(EMAIL_KINDS.ordinary, NOON)).resting, true);
});

test('whole-number headers are kept, others change nothing, and the higher figure wins', async () => {
  await recordSend({ ok: true, headers: new Headers({ 'x-resend-daily-quota': '42', 'x-resend-monthly-quota': '700' }), errorName: null }, NOON);
  assert.equal(db.table(TABLES.quota)[0].daily_used, 42);
  await recordSend({ ok: true, headers: new Headers({ 'x-resend-daily-quota': '0.5' }), errorName: null }, NOON);
  await recordSend({ ok: true, headers: new Headers({ 'x-resend-daily-quota': '40' }), errorName: null }, NOON);
  const row = db.table(TABLES.quota)[0];
  assert.equal(row.daily_used, 42);
  assert.equal(row.monthly_used, 700);
  assert.equal(row.updated_by, 'site.example');
});

test('daily_quota_exceeded blocks both kinds until 00:00 UTC; rate_limit_exceeded blocks nothing', async () => {
  assert.equal(await recordSend({ ok: false, headers: new Headers(), errorName: 'rate_limit_exceeded' }, NOON), null);
  assert.equal((await emailQuotaState(EMAIL_KINDS.reserved, NOON)).resting, false);
  assert.equal(await recordSend({ ok: false, headers: new Headers(), errorName: 'daily_quota_exceeded' }, NOON), MIDNIGHT);
  assert.deepEqual(await emailQuotaState(EMAIL_KINDS.reserved, NOON), { resting: true, until: MIDNIGHT });
});

test('after monthly_quota_exceeded, one probe after 24 hours, and a send that goes through clears it', async () => {
  await recordSend({ ok: false, headers: new Headers(), errorName: 'monthly_quota_exceeded' }, NOON);
  assert.equal((await emailQuotaState(EMAIL_KINDS.reserved, NOON + 1000)).resting, true);
  const dayLater = NOON + 24 * 60 * 60 * 1000 + 1000;
  assert.equal((await emailQuotaState(EMAIL_KINDS.reserved, dayLater)).resting, false);
  await recordSend({ ok: true, headers: new Headers(), errorName: null }, dayLater);
  assert.equal(db.table(TABLES.quota)[0].monthly_blocked, false);
});

// ---------------------------------------------------------------------------
// Confirming an address
// ---------------------------------------------------------------------------

test('confirming by code, then status says so, masked', async () => {
  const b = await confirmEmail();
  const status = await b.call(address, { method: 'GET' });
  assert.equal(status.json.confirmed, true);
  assert.equal(status.json.address, 'o***r@example.com');
  assert.match(emails[0].subject, /^Confirm your email address: \d{6}$/);
  // OneLink: the account page is the editor, /edit (config.js LINK_PATHS).
  assert.match(emails[0].text, /https:\/\/site\.example\/edit\?emailConfirm=/);
});

test('confirming by link works from any browser signed in to the same account', async () => {
  const b = browser();
  await b.call(address, { body: { action: 'start', password: 'correct horse battery' } });
  const token = linkTokenIn(emails[0], /emailConfirm=([A-Za-z0-9_-]+)/);
  const confirmed = await browser().call(address, { body: { action: 'confirm', link: token } });
  assert.equal(confirmed.json.confirmed, true);
  const again = await browser().call(address, { body: { action: 'confirm', link: token } });
  assert.equal(again.json.error, 'email_link_expired');
});

test('a wrong password, a wrong code, and a changed address are refused', async () => {
  const b = browser();
  assert.equal((await b.call(address, { body: { action: 'start', password: 'nope' } })).json.error, 'password_wrong');
  await b.call(address, { body: { action: 'start', password: 'correct horse battery' } });
  assert.equal((await b.call(address, { body: { action: 'confirm', code: '000000' === codeIn(emails[0]) ? '111111' : '000000' } })).json.error, 'code_wrong');
  ACCOUNT.email = 'new@example.com';
  assert.equal((await b.call(address, { body: { action: 'confirm', code: codeIn(emails[0]) } })).json.error, 'email_changed');
});

test('Confirm my email is refused at 90 without reaching Resend', async () => {
  setUsed(90, { day: new Date().toISOString().slice(0, 10) });
  const started = await browser().call(address, { body: { action: 'start', password: 'correct horse battery' } });
  assert.equal(started.status, 503);
  assert.equal(started.json.error, 'email_quota_reached');
  assert.equal(emails.length, 0);
  assert.equal(db.table(TABLES.codes).length, 0);
});

test('a confirmation stops holding when the account changes its email', async () => {
  const b = await confirmEmail();
  ACCOUNT.email = 'other@example.com';
  assert.equal((await b.call(address, { method: 'GET' })).json.confirmed, false);
});

test('an account with no password needs a recent sign-in instead', async () => {
  host.asksPassword = async () => false;
  const stale = await browser().call(address, { body: { action: 'start' } });
  assert.equal(stale.json.error, 'reauth_needed');
  host.sessionFresh = async () => true;
  const b = browser();
  assert.equal((await b.call(address, { method: 'GET' })).json.asksPassword, false);
  assert.equal((await b.call(address, { body: { action: 'start' } })).json.sent, true);
  assert.equal((await b.call(address, { body: { action: 'confirm', code: codeIn(emails.at(-1)) } })).json.confirmed, true);
});

test('adding an address, where the project had none, saves it and emails a code', async () => {
  ACCOUNT.email = null;
  const b = browser();
  assert.equal((await b.call(address, { body: { action: 'set', email: 'pup@example.com', password: 'correct horse battery' } })).json.error, 'bad_request');
  host.canSetEmail = async () => true;
  const before = await b.call(address, { method: 'GET' });
  assert.equal(before.json.address, null);
  assert.equal(before.json.canSetEmail, true);
  assert.equal((await b.call(address, { body: { action: 'set', email: 'not an email', password: 'correct horse battery' } })).json.error, 'email_invalid');
  assert.equal((await b.call(address, { body: { action: 'set', email: 'pup@example.com', password: 'wrong' } })).json.error, 'password_wrong');
  assert.equal((await b.call(address, { body: { action: 'set', email: 'taken@example.com', password: 'correct horse battery' } })).json.error, 'email_in_use');
  const set = await b.call(address, { body: { action: 'set', email: ' Pup@Example.com ', password: 'correct horse battery' } });
  assert.equal(set.json.sent, true, JSON.stringify(set.json));
  assert.equal(ACCOUNT.email, 'pup@example.com');
  assert.equal(emails.at(-1).to[0], 'pup@example.com');
  assert.equal((await b.call(address, { body: { action: 'confirm', code: codeIn(emails.at(-1)) } })).json.confirmed, true);
});

test('changing a confirmed address drops the confirmation; a quota refusal still saves it', async () => {
  host.canSetEmail = async () => true;
  const b = await confirmEmail();
  setUsed(90, { day: new Date().toISOString().slice(0, 10) });
  const changed = await b.call(address, { body: { action: 'set', email: 'new@example.com', password: 'correct horse battery' } });
  assert.equal(changed.status, 200);
  assert.equal(changed.json.sent, false);
  assert.equal(changed.json.sendError, 'email_quota_reached');
  assert.equal(changed.json.confirmed, false);
  assert.equal(changed.json.resting, true);
  assert.equal(ACCOUNT.email, 'new@example.com');
  assert.equal(db.table(TABLES.confirmed).length, 0);
});

// ---------------------------------------------------------------------------
// Sign-in step
// ---------------------------------------------------------------------------

test('a sign-in code works only for its flow, and the link only in the browser that asked', async () => {
  await confirmEmail();
  const asking = browser();
  const sent = await asking.call((request, response) => sendSignInEmail(request, response, { account: { ...ACCOUNT }, flow: 'challenge-one-abcdef' }));
  assert.equal(sent.json.sent, true);
  const email = emails.at(-1);
  assert.match(email.subject, /^Your sign-in code: \d{6}$/);
  assert.equal(await signInCodeRight({ account: { ...ACCOUNT }, flow: 'challenge-two-abcdef', typed: codeIn(email) }), false);
  const token = linkTokenIn(email, /\/login#email=([A-Za-z0-9_-]+)/);
  const elsewhere = await browser().call((request, response) => signInWithLink(request, response, token));
  assert.equal(elsewhere.json.error, 'email_link_other_browser');
  assert.ok(asking.jar.has(BROWSER_COOKIE));
  const here = await asking.call((request, response) => signInWithLink(request, response, token));
  assert.equal(here.status, 200, JSON.stringify(here.json));
  assert.deepEqual(signedIn, { id: ACCOUNT.id, how: 'email' });
});

test('a right sign-in code is spent once', async () => {
  await confirmEmail();
  await browser().call((request, response) => sendSignInEmail(request, response, { account: { ...ACCOUNT }, flow: 'challenge-one-abcdef' }));
  const code = codeIn(emails.at(-1));
  assert.equal(await signInCodeRight({ account: { ...ACCOUNT }, flow: 'challenge-one-abcdef', typed: code }), true);
  assert.equal(await signInCodeRight({ account: { ...ACCOUNT }, flow: 'challenge-one-abcdef', typed: code }), false);
});

// ---------------------------------------------------------------------------
// Password reset
// ---------------------------------------------------------------------------

test('reset by code: send, check, finish; signed in, and a notice goes out', async () => {
  await confirmEmail();
  const b = browser();
  const sent = await b.call(reset, { body: { action: 'send', identifier: 'Otter' } });
  assert.equal(sent.json.sent, true);
  const checked = await b.call(reset, { body: { action: 'check', flow: sent.json.flow, code: codeIn(emails.at(-1)) } });
  assert.deepEqual(checked.json, { ok: true, proven: true, secondFactor: false });
  const short = await b.call(reset, { body: { action: 'finish', flow: sent.json.flow, newPassword: 'short' } });
  assert.equal(short.json.error, 'password_short');
  const done = await b.call(reset, { body: { action: 'finish', flow: sent.json.flow, newPassword: 'a much better password' } });
  assert.equal(done.json.signedIn, true);
  assert.equal(passwords.get(ACCOUNT.id), 'a much better password');
  assert.deepEqual(signedIn, { id: ACCOUNT.id, how: 'email-reset' });
  assert.equal(emails.at(-1).subject, 'Your password was reset');
  assert.match(emails.at(-1).text, /GFTV Test account otter/);
  const replay = await b.call(reset, { body: { action: 'finish', flow: sent.json.flow, newPassword: 'another long password' } });
  assert.equal(replay.json.error, 'flow_expired');
});

test('reset by link carries on in the asking browser with a new flow', async () => {
  await confirmEmail();
  const b = browser();
  const sent = await b.call(reset, { body: { action: 'send', identifier: 'otter' } });
  const token = linkTokenIn(emails.at(-1), /\/reset#email=([A-Za-z0-9_-]+)/);
  assert.equal((await browser().call(reset, { body: { action: 'link', link: token } })).json.error, 'email_link_other_browser');
  const followed = await b.call(reset, { body: { action: 'link', link: token } });
  assert.equal(followed.json.proven, true);
  assert.notEqual(followed.json.flow, sent.json.flow);
  assert.equal((await b.call(reset, { body: { action: 'finish', flow: sent.json.flow, newPassword: 'a much better password' } })).json.error, 'flow_expired');
  assert.equal((await b.call(reset, { body: { action: 'finish', flow: followed.json.flow, newPassword: 'a much better password' } })).json.signedIn, true);
});

test('an unknown name, or one with no confirmed email, gets the same answer and no email', async () => {
  const unknown = await browser().call(reset, { body: { action: 'send', identifier: 'nobody' } });
  const unconfirmed = await browser().call(reset, { body: { action: 'send', identifier: 'otter' } });
  assert.deepEqual(Object.keys(unknown.json).sort(), ['flow', 'ok', 'sent']);
  assert.deepEqual(Object.keys(unconfirmed.json).sort(), ['flow', 'ok', 'sent']);
  assert.equal(emails.length, 0);
  assert.equal((await browser().call(reset, { body: { action: 'check', flow: unknown.json.flow, code: '123456' } })).json.error, 'code_wrong');
});

test('with 2FA on, finishing a reset also needs the second factor', async () => {
  await confirmEmail();
  host.secondFactorRequired = async () => true;
  host.secondFactorRight = async (account, body) => body.factorCode === '246810';
  const b = browser();
  const sent = await b.call(reset, { body: { action: 'send', identifier: 'otter' } });
  const checked = await b.call(reset, { body: { action: 'check', flow: sent.json.flow, code: codeIn(emails.at(-1)) } });
  assert.equal(checked.json.secondFactor, true);
  assert.equal((await b.call(reset, { body: { action: 'finish', flow: sent.json.flow, newPassword: 'a much better password', factorCode: '000000' } })).json.error, 'code_wrong');
  assert.equal((await b.call(reset, { body: { action: 'finish', flow: sent.json.flow, newPassword: 'a much better password', factorCode: '246810' } })).json.signedIn, true);
});

test('reset email is offered at 90 but not at 100', async () => {
  await confirmEmail();
  const today = new Date().toISOString().slice(0, 10);
  setUsed(90, { day: today });
  const status = await browser().call(reset, { body: { action: 'status' } });
  assert.equal(status.json.emailQuota.resting, false);
  assert.equal((await browser().call(reset, { body: { action: 'send', identifier: 'otter' } })).json.sent, true);
  setUsed(100, { day: today });
  const refused = await browser().call(reset, { body: { action: 'send', identifier: 'otter' } });
  assert.equal(refused.json.error, 'email_quota_reached');
});

test('five wrong codes end a reset', async () => {
  await confirmEmail();
  const b = browser();
  const sent = await b.call(reset, { body: { action: 'send', identifier: 'otter' } });
  const right = codeIn(emails.at(-1));
  const wrong = right === '000000' ? '111111' : '000000';
  for (let attempt = 0; attempt < 5; attempt += 1) {
    await b.call(reset, { body: { action: 'check', flow: sent.json.flow, code: wrong } });
  }
  assert.equal((await b.call(reset, { body: { action: 'check', flow: sent.json.flow, code: right } })).json.error, 'code_wrong');
});

// ---------------------------------------------------------------------------
// Web-standard handlers (web.js)
// ---------------------------------------------------------------------------

function webRequest(path, { method = 'POST', body, cookie = '', origin = 'https://site.example' } = {}) {
  const headers = { origin, cookie };
  if (body !== undefined) {
    headers['content-type'] = 'application/json';
  }
  let text;
  if (body !== undefined) {
    text = JSON.stringify(body);
  }
  return new Request(`https://site.example${path}`, { method, headers, body: text });
}

test('the routes run inside Web-standard handlers, cookies and all', async () => {
  const addressRoute = webHandler(address);
  const resetRoute = webHandler(reset);
  const status = await addressRoute(webRequest('/api/email/address', { method: 'GET' }));
  assert.equal(status.status, 200);
  assert.equal((await status.json()).address, 'o***r@example.com');
  const started = await addressRoute(webRequest('/api/email/address', { body: { action: 'start', password: 'correct horse battery' } }));
  assert.equal((await started.json()).sent, true);
  await addressRoute(webRequest('/api/email/address', { body: { action: 'confirm', code: codeIn(emails.at(-1)) } }));

  const sent = await resetRoute(webRequest('/api/email/reset', { body: { action: 'send', identifier: 'otter' } }));
  const browserCookie = sent.headers.getSetCookie().find((cookie) => cookie.startsWith(`${BROWSER_COOKIE}=`));
  assert.ok(browserCookie, 'the asking browser gets its cookie');
  assert.match(browserCookie, /HttpOnly; Secure; SameSite=Strict/);
  const token = linkTokenIn(emails.at(-1), /\/reset#email=([A-Za-z0-9_-]+)/);
  const followed = await resetRoute(webRequest('/api/email/reset', { body: { action: 'link', link: token }, cookie: browserCookie.split(';')[0] }));
  assert.equal((await followed.json()).proven, true);
});

test('a Web-standard handler keeps the origin check, and a route that never answers is a 500', async () => {
  const refused = await webHandler(reset)(webRequest('/api/email/reset', { body: { action: 'status' }, origin: 'https://evil.example' }));
  assert.equal(refused.status, 403);
  assert.equal((await refused.json()).error, 'bad_origin');
  const silent = await webHandler(async () => {})(webRequest('/x', { method: 'GET' }));
  assert.equal(silent.status, 500);
});

// ---------------------------------------------------------------------------
// Words
// ---------------------------------------------------------------------------

test('every language has every email string', () => {
  const tables = allTables();
  for (const key of Object.keys(tables.en)) {
    for (const [locale, table] of Object.entries(tables)) {
      const base = key.replace(/\.(one|other)$/, '');
      assert.ok(key in table || `${base}.other` in table, `${locale} lacks ${key}`);
    }
  }
});

// ---------------------------------------------------------------------------
// OneLink: removing the address, the real host.js, passkeys in a reset
// ---------------------------------------------------------------------------

test('removing the address takes it off, with its confirmation and any code on its way', async () => {
  const cleared = [];
  host.clearEmail = async (account) => {
    cleared.push(account.id);
    ACCOUNT.email = null;
  };
  const b = await confirmEmail();
  assert.equal((await b.call(address, { body: { action: 'clear', password: 'correct horse battery' } })).json.error, 'bad_request');
  host.canSetEmail = async () => true;
  await b.call(address, { body: { action: 'start', password: 'correct horse battery' } });
  assert.equal(db.table(TABLES.codes).length, 1);
  assert.equal((await b.call(address, { body: { action: 'clear', password: 'wrong' } })).json.error, 'password_wrong');
  assert.equal(cleared.length, 0);
  const done = await b.call(address, { body: { action: 'clear', password: 'correct horse battery' } });
  assert.equal(done.status, 200, JSON.stringify(done.json));
  assert.equal(done.json.address, null);
  assert.equal(done.json.confirmed, false);
  assert.deepEqual(cleared, [ACCOUNT.id]);
  assert.equal(db.table(TABLES.confirmed).length, 0);
  assert.equal(db.table(TABLES.codes).length, 0);
});

const PAGES = 'gftvonelink_pages';
const PAGE = { id: ACCOUNT.id, slug: 'otter', status: 'active', email: 'otter@example.com', email_locale: 'zh', totp_secret: null };

test('host.js: pages are accounts, by page name or email, live ones only, in their saved language', async () => {
  db.table(PAGES).push({ ...PAGE }, { ...PAGE, id: '00000000-0000-4000-8000-000000000002', slug: 'pup', status: 'pending', email: 'pup@example.com', email_locale: null });
  assert.deepEqual(await realHost.loadAccount(ACCOUNT.id), { id: ACCOUNT.id, email: 'otter@example.com', username: 'otter', locale: 'zh-SG', siteLocale: 'zh' });
  assert.equal((await realHost.findAccountForReset('otter@example.com')).id, ACCOUNT.id);
  assert.equal((await realHost.findAccountForReset('otter')).id, ACCOUNT.id);
  assert.equal(await realHost.findAccountForReset('pup'), null);
  assert.equal(await realHost.findAccountForReset('pup@example.com'), null);
  assert.equal(await realHost.findAccountForReset('nobody@example.com'), null);
  assert.equal(await realHost.passwordProblem(null, 'short'), 'password_too_short');
  assert.equal(await realHost.passwordProblem(null, 'a much better password'), null);
});

test('host.js: the language the page shows is remembered, and id and tl emails go in English', async () => {
  db.table(PAGES).push({ ...PAGE, email_locale: null });
  const account = await realHost.loadAccount(ACCOUNT.id);
  assert.equal(account.locale, 'en');
  await realHost.rememberLocale({ headers: { 'x-email-locale': 'klingon' } }, account);
  assert.equal(db.table(PAGES)[0].email_locale, null);
  await realHost.rememberLocale({ headers: { 'x-email-locale': 'ms' } }, account);
  assert.equal((await realHost.loadAccount(ACCOUNT.id)).locale, 'ms');
  await realHost.rememberLocale({ headers: { 'x-email-locale': 'tl' } }, account);
  assert.equal((await realHost.loadAccount(ACCOUNT.id)).locale, 'tl');
  assert.match(emailText('tl', 'email.confirm-subject'), /^Confirm your email address$/);
});

test('with 2FA on, a reset says which second steps the page has, and offers its passkey only once the email is proven', async () => {
  await confirmEmail();
  host.secondFactorRequired = async () => true;
  host.secondFactors = async () => ({ totp: false, passkey: true });
  host.passkeyOptions = async () => ({ challenge: 'passkey-challenge' });
  host.secondFactorRight = async (account, body) => body.factor === 'passkey' && body.factorResponse === 'signed';
  const b = browser();
  const sent = await b.call(reset, { body: { action: 'send', identifier: 'otter' } });
  assert.equal((await b.call(reset, { body: { action: 'passkey-options', flow: sent.json.flow } })).json.error, 'flow_expired');
  const checked = await b.call(reset, { body: { action: 'check', flow: sent.json.flow, code: codeIn(emails.at(-1)) } });
  assert.deepEqual(checked.json.factors, { totp: false, passkey: true });
  assert.deepEqual((await b.call(reset, { body: { action: 'passkey-options', flow: sent.json.flow } })).json.options, { challenge: 'passkey-challenge' });
  const finish = { action: 'finish', flow: sent.json.flow, newPassword: 'a much better password', factor: 'passkey' };
  assert.equal((await b.call(reset, { body: { ...finish, factorResponse: 'forged' } })).json.error, 'code_wrong');
  assert.equal((await b.call(reset, { body: { ...finish, factorResponse: 'signed' } })).json.signedIn, true);
});

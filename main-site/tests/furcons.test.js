// "I'll be attending": reading GFTV FURST (api/_lib/furcons.js), the daily
// and admin refetch, the picker's list, the home page's next seven days, and
// the cons a page owner picks showing on their public page.
//
// The sheet is never fetched: global fetch is swapped for one that answers
// from the small CSVs below, laid out like the real tabs.

import { browser } from './harness.js';
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import bcrypt from 'bcryptjs';
import { useTestClient } from '../api/_lib/supabase.js';
import { createFakeDb } from './fake-db.js';
import { totpAt, generateTotpSecret } from '../api/_lib/totp.js';
import { forgetBlockedDomains, forgetAllowedDomains, forgetBlockedPatterns, forgetReviewPatterns } from '../api/_lib/guards.js';
import { parseCsv, parseDay, parseRange, rowDates, parseYearSheet, parseHelloSheet, matchHelloEntry, furconId, forgetCatalogue, furconEnded } from '../api/_lib/furcons.js';
import { regionCountry } from '../api/_lib/regions.js';

import register from '../api/auth/register.js';
import enrol from '../api/auth/enrol.js';
import mePage from '../api/me/page.js';
import publicPage from '../api/public/page.js';
import publicFurcons from '../api/public/furcons.js';
import adminAuth from '../api/admin/auth.js';
import adminFurcons from '../api/admin/furcons.js';
import cronFurcons from '../api/cron/furcons.js';
import render from '../api/render.js';

// --- the sheet ------------------------------------------------------------------

const HTMLVIEW = `<script>items.push({name: "Hello!", pageUrl: "https:\\/\\/x", gid: "111",initialSheet: false});
items.push({name: "GFTV Events", pageUrl: "https:\\/\\/x", gid: "222",initialSheet: false});
items.push({name: "2027", pageUrl: "https:\\/\\/x", gid: "2027",initialSheet: false});
items.push({name: "2026", pageUrl: "https:\\/\\/x", gid: "2026",initialSheet: false});
items.push({name: "2021", pageUrl: "https:\\/\\/x", gid: "2021",initialSheet: false});
items.push({name: "2019", pageUrl: "https:\\/\\/x", gid: "2019",initialSheet: false});</script>`;

const YEAR_2026 = `,2026,,,,,,,,,,
,TO HOLD,COMPLETED,,,CLOSED,,,,,,
,58,174,2,4,5,,"Sunday, 6 December 2026",,,,
,Region,Furcons,,,Status,Start date,End date,Online,Coverage,Links
,Singapore,Little Island Furcon 小岛兽聚,,,Completed,13 Jun ,14 Jun ,18 Jan ,,"Online (LIFCO), In person (LIFC)"
NEW,Brazil,Patas,,,To Hold,11 Dec ,13 Dec ,,,https://www.instagram.com/eventopatas/
,Malaysia,Furs Upon Malaysia,,,To Hold,11 Dec ,13 Dec ,,:),
,Taiwan**,Furry Tea Party 以茶会毛,,,Cancelled,-,-,,,https://example.org/ftp
,Australia,Paws Outdoors,,,Deferred,21 May ,24 May ,,,
,China,Animal Only 幻毛祭,,,To Hold,-,-,-,,QQ: 690777912
,New Zealand,Year End Bash,,,To Hold,30 Dec ,2 Jan ,,,
,,,,,,,,,,
,,,,,,,,,,`;

const YEAR_2027 = `,Region,Furcons,,,Status,Start date,End date,Online,Coverage,Links
,Singapore,Little Island Furcon 小岛兽聚,,,To Hold,19 Jun ,20 Jun ,18 Jan ,,
,Hong Kong SAR,Harbour Howl,,,To Hold,24 April,25 April,,,https://example.org/hh
,United States,Anthrocon,,,To Hold,2 Jul ,5 Jul ,,,https://www.anthrocon.org/`;

const YEAR_2021 = `,Region,Furcons,,,Status,Date,,Online Cons,,Links
,Australia,Furry Down Under,,,Completed,7 - 9 May ,,-,,https://twitter.com/FurDUcon
,Czechia,Czech Furry Weekend,,,Completed,30 Jul - 1 Aug,,-,,
,Japan,JMoF,,,Cancelled,Jan 11 - 12,,-,,`;

const HELLO = `,GFTV FURST,,,,,,,,
,0,Region(s),Ongoing Event(s) Now,,Start When?,,,,
,,No Regions,No Events Ongoing,,None,,2,In this spreadsheet,
,,,,,,,,,
,Upcoming Cons (7 Days),,,,,,,,
,When?,Region(s),Con Name(s),,,,,,
,11 Dec ,Brazil,Patas,,,,Legends,To Hold,A furcon will hold this year.
,11 Dec ,Malaysia,Furs Upon Malaysia,,,,,Deferred,
,,,,,,,,Cancelled,A furcon will not hold this year.
,Cons before GFTV 13th Anni (17th August),,,,,,,,`;

let tabs;
let fetched;
const realFetch = globalThis.fetch;

function serveSheet() {
  tabs = { htmlview: HTMLVIEW, 111: HELLO, 2026: YEAR_2026, 2027: YEAR_2027, 2021: YEAR_2021, 2019: YEAR_2021 };
  fetched = [];
  globalThis.fetch = async (url) => {
    const address = String(url);
    fetched.push(address);
    let body;
    if (address.endsWith('/htmlview')) {
      body = tabs.htmlview;
    } else {
      const gid = new URL(address).searchParams.get('gid');
      body = tabs[gid];
    }
    if (body === undefined || body === null) {
      return new Response('nope', { status: 404 });
    }
    if (body instanceof Error) {
      throw body;
    }
    return new Response(body, { status: 200 });
  };
}

let fake;
beforeEach(() => {
  fake = createFakeDb();
  useTestClient(fake);
  forgetBlockedDomains();
  forgetAllowedDomains();
  forgetBlockedPatterns();
  forgetReviewPatterns();
  forgetCatalogue();
  serveSheet();
  process.env.CRON_SECRET = 'cron-secret';
});

afterEach(() => {
  globalThis.fetch = realFetch;
  delete process.env.CRON_SECRET;
});

async function makePage(b, name = 'augy') {
  const reg = await b.call(register, { method: 'POST', body: { slug: name, password: 'correct horse battery' } });
  assert.equal(reg.status, 200, reg.body);
  const start = await b.call(enrol, { method: 'POST', body: { challenge: reg.json.challenge, action: 'totp-start' } });
  const done = await b.call(enrol, { method: 'POST', body: { challenge: reg.json.challenge, action: 'totp-finish', code: totpAt(start.json.secret) } });
  assert.equal(done.status, 200, done.body);
}

async function makeStaff(username, role) {
  const secret = generateTotpSecret();
  fake.table('gftvhello_users').push({
    id: crypto.randomUUID(),
    username,
    display_name: username,
    email: `${username}@gftv.asia`,
    password_hash: await bcrypt.hash('staff password 1', 10),
    is_admin: role === 'admin',
    is_editor: role === 'editor',
    is_approved: true,
    totp_secret: secret,
  });
  const b = browser();
  const step = await b.call(adminAuth, { method: 'POST', body: { action: 'login', identifier: username, password: 'staff password 1' } });
  await b.call(adminAuth, { method: 'POST', body: { action: 'verify', challenge: step.json.challenge, method: 'totp', code: totpAt(secret) } });
  return b;
}

const runCron = () => browser().call(cronFurcons, { headers: { authorization: 'Bearer cron-secret' } });

// --- reading the sheet ---------------------------------------------------------

test('furcons: dates as the sheet writes them', () => {
  assert.deepEqual(parseDay('20 Jun ', 2026), { year: 2026, month: 6, day: 20 });
  assert.deepEqual(parseDay('24 April', 2027), { year: 2027, month: 4, day: 24 });
  assert.deepEqual(parseDay('03 Sep 2026', 2025), { year: 2026, month: 9, day: 3 });
  assert.deepEqual(parseDay('Jun 20', 2026), { year: 2026, month: 6, day: 20 });
  assert.equal(parseDay('31 Feb', 2026), null, 'not a real day');
  assert.equal(parseDay('Mayday 3', 2026), null);
  assert.equal(parseDay('-', 2026), null);

  assert.deepEqual(rowDates({ startText: '11 Dec ', endText: '13 Dec ' }, 2026), { start: '2026-12-11', end: '2026-12-13', text: null });
  assert.deepEqual(rowDates({ startText: '30 Dec', endText: '2 Jan' }, 2026), { start: '2026-12-30', end: '2027-01-02', text: null }, 'runs into the next year');
  assert.deepEqual(rowDates({ startText: '8 Mar', endText: '' }, 2026), { start: '2026-03-08', end: '2026-03-08', text: null }, 'one day');
  assert.deepEqual(rowDates({ startText: '-', endText: '-' }, 2026), { start: null, end: null, text: null });
  assert.deepEqual(rowDates({ dateText: 'October 2021' }, 2020), { start: null, end: null, text: 'October 2021' });

  assert.deepEqual(parseRange('7 - 9 May ', 2021), { start: { year: 2021, month: 5, day: 7 }, end: { year: 2021, month: 5, day: 9 } });
  assert.deepEqual(parseRange('7 - 9 May 2021', 2020).start, { year: 2021, month: 5, day: 7 }, 'a year in the cell wins');
  assert.deepEqual(parseRange('30 Jul - 1 Aug', 2021).end, { year: 2021, month: 8, day: 1 });
  assert.deepEqual(parseRange('Jan 11 - 12', 2021), { start: { year: 2021, month: 1, day: 11 }, end: { year: 2021, month: 1, day: 12 } });
});

test('furcons: regions to flags', () => {
  assert.equal(regionCountry('Singapore'), 'sg');
  assert.equal(regionCountry('Taiwan**'), 'tw');
  assert.equal(regionCountry('Hong Kong SAR'), 'hk');
  assert.equal(regionCountry('United States'), 'us');
  assert.equal(regionCountry('South Korea'), 'kr');
  assert.equal(regionCountry('Czechia'), 'cz');
  assert.equal(regionCountry('Russia'), 'ru');
  assert.equal(regionCountry('United Kingdom'), 'gb');
  assert.equal(regionCountry('Singapore / Malaysia'), null, 'two places, no single flag');
  assert.equal(regionCountry(''), null);
});

test('furcons: a year tab, found by its column heads', () => {
  const cons = parseYearSheet(parseCsv(YEAR_2026), 2026);
  assert.equal(cons.length, 7, 'header rows, stats and blank rows are skipped');
  const lifc = cons.find((con) => con.name.startsWith('Little Island'));
  assert.deepEqual(
    { country: lifc.country, status: lifc.status, start: lifc.start_date, end: lifc.end_date, online: lifc.online, info: lifc.info },
    { country: 'sg', status: 'Completed', start: '2026-06-13', end: '2026-06-14', online: '18 Jan', info: 'Online (LIFCO), In person (LIFC)' },
  );
  assert.equal(lifc.id, furconId(2026, 'Little Island Furcon 小岛兽聚'));
  assert.equal(lifc.id, furconId(2026, '  little island furcon  小岛兽聚 '), 'the id ignores case and spacing');
  assert.equal(cons.find((con) => con.name === 'Furs Upon Malaysia').coverage, 'planned');
  const tbd = cons.find((con) => con.name.startsWith('Animal Only'));
  assert.equal(tbd.start_date, null);
  assert.equal(tbd.online, null, '"-" is nothing');
  assert.equal(cons.find((con) => con.name === 'Year End Bash').end_date, '2027-01-02');

  const old = parseYearSheet(parseCsv(YEAR_2021), 2021);
  assert.deepEqual(old.map((con) => [con.start_date, con.end_date]), [['2021-05-07', '2021-05-09'], ['2021-07-30', '2021-08-01'], ['2021-01-11', '2021-01-12']]);
  assert.deepEqual(parseYearSheet(parseCsv('a,b,c\n1,2,3'), 2026), [], 'no header, no cons');
});

test('furcons: the Hello! tab, and matching its entries to cons', () => {
  const hello = parseHelloSheet(parseCsv(HELLO));
  assert.deepEqual(hello.ongoing, [], '"No Events Ongoing" is no event');
  assert.deepEqual(hello.upcoming, [
    { when: '11 Dec', region: 'Brazil', name: 'Patas' },
    { when: '11 Dec', region: 'Malaysia', name: 'Furs Upon Malaysia' },
  ]);
  const cons = parseYearSheet(parseCsv(YEAR_2026), 2026);
  const patas = matchHelloEntry(hello.upcoming[0], cons, '2026-12-06');
  assert.equal(patas.id, furconId(2026, 'Patas'));
  assert.equal(patas.country, 'br');
  assert.equal(patas.end, '2026-12-13');
  // "4 Jan" read in December is next January.
  assert.equal(matchHelloEntry({ when: '4 Jan', region: 'Japan', name: 'Nope' }, cons, '2026-12-30').date, '2027-01-04');

  assert.equal(furconEnded({ year: 2026, end_date: '2026-12-05' }, '2026-12-06'), true);
  assert.equal(furconEnded({ year: 2026, end_date: '2026-12-06' }, '2026-12-06'), false, 'on its last day it is still on');
  assert.equal(furconEnded({ year: 2026, end_date: null, start_date: null }, '2026-12-06'), false, 'no date: on until its year is over');
  assert.equal(furconEnded({ year: 2025, end_date: null, start_date: null }, '2026-12-06'), true);
});

// --- refetching ----------------------------------------------------------------

test('furcons: the daily refetch saves every year tab from 2020 and the next seven days', async () => {
  assert.equal((await browser().call(cronFurcons, { headers: { authorization: 'Bearer wrong' } })).status, 401);
  assert.equal(fake.table('gftvonelink_furcons').length, 0);

  const ran = await runCron();
  assert.equal(ran.status, 200, ran.body);
  assert.deepEqual(ran.json.years, { 2021: 3, 2026: 7, 2027: 3 }, 'the 2019 tab is before 2020 and left out');
  assert.equal(fake.table('gftvonelink_furcons').length, 13);
  assert.ok(!fetched.some((address) => address.includes('gid=2019')), '2019 is not even fetched');
  assert.ok(!fetched.some((address) => address.includes('gid=222')), 'the events tab is not a year');

  const sync = fake.table('gftvonelink_settings').find((row) => row.key === 'furcons_sync').value;
  assert.equal(sync.trigger, 'cron');
  assert.equal(sync.upcoming.length, 2);
  assert.equal(sync.upcoming[1].coverage, 'planned');

  // A con that drops off its tab is marked gone, not deleted; one tab that
  // fails leaves its cons as they were.
  tabs[2026] = YEAR_2026.replace(/\n,Australia,Paws Outdoors[^\n]*/, '');
  tabs[2027] = new Error('timed out');
  const again = await runCron();
  assert.equal(again.status, 200);
  assert.equal(again.json.errors[0].tab, '2027');
  const rows = fake.table('gftvonelink_furcons');
  assert.equal(rows.length, 13, 'nothing deleted');
  assert.ok(rows.find((con) => con.name === 'Paws Outdoors').gone_at, 'gone from the sheet');
  assert.ok(rows.filter((con) => con.year === 2027).every((con) => con.gone_at === null), 'the tab that failed is untouched');

  // Nothing readable at all: the last good state stays, with the error.
  for (const key of Object.keys(tabs)) {
    tabs[key] = new Error('offline');
  }
  const failed = await runCron();
  assert.equal(failed.json.ok, false);
  const kept = fake.table('gftvonelink_settings').find((row) => row.key === 'furcons_sync').value;
  assert.equal(kept.upcoming.length, 2, 'the last good list is kept');
  assert.ok(kept.lastError);
});

test('furcons: only admins refetch from the dashboard, and not twice in a row', async () => {
  const editor = await makeStaff('ed', 'editor');
  assert.equal((await editor.call(adminFurcons)).json.error, 'admin_only');
  assert.equal((await browser().call(adminFurcons)).status, 401);

  const admin = await makeStaff('boss', 'admin');
  const before = await admin.call(adminFurcons);
  assert.equal(before.json.sync.fetchedAt, null);
  assert.match(before.json.sync.sheetUrl, /^https:\/\/docs\.google\.com\/spreadsheets\/d\//);

  const done = await admin.call(adminFurcons, { method: 'POST', body: { action: 'refetch' } });
  assert.equal(done.status, 200, done.body);
  assert.equal(done.json.sync.total, 13);
  assert.equal(done.json.sync.by, 'boss');
  assert.equal(done.json.sync.upcoming, 2);
  assert.ok(fake.table('gftvonelink_audit_logs').some((entry) => entry.action === 'mod.furcons_refetched'));

  const count = fetched.length;
  const soon = await admin.call(adminFurcons, { method: 'POST', body: { action: 'refetch' } });
  assert.equal(soon.json.recent, true);
  assert.equal(fetched.length, count, 'the sheet is not read again within the cool-down');
  assert.equal((await admin.call(adminFurcons, { method: 'POST', body: { action: 'nope' } })).status, 400);
});

test('furcons: the picker list and the home page week', async () => {
  const empty = await browser().call(publicFurcons);
  assert.deepEqual(empty.json.cons, []);
  await runCron();
  const list = await browser().call(publicFurcons);
  assert.equal(list.json.cons.length, 13);
  assert.equal(list.headers['cache-control'], 'no-store', 'a refetch shows at once');
  const harbour = list.json.cons.find((con) => con.name === 'Harbour Howl');
  assert.deepEqual(Object.keys(harbour).sort(), ['country', 'coverage', 'dateText', 'end', 'id', 'info', 'name', 'online', 'region', 'start', 'status', 'year']);
  assert.equal(harbour.country, 'hk');
  assert.equal(harbour.start, '2027-04-24');

  const week = await browser().call(publicFurcons, { query: { view: 'week' } });
  assert.deepEqual(week.json.upcoming.map((con) => con.name), ['Patas', 'Furs Upon Malaysia']);
  assert.equal(week.json.upcoming[0].country, 'br');
  assert.ok(week.json.fetchedAt);
  assert.equal(week.headers['cache-control'], 'no-store');

  // A refetch on another server instance: this one's list in memory is
  // dropped as soon as the saved fetchedAt changes.
  fake.table('gftvonelink_furcons').find((con) => con.name === 'Harbour Howl').gone_at = new Date().toISOString();
  fake.table('gftvonelink_settings').find((row) => row.key === 'furcons_sync').value.fetchedAt = new Date(Date.now() + 1000).toISOString();
  const after = await browser().call(publicFurcons);
  assert.equal(after.json.cons.length, 12);
});

// --- a page's cons -------------------------------------------------------------

test('furcons: an owner picks cons and their page shows them in date order', async () => {
  await runCron();
  const owner = browser();
  await makePage(owner);
  const patas = furconId(2026, 'Patas');
  const lifc2026 = furconId(2026, 'Little Island Furcon 小岛兽聚');
  const anthrocon = furconId(2027, 'Anthrocon');

  assert.equal((await owner.call(mePage, { method: 'PATCH', body: { attending: 'all' } })).json.error, 'attending_invalid');
  assert.equal((await owner.call(mePage, { method: 'PATCH', body: { attending: ['<script>'] } })).json.error, 'attending_invalid');
  const tooMany = Array.from({ length: 61 }, (_, index) => `2026-${String(index).padStart(10, '0')}`);
  assert.equal((await owner.call(mePage, { method: 'PATCH', body: { attending: tooMany } })).json.error, 'attending_too_many');

  const saved = await owner.call(mePage, { method: 'PATCH', body: { attending: [anthrocon, patas, lifc2026, patas, '2026-0000000000'] } });
  assert.equal(saved.status, 200, saved.body);
  assert.deepEqual(saved.json.page.attending.map((con) => con.id), [lifc2026, patas, anthrocon], 'unknown ids dropped, repeats once, in date order');
  assert.deepEqual(fake.table('gftvonelink_pages')[0].attending_furcons, [anthrocon, patas, lifc2026]);
  assert.equal(saved.json.page.showAttended, true);

  const visible = await browser().call(publicPage, { query: { slug: 'augy' } });
  assert.deepEqual(visible.json.page.attending.map((con) => con.name), ['Little Island Furcon 小岛兽聚', 'Patas', 'Anthrocon']);
  assert.equal(visible.json.page.attending[0].country, 'sg');

  // The server-rendered page carries them too.
  const html = await browser().call(render, { query: { slug: 'augy' } });
  assert.match(html.body, /Anthrocon/);

  // Hiding the ones that are over leaves the 2026 Little Island Furcon out
  // of the public page, but not out of the owner's list.
  const hidden = await owner.call(mePage, { method: 'PATCH', body: { showAttended: false } });
  assert.equal(hidden.json.page.showAttended, false);
  assert.equal(hidden.json.page.attending.length, 3);
  const after = await browser().call(publicPage, { query: { slug: 'augy' } });
  assert.deepEqual(after.json.page.attending.map((con) => con.name), ['Patas', 'Anthrocon']);
  assert.equal(after.json.page.showAttended, false);

  // A con that drops off the sheet still shows on pages that picked it.
  fake.table('gftvonelink_furcons').find((con) => con.id === anthrocon).gone_at = new Date().toISOString();
  assert.ok((await browser().call(publicPage, { query: { slug: 'augy' } })).json.page.attending.some((con) => con.id === anthrocon));

  // Clearing the list.
  const cleared = await owner.call(mePage, { method: 'PATCH', body: { attending: [] } });
  assert.deepEqual(cleared.json.page.attending, []);
});

test('furcons: before migration 019 is run, pages and the editor still load, without cons', async () => {
  fake.missing('gftvonelink_furcons');
  // 020 comes after 019, so its columns are missing too.
  fake.missingColumns('gftvonelink_pages', ['attending_furcons', 'show_attended', 'cons_minimal_coming', 'cons_minimal_attended']);
  const owner = browser();
  await makePage(owner);

  const view = await owner.call(mePage);
  assert.equal(view.status, 200, view.body);
  assert.deepEqual(view.json.page.attending, []);
  const edited = await owner.call(mePage, { method: 'PATCH', body: { displayName: 'Augy' } });
  assert.equal(edited.status, 200, 'other fields still save');
  const picked = await owner.call(mePage, { method: 'PATCH', body: { attending: [furconId(2026, 'Patas')] } });
  assert.equal(picked.status, 503);
  assert.equal(picked.json.error, 'furcons_unavailable');
  const hidden = await owner.call(mePage, { method: 'PATCH', body: { showAttended: false } });
  assert.equal(hidden.json.error, 'furcons_unavailable');

  const visible = await browser().call(publicPage, { query: { slug: 'augy' } });
  assert.equal(visible.status, 200, visible.body);
  assert.deepEqual(visible.json.page.attending, []);
  assert.deepEqual(visible.json.page.consMinimal, { coming: false, attended: false });
  assert.equal((await browser().call(render, { query: { slug: 'augy' } })).status, 200);

  const list = await browser().call(publicFurcons);
  assert.equal(list.status, 503);
  assert.equal(list.json.error, 'furcons_unavailable');
  assert.equal((await browser().call(publicFurcons, { query: { view: 'week' } })).status, 200, 'the home page week reads only the saved state');

  // The daily run reads the sheet, cannot save it, and says why.
  const ran = await runCron();
  assert.equal(ran.status, 200);
  assert.equal(ran.json.ok, false);
  assert.match(ran.json.lastError, /019_furcons\.sql/);
});

test('furcons: each row can show as flags only, and pages load before migration 020 is run', async () => {
  await runCron();
  const owner = browser();
  await makePage(owner);
  const patas = furconId(2026, 'Patas');
  assert.deepEqual((await owner.call(mePage, { method: 'PATCH', body: { attending: [patas] } })).json.page.attending.map((con) => con.id), [patas]);

  const view = await owner.call(mePage);
  assert.deepEqual(view.json.page.consMinimal, { coming: false, attended: false }, 'full pills to start with');

  assert.equal((await owner.call(mePage, { method: 'PATCH', body: { consMinimal: true } })).json.error, 'bad_request');
  assert.equal((await owner.call(mePage, { method: 'PATCH', body: { consMinimal: [true] } })).json.error, 'bad_request');

  const coming = await owner.call(mePage, { method: 'PATCH', body: { consMinimal: { coming: true } } });
  assert.equal(coming.status, 200, coming.body);
  assert.deepEqual(coming.json.page.consMinimal, { coming: true, attended: false });
  const both = await owner.call(mePage, { method: 'PATCH', body: { consMinimal: { attended: true } } });
  assert.deepEqual(both.json.page.consMinimal, { coming: true, attended: true }, 'each row on its own');
  assert.equal(fake.table('gftvonelink_pages')[0].cons_minimal_coming, true);

  const visible = await browser().call(publicPage, { query: { slug: 'augy' } });
  assert.deepEqual(visible.json.page.consMinimal, { coming: true, attended: true });
  const back = await owner.call(mePage, { method: 'PATCH', body: { consMinimal: { coming: false } } });
  assert.deepEqual(back.json.page.consMinimal, { coming: false, attended: true });

  // 019 run, 020 not: the cons still show, as full pills, and the choice says why it cannot save.
  fake.missingColumns('gftvonelink_pages', ['cons_minimal_coming', 'cons_minimal_attended']);
  const before = await browser().call(publicPage, { query: { slug: 'augy' } });
  assert.equal(before.status, 200, before.body);
  assert.deepEqual(before.json.page.attending.map((con) => con.id), [patas]);
  assert.deepEqual(before.json.page.consMinimal, { coming: false, attended: false });
  const editor = await owner.call(mePage);
  assert.equal(editor.status, 200, editor.body);
  assert.deepEqual(editor.json.page.attending.map((con) => con.id), [patas]);
  const refused = await owner.call(mePage, { method: 'PATCH', body: { consMinimal: { coming: true } } });
  assert.equal(refused.status, 503);
  assert.equal(refused.json.error, 'cons_minimal_unavailable');
  assert.equal((await owner.call(mePage, { method: 'PATCH', body: { showAttended: false } })).status, 200, 'the 019 settings still save');
});

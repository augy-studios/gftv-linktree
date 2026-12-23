# main-site

The Vercel project for OneLink GFTV. Static HTML, CSS and ES modules with no
build step, plus Node serverless functions under `api/`. Setup is in the
[project README](../README.md).

## Liquid glass

The header, the toast and the dialogs are liquid glass, to
[`docs/liquid-glass-spec.md`](../docs/liquid-glass-spec.md): they bend the page
behind them in Chromium, and are frosted with lit edges elsewhere. Cards and
link buttons are content, so they stay plain. `js/glass-page.js`, `js/glass-blobs.js` and
`css/liquid-glass.css` are copied from the spec unchanged; `js/glass.js` says
what is glass here. The theme window has the Graphics setting: Low brings back
plain frosted glass.

## Pages

| URL | File | Script |
| --- | --- | --- |
| `/` | `index.html` | `js/pages/home.js` |
| `/register` | `register.html` | `js/pages/register.js` |
| `/login` | `login.html` | `js/pages/login.js` |
| `/reset` | `reset.html` | `js/pages/reset.js` |
| `/edit` | `edit.html` | `js/pages/edit.js` |
| `/admin` | `admin.html` | `js/pages/admin.js` |
| `/privacy` | `privacy.html` | `js/pages/privacy.js` |
| `/team` | `team.html` | `js/pages/team.js` |
| `/<slug>` | `shell/profile.html`, served by `api/render.js` | `js/pages/profile.js` |
| anything else | `404.html` | `js/pages/notfound.js` |

`/<slug>` is rewritten to `api/render.js`, which puts the owner's name and bio
in the page's title and preview tags and inlines the page data, so links
appear without a second request. Real files always win over the rewrite, and
every path this site uses is on the reserved-name list in
`api/_lib/validate.js`.

Every page shares the same head, official bar, header, theme modal and footer.
Change them on every page together.

`/privacy` is OneLink's own notice under GFTV's Privacy Statement and Terms
of Use (policy.globalfurry.tv), saying what OneLink keeps and for how long.
Change it with any change to what is collected or how long it is kept, in
every locale.

## GFTV specifications

- **Theme** (`gftv-theme.md`): `style.css` section 1 holds the token blocks,
  glass, focus and loading primitives. `js/theme.js` is the spec's file with
  only `APP_KEY` changed. Light/dark/time-based mode, classic and hello themes.
  The pre-paint script is `js/prepaint.js`, loaded synchronously in `<head>`
  rather than inline, so the Content-Security-Policy can refuse inline scripts.
- **Icons**: `js/icons.js`. Inline SVG coloured with `currentColor`, as the
  theme asks. A link's icon is a featured one (`ICON_CATEGORIES`: Feather,
  Simple Icons and the original drawings, in `js/icon-data.js`) or any icon
  from the full Lucide (`lu-<name>`), Lucide Lab (`ll-<name>`), Tabler
  outline (`tb-<name>`), IconOven (`io-<name>`) or UIX (`ux-<name>`)
  libraries, or one of the animals (`an-<id>`), in `js/icon-sets/`. Those
  are big, so a page imports one only when it shows an icon from it or the
  editor's picker opens it. IconOven and UIX (about 9 MB) are split into
  parts of about 150 KB (`js/icon-sets/parts.js` says where each starts),
  and a page loads only the parts its icons are in. The service worker
  precaches Lucide, Tabler, Lucide Lab and the animals, so they draw offline
  too; an IconOven or UIX part is saved the first time a page uses it, so
  every visitor isn't made to download those libraries whole. IconOven and UIX draw with a 1.5 unit
  stroke (`ICON_SETS`' `stroke`). Their labels and search words are English only,
  since the libraries name their icons in English; the Animals tab's group
  headings are translated (`icon.animals-<group>`). The animals come from
  several libraries (`tools/animal-list.mjs`), some under CC BY 3.0, so the
  build also writes their credits into `privacy.html`. Rebuild with
  `tools/` (`npm run icons`), then bump `VERSION` in `sw.js`.
- **Font**: Proxima Nova Regular, self hosted at
  `assets/fonts/ProximaNova-Regular.woff2`. Only that weight is declared.
- **Official bar** (`gftv-official.md`): `js/official-bar.js`, first thing in
  every `<body>`. Not dismissible; only its expansion is remembered.
- **Update bar** (`update-bar-spec.md`): `sw.js` never calls `skipWaiting()`
  except when the bar's Reload button asks; `js/update-bar.js` shows the bar.
  Bump `VERSION` in `sw.js` on every deploy that changes a cached file.
- **i18n** (`i18n-retrofit-spec.md`): `assets/i18n/`. `en.json` is the source of
  truth, `zh.json` is 华文. The Chinese is a draft and wants a check by a fluent
  reader before launch, as `gftv-official.md` also says of its own copy.
  The shared scanner `assets/i18n/check-keys.js --scan` finds keys in `t(` calls. OneLink's
  own code calls `translate(` since help desk #17's job 03, so keys used only there aren't
  checked against `en.json` until the shared scanner also looks for `translate(`.

## API

All under `api/`. Each answer is `{ ok: true, ... }` or `{ ok: false, error: "<code>" }`;
the browser shows `error.<code>` from the locale file.

| Route | Who | What |
| --- | --- | --- |
| `GET /api/slug?slug=` | anyone | Is this name free? A name held after a rename reads as taken, except to its page's owner. |
| `POST /api/auth/register` | anyone | Name, password and Turnstile token. Returns a setup challenge; the page stays private until a second factor is set up. |
| `POST /api/auth/enrol` | setup challenge | First authenticator or passkey. Activates the page, returns ten backup codes, signs in. A name on the review list alerts the staff chat. |
| `POST /api/auth/login` | anyone | Password step, with a Turnstile token. Returns a challenge and the second factors this page can use. |
| `POST /api/auth/verify` | login challenge | Authenticator, passkey, backup code, Telegram code or emailed code. Signs in. |
| `POST /api/auth/recover` | anyone | Forgotten password: a Turnstile token to start, then a Telegram code and the authenticator or a backup code. |
| `GET/POST /api/auth/session` | anyone | Am I signed in; sign out. |
| `GET/PATCH /api/me/page` | owner | The editor view; name, bio, redirect, the furcons picked (`attending`) and whether ended ones show (`showAttended`). |
| `POST/PATCH/DELETE /api/me/links` | owner | Add, edit, show/hide, reorder, delete links. Adding is refused once the page is at its link limit. |
| `GET/POST/DELETE /api/me/link-cap` | owner | The link limit; ask for a higher one, or withdraw the request. |
| `POST /api/me/security` | owner | Second factors, backup codes, Telegram, password, sign out elsewhere, rename, delete page. Asks for the password again. |
| `GET /api/public/page` | anyone | A page as visitors see it. |
| `POST /api/public/click` | anyone | Count a click. |
| `POST /api/public/report` | anyone | Report a page or link, with a Turnstile token. |
| `GET /api/public/turnstile` | anyone | The Turnstile site key, or null when the check is off. |
| `GET /api/public/furcons` | anyone | Every con from GFTV FURST, for the editor's picker; `?view=week` gives the cons on now and in the next seven days, for the home page. |
| `GET/POST /api/email/address` | owner | Add, change, confirm (code or link) or remove the page's email address. Needs `RESEND_API_KEY` and `EMAIL_FROM`; asks for the password again. |
| `POST /api/email/reset` | anyone | Forgotten password by email: a code or link sent to a confirmed address, then the authenticator, a passkey or a backup code. Turnstile applies as on `/api/auth/recover`. |
| `POST /api/telegram/webhook` | Telegram | Bot updates, checked against `TELEGRAM_WEBHOOK_SECRET`. Replies with the help message (rich) and one-line confirmations (plain). |
| `/api/admin/*` | staff | `auth`, `passkeys`, `overview`, `analytics` (any staff: every page ranked by visits, clicks or clicks per visit over 7, 30 or 90 days, and one page's insights with every link's clicks by day; counts only), `pages`, `links`, `reports`, `blocklist` (admin), `link-caps` (any staff answer requests for more links; the default and per-page limits are admin only), `furcons` (admin: when GFTV FURST was last read, and refetch now), `audit` (admin: the log page by page, and exports by date range and category, up to 10,000 entries a file, never with the address or device hashes). |
| `GET /api/cron/cleanup` | Vercel Cron | Sweeps expired rows, including expired email codes. |
| `GET /api/cron/furcons` | Vercel Cron | Reads GFTV FURST once a day, at 02:00 Singapore time. |

### Security model

- **Sessions**: HttpOnly, Secure, SameSite=Strict `__Host-` cookies. The table
  stores only the SHA-256 of the cookie. Owners get 7 days, staff 12 hours.
- **Second factor is mandatory**. A page cannot remove its last authenticator
  or passkey. Backup codes are spent on use, and checked with bcrypt.
- **No request signing.** Writes need the site's own `Origin` and a JSON body,
  on top of SameSite cookies.
- **Secrets at rest**: passwords bcrypt; owners' TOTP secrets AES-256-GCM with
  `TOTP_ENCRYPTION_KEY`; IP addresses and device fingerprints only as salted
  hashes.
- **Device fingerprints**, on the sign-up, sign-in, reset and editor pages
  only (`js/visitor.js`, FingerprintJS 5.3.0 vendored in `js/vendor/`, MIT,
  monitoring off). `api.js` sends the id as `X-OLG-Visitor`, waiting at most
  1.5 seconds for it. The server keeps only a salted hash, next to the address
  hash in the audit log, and clears it there after 30 days. Banning a
  connection bans the devices seen on it (migration 012); a banned device on
  another connection is flagged for staff and cannot create a page, but is
  never banned automatically. Public pages, the home page, 404 and `/admin`
  never load it, and a test checks that.
- **Turnstile** (Cloudflare) on sign-up, sign-in, password reset and the
  report form, each with its own action. `api/_lib/turnstile.js` checks the
  `cf-turnstile-response` token with siteverify: success, the form's action,
  and a hostname in `TURNSTILE_HOSTNAMES`. It fails closed, and production
  without `TURNSTILE_SECRET` refuses those forms; local runs and previews
  without it skip the check. On a public page its script loads only when the
  report form opens. See `TURNSTILE-SETUP.md`.
- **Rate limits** on every sensitive route, shared across instances through a
  table (`gftvonelink_rate_hit`).
- **Links** are `http` or `https` only. Other schemes are refused, not
  rewritten. They open with `rel="noopener noreferrer nofollow"`.
- **Data minimisation**: no route sends a database row as it came back.
  `api/_lib/serialize.js` builds each answer from a list of allowed fields, per
  audience. Password hashes, TOTP secrets, code and token hashes, Telegram chat
  ids, staff emails, reporter hashes and device hashes have no serializer, so they cannot
  reach a browser. The tests check every answer for those field names.
- **Staff** accounts are read from `gftvhello_users` on every request, so a
  role removed on gftv.asia stops working here at once. Staff backup codes are
  accepted in both formats the sister sites write (bcrypt from careers-gftv,
  SHA-256 from gftv-redirects-portal).

### Email

Optional, and off unless `RESEND_API_KEY` and `EMAIL_FROM` are both set
(migration 018; SETUP.md section 5). The library is `api/_lib/email/`, the
routes are `api/email/address.js` and `reset.js`, and the browser files are
`js/email-ui.js` (the shared pieces), `js/email-account.js` (the editor's
Email box under Security) and `js/email-sign-in.js` (**Email me a code**
on the second step). Tests are `tests/email.test.js`. Emails come from Resend
in the language the editor showed when the address was saved or confirmed. A
daily quota shared by every GFTV project is kept in `gftv_email_quota`, with
the last 10 sends of the day kept for password resets. The design, the
library's files and the checks are in `docs/email-verification.md`.

### Telegram messages

These follow `telethon-richmessage-retrofit.md`, adapted from Telethon to the
HTTP Bot API (10.1 and later). Structured messages (the code DMs, the help,
the dormancy reminder, and the answer to a request for more links) are built
in `api/_lib/telegram-messages.js` as `{ markdown, fallback }` and sent with
`sendRichMessage`. That method has no plain-text field, so when a
rich send is refused, `sendRichTelegram` sends the fallback with `sendMessage`
and logs `rich send failed, falling back`. One-line notices stay plain. Data in
the Markdown goes through `escapeMd`, and table cells through `escapeCell`.
Neither path uses `parse_mode`. The bot writes in English only. A message
that is a courtesy (the answer to a link limit request) is sent only when the
owner has Telegram linked, and a failed send is logged, never an error for
the staff member who answered.

### Profile pictures

Owners pick a picture in the editor's Profile tab, which opens the picture
editor (`js/avatar-composer.js`):

- **Framing.** The preview is the round frame the page uses. A cut-out is
  framed so the whole subject sits inside the circle; a subject the photo cut
  off (a head-and-shoulders shot) has its cut edges pushed outside the circle
  so no straight line shows. Drag, arrow keys, the slider or the wheel adjust
  it; Reset framing goes back to the automatic framing.
- **Background removal** runs in the browser, in `js/bg-removal-worker.js`,
  with IS-Net (`assets/models/`, Apache-2.0, provenance in `NOTICE.txt`) on
  onnxruntime-web (`assets/vendor/ort/`, MIT). The picture never leaves the
  device. The first use downloads about 57 MB, kept in the
  `onelink-models-v1` cache after that.
- **Backgrounds** behind a cut-out: none, a colour (swatches, or the colour
  wheel and hex field in `js/colour-wheel.js`, ported from the colorguess
  game), a gradient (presets, or custom start, end and direction), or another
  image.
- The browser saves a 512 by 512 WebP; `api/me/avatar.js` re-encodes it with
  sharp to WebP again, stripping all metadata, and stores it in the
  `gftvonelink_avatars` bucket under a fresh random name.

Staff can remove a picture from the page's details in the dashboard.

### Platform links

`js/platforms.js` lists 56 services with their address formats. Choosing one
fills in the start of the address, so the owner types only the username or
ID; YouTube offers handle, channel ID, custom address and legacy username.
An existing link to a known service opens again as that service. Links are
stored as ordinary addresses and checked like any other. Barq
(`barq.app/@username`) has no logo in Simple Icons, so its icon is drawn by
hand in the same style (`OWN_BRANDS` in `tools/make-icon-data.mjs`).

Icons come in categories (`ICON_CATEGORIES` in `js/icons.js`), from general
icons to service logos. `LINK_ICONS` in `api/_lib/validate.js` is the server's
list; the tests check the two agree.

### Changing the page name

An owner can change their page name under **Security** in the editor
(`me/security.js`, action `rename`; migration 016). The new name follows the
sign-up rules: shape, reserved names, the staff block list and patterns. It
is also what they sign in with from then on.

- **Review.** A new name on the staff review list puts the page back in
  review, even if an earlier name was approved, and it is hidden until staff
  approve it, as a new page would be. It shows in **Awaiting review** with
  the name it had before, and the staff Telegram chat gets an alert when
  `TELEGRAM_STAFF_CHAT_ID` is set (SETUP.md 4.5). New pages on such a name
  alert the same chat once they are set up. A plain name ends a review
  the old name was waiting on.
- **The old name.** For 30 days it stays with the page: `/<old>` sends
  visitors on to the new address (307), nobody else can register it or
  rename to it, and the page can take it back. After that it is free.
- **How often.** Once every 30 days, so a page holds at most one old
  name at a time.
- Testimonials credited to the page follow the new name. Each rename is in
  the audit log as `security.slug_changed`.

The authenticator app entry and passkeys keep the old name as their label.
They still work, since they belong to the page, not to its name.

### GFTV team pages

An admin can mark a live page as belonging to someone on the GFTV team, with
an optional role such as "Moderator" (migration 015, `verify` and `unverify`
on `api/admin/pages.js`). Admins manage it from the **Team** tab in `/admin`,
which adds someone by page name (or pasted address), lists the team by name
with search, and changes or removes roles; the same buttons are also in each
page's dialog. Adding a page that already has the mark is refused, so a role
is never overwritten by accident. The page then
shows a ring and a tick on its picture, a "GFTV team" label under the name,
and a note at the top of the footer saying what the mark means; the label
jumps to the note. The mark comes only from the server,
so the page works as a way to check that someone is on the team. Taking a
page down clears the mark; restoring it does not bring it back. The pages
list in `/admin` can also be filtered to team pages.

`/team` lists every verified page a visitor can open (`api/public/team.js`),
so anyone can check a name against the official list. It is linked from the
footer and from the explanation under each mark, and `team` is a reserved
page name.

Browser tests for all of this, and the Barq, VK and Weibo links, run with
`npm run e2e` (`tests/e2e/`). They drive the real pages in Chromium against
the real API handlers on the in-memory test database, with the production
Content-Security-Policy, and fail on any console error. They need Playwright
with Chromium installed where Node can find it; it is not a site dependency.
With a global install (`npm i -g playwright && npx playwright install chromium`),
point Node at it: `NODE_PATH="$(npm root -g)" npm run e2e`. Otherwise the run
stops at once with `Cannot find module 'playwright'`.

`npm test` also pins every reply's exact keys (`tests/reply-keys.test.js`), so a
field can't be added to or dropped from an answer by accident.

`npm run lint` checks Augy's code style (help desk #17, decision 8): no
ternaries, braces always, names of at least two letters, and no `?.`, `??`, or
`&&` / `||` used as a value. The rules are in `eslint.config.js`, with the files
it leaves alone (the shared GFTV copies, `assets/i18n/`, the vendored
libraries, the generated `js/icon-data.js` and the tests). Run `npm ci` first.

### Furcons

A page can show the furry conventions its owner is going to ("I'll be
attending:") and, unless the owner turns it off, the ones they've been to
("I've attended:"), as pills under the name (and under the GFTV team label),
each with its country's flag. A con moves from the first row to the second
the day after it ends, by the visitor's date. Tapping a pill opens a sheet
with its dates, status, online version, GFTV's coverage and its website.

The cons come from GFTV FURST, GFTV's convention status tracker (a Google
Sheet; `FURST_SHEET_ID` points at another copy). `api/_lib/furcons.js` reads
every year tab from 2020 on, finding new year tabs by itself, plus the Hello!
tab's "Upcoming Cons (7 Days)" and "Ongoing Event(s) Now" lists, and saves
them in `gftvonelink_furcons` (migration 019). It runs from Vercel Cron once a
day and when an admin presses **Refetch now** in the Furcons tab of `/admin`
(at most once every 30 seconds). A con the sheet no longer lists is marked
gone, never deleted, so a page that picked it keeps it. A tab that fails to
read keeps its earlier rows, and the tab shows the error. Until migration
019 is run, pages load without cons, picking answers `furcons_unavailable`,
and the daily run records that the migration is missing.

Owners pick cons in the Profile tab of `/edit`: a list grouped by month with
Upcoming, Been there and Picked tabs, a search (accents ignored) and a region
filter. Picks save as they are made. Picking a cancelled, deferred or closed
con asks first. Up to 60 cons per page. Under the list, each row can be set
to **Names** (full pills) or **Flags only**: just each con's flag, in a round
button whose label is the con's name, region and dates, and which opens the
same sheet. A row of flags folds after 24 instead of 8. The choice is saved
per row in `cons_minimal_coming` and `cons_minimal_attended` (migration 020);
until 020 is run, pages show full pills and choosing answers
`cons_minimal_unavailable`. Flags are flag-icons 7.5.0 (MIT), in
`assets/flags/` (`tools/make-flags.mjs`); Taiwan has its own flag.

The home page lists this week's cons from the Hello! tab, and its hero is a
3D phone among floating shapes in GFTV's colours (`js/home-scene.js`, three.js
r169 vendored in `js/vendor/`, MIT). three.js loads only after the page has,
and not at all with reduced motion, without WebGL, or when the browser asks
to save data (Save-Data or a 2G connection); the flat phone made of markup
stands in until the first frame, and in those cases.

### Offline

Every public page a visitor opens is kept on their device (the last 30 pages,
and the last 60 profile pictures), so it opens again without a connection,
marked as a saved copy. These caches are not emptied by a deploy.

## Tests

`npm test` runs every route end to end against `tests/fake-db.js`, an
in-memory stand-in for the Supabase client that mirrors the schema's
constraints, cascades and functions. The SQL itself was checked separately,
against a real Postgres (PGlite).

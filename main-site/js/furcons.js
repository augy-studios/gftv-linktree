// Furry conventions from GFTV FURST (api/public/furcons.js), as the public
// page, the editor's picker and the home page show them: a con's flag, its
// dates in the reader's language, its status, the pill, and the sheet that
// opens with everything the site knows about one con.
//
// Everything a con carries came from a Google Sheet, so it only ever goes in
// through textContent, and only an http or https address in its Links cell
// becomes a link.

import { t as translate, getLocale } from '../assets/i18n/i18n.js';
import { openModal, createElement } from './ui.js';
import { iconNode, hydrateIcons } from './icons.js';

export const FURST_URL = 'https://docs.google.com/spreadsheets/d/1RsV9ZaO-l7Vymgsb8PoLD1iRgQtRLGifir-0Hl23-VI/edit';

// --- statuses -----------------------------------------------------------------

// The sheet's statuses, as keys: "To Hold" is to-hold.
export function statusKey(status) {
  return String(status).trim().toLowerCase().replace(/[^a-z]+/g, '-').replace(/^-|-$/g, '');
}

const KNOWN_STATUSES = new Set(['to-hold', 'completed', 'cancelled', 'deferred', 'closed', 'incoming', 'ongoing']);

// Statuses that mean the con may not go ahead as planned: picking one asks first.
export const WARN_STATUSES = new Set(['cancelled', 'deferred', 'closed']);

export function statusLabel(status) {
  const key = statusKey(status);
  if (KNOWN_STATUSES.has(key)) {
    return translate(`cons.status-${key}`);
  }
  return String(status);
}

// --- dates --------------------------------------------------------------------

// Today on the reader's own clock, as YYYY-MM-DD.
export function todayLocal() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

function dateOf(isoDate) {
  return new Date(`${isoDate}T12:00:00Z`);
}

// Over: its last (or only) day is before today. No date: over once its year is.
export function conEnded(con, today = todayLocal()) {
  let last = con.end;
  if (!last) {
    last = con.start;
  }
  if (last) {
    return last < today;
  }
  return Number(con.year) < Number(today.slice(0, 4));
}

// "11 – 13 Dec", "11 – 13 Dec 2026", "30 Dec 2026 – 2 Jan 2027", or the date
// as the sheet wrote it, or "Date to be announced (2027)". withYear adds the
// year; it is always shown when the con is not in the current year.
export function conDates(con, { withYear = null, long = false } = {}) {
  if (!con.start) {
    if (con.dateText) {
      return con.dateText;
    }
    return translate('cons.date-tba', { year: con.year });
  }
  let end = con.end;
  if (!end) {
    end = con.start;
  }
  let showYear = withYear;
  if (showYear === null) {
    showYear = false;
    if (con.start.slice(0, 4) !== String(new Date().getFullYear()) || end.slice(0, 4) !== con.start.slice(0, 4)) {
      showYear = true;
    }
  }
  const options = { day: 'numeric', month: 'short', timeZone: 'UTC' };
  if (long) {
    options.month = 'long';
    options.weekday = 'short';
  }
  if (showYear) {
    options.year = 'numeric';
  }
  const format = new Intl.DateTimeFormat(getLocale(), options);
  if (con.start === end) {
    return format.format(dateOf(con.start));
  }
  try {
    return format.formatRange(dateOf(con.start), dateOf(end));
  } catch {
    return `${format.format(dateOf(con.start))} – ${format.format(dateOf(end))}`;
  }
}

// The con's name and where it is, for screen readers and titles.
export function conSummary(con) {
  const parts = [con.name];
  if (con.region) {
    parts.push(con.region);
  }
  parts.push(conDates(con, { withYear: true }));
  return parts.join(', ');
}

// --- flags --------------------------------------------------------------------

// The con's flag, or a globe for a region with none. Decorative: the region's
// name is always said next to it or in the label.
export function flagNode(country, className = 'con-flag') {
  if (country && /^[a-z]{2}$/.test(country)) {
    return createElement('img', {
      class: className,
      src: `/assets/flags/${country}.svg`,
      alt: '',
      width: '20',
      height: '20',
      loading: 'lazy',
      decoding: 'async',
    });
  }
  const globe = createElement('span', { class: `${className} con-flag-none` });
  globe.append(iconNode('globe'));
  return globe;
}

// An online con: GFTV FURST files it under the region "Online", not a country.
export function isOnline(con) {
  if (con.country || typeof con.region !== 'string') {
    return false;
  }
  return con.region.trim().toLowerCase() === 'online';
}

// What sits where a con's flag goes: a VR headset for an online con, else
// its flag (or the globe).
export function conMark(con, className = 'con-flag') {
  if (isOnline(con)) {
    const headset = createElement('span', { class: `${className} con-flag-none con-flag-online` });
    headset.append(iconNode('vr'));
    return headset;
  }
  return flagNode(con.country, className);
}

// --- continents, for the picker's region tabs -----------------------------------

const CONTINENT_CODES = {
  asia: 'ae af am az bd bh bn bt cn cy ge hk id il in iq ir jo jp kg kh kp kr kw kz la lb lk mm mn mo mv my np om ph pk ps qa sa sg sy th tj tl tm tr tw uz vn ye',
  europe: 'ad al at ax ba be bg by ch cz de dk ee es fi fo fr gb gg gi gr hr hu ie im is it je li lt lu lv mc md me mk mt nl no pl pt ro rs ru se si sj sk sm ua va xk',
  americas: 'ag ai ar aw bb bl bm bo bq br bs bz ca cl co cr cu cw dm do ec fk gd gf gl gp gt gy hn ht jm kn ky lc mf mq ms mx ni pa pe pm pr py sr sv sx tc tt us uy vc ve vg vi',
  oceania: 'as au ck fj fm gu ki mh mp nc nf nr nu nz pf pg pn pw sb tk to tv um vu wf ws',
  africa: 'ao bf bi bj bw cd cf cg ci cm cv dj dz eg eh er et ga gh gm gn gq gw ke km lr ls ly ma mg ml mr mu mw mz na ne ng re rw sc sd sh sl sn so ss st sz td tg tn tz ug yt za zm zw',
};
const CONTINENT_OF = new Map();
for (const [continent, codes] of Object.entries(CONTINENT_CODES)) {
  for (const code of codes.split(' ')) {
    CONTINENT_OF.set(code, continent);
  }
}
export const CONTINENTS = Object.keys(CONTINENT_CODES);

export function continentOf(country) {
  if (CONTINENT_OF.has(country)) {
    return CONTINENT_OF.get(country);
  }
  return null;
}

// --- the Links cell -------------------------------------------------------------

// The first http or https address in the cell, or null.
export function conLink(con) {
  if (!con.info) {
    return null;
  }
  const match = /https?:\/\/[^\s<>"']+/i.exec(con.info);
  if (!match) {
    return null;
  }
  try {
    const url = new URL(match[0].replace(/[),.;]+$/, ''));
    if (url.protocol === 'http:' || url.protocol === 'https:') {
      return url;
    }
  } catch {
    return null;
  }
  return null;
}

// --- the pill -----------------------------------------------------------------

// A con as a pill: its flag on the far left, its name and its dates. A
// button that opens the con's sheet, unless onClick says otherwise.
// past: the year instead of the dates, for the "I've attended" row.
export function conPill(con, { onClick = null, past = false, tag = 'button' } = {}) {
  let when = conDates(con);
  if (past) {
    when = String(con.year);
    if (con.start) {
      when = con.start.slice(0, 4);
    }
  }
  const children = [
    conMark(con),
    createElement('span', { class: 'con-name', text: con.name }),
    createElement('span', { class: 'con-when', text: when }),
  ];
  const statusClass = ` status-${statusKey(con.status)}`;
  let pastClass = '';
  if (past) {
    pastClass = ' past';
  }
  if (tag !== 'button') {
    return createElement(tag, { class: `con-pill${statusClass}${pastClass}` }, children);
  }
  let action = onClick;
  if (!action) {
    action = () => openConSheet(con);
  }
  return createElement('button', {
    class: `con-pill${statusClass}${pastClass}`,
    type: 'button',
    'aria-label': conSummary(con),
    title: conSummary(con),
    onclick: action,
  }, children);
}

// A con as its flag alone, for a row shown as flags only: a round button
// that opens the con's sheet. Its name, region and dates are its label.
export function conFlagButton(con, { past = false } = {}) {
  let pastClass = '';
  if (past) {
    pastClass = ' past';
  }
  return createElement('button', {
    class: `con-flag-btn status-${statusKey(con.status)}${pastClass}`,
    type: 'button',
    'aria-label': conSummary(con),
    title: conSummary(con),
    onclick: () => openConSheet(con),
  }, [conMark(con)]);
}

// --- the con's sheet ------------------------------------------------------------

const SHEET_ID = 'conSheet';

function ensureSheet() {
  let backdrop = document.getElementById(SHEET_ID);
  if (backdrop) {
    return backdrop;
  }
  backdrop = createElement('div', { class: 'modal-backdrop sheet hidden', id: SHEET_ID });
  backdrop.append(createElement('div', { class: 'modal glass-card con-sheet', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'conSheetTitle' }));
  document.body.append(backdrop);
  return backdrop;
}

function sheetRow(iconName, label, value) {
  return createElement('div', { class: 'con-fact' }, [
    createElement('dt', {}, [iconNode(iconName), createElement('span', { text: label })]),
    createElement('dd', { text: value }),
  ]);
}

// Everything the site knows about one con, in a dialog (a bottom sheet on a
// phone): where, when, its status, an online version, GFTV's coverage, and
// its page.
export function openConSheet(con) {
  const backdrop = ensureSheet();
  const dialog = backdrop.querySelector('.modal');
  const close = createElement('button', { class: 'icon-btn small', type: 'button', 'data-close-modal': SHEET_ID, 'aria-label': translate('common.close') });
  close.append(iconNode('close'));

  let region = translate('cons.region-unknown');
  if (con.region) {
    region = con.region;
  }
  const facts = createElement('dl', { class: 'con-facts' }, [
    sheetRow('calendar', translate('cons.when'), conDates(con, { withYear: true, long: true })),
  ]);
  if (con.online) {
    facts.append(sheetRow('video', translate('cons.online'), con.online));
  }
  if (con.coverage) {
    facts.append(sheetRow('radio', translate('cons.coverage'), translate(`cons.coverage-${con.coverage}`)));
  }

  const link = conLink(con);
  let action = null;
  if (link) {
    action = createElement('a', { class: 'btn btn-primary con-visit', href: link.href, target: '_blank', rel: 'noopener noreferrer nofollow' }, [
      iconNode('external'),
      createElement('span', { text: translate('cons.visit', { host: link.hostname.replace(/^www\./, '') }) }),
    ]);
  }
  // A note in the Links cell that is not just the address.
  let note = null;
  if (con.info && (!link || con.info.replace(link.href, '').replace(/\/$/, '').trim().length > 2)) {
    note = sheetRow('info', translate('cons.note'), con.info);
    facts.append(note);
  }

  let ended = null;
  if (conEnded(con)) {
    ended = createElement('span', { class: 'con-chip ended', text: translate('cons.ended') });
  }
  // replaceChildren() would print a null (no link) as the text "null".
  const parts = [
    createElement('div', { class: 'modal-head' }, [
      createElement('div', { class: 'con-sheet-where' }, [conMark(con, 'con-flag big'), createElement('span', { text: region })]),
      close,
    ]),
    createElement('h2', { id: 'conSheetTitle', class: 'con-sheet-title', text: con.name }),
    createElement('div', { class: 'con-chips' }, [
      createElement('span', { class: `con-chip status-${statusKey(con.status)}`, text: statusLabel(con.status) }),
      ended,
    ]),
    facts,
    action,
    createElement('p', { class: 'con-source' }, [
      createElement('span', { text: translate('cons.source') }),
      ' ',
      createElement('a', { class: 'text-link', href: FURST_URL, target: '_blank', rel: 'noopener', text: 'GFTV FURST' }),
    ]),
  ];
  dialog.replaceChildren(...parts.filter(Boolean));
  hydrateIcons(dialog);
  openModal(SHEET_ID);
}

// --- the rows on a public page ---------------------------------------------------

const COLLAPSE_AFTER = 8;
// Flags take far less room, so a row of them folds later.
const COLLAPSE_FLAGS_AFTER = 24;

// One labelled row of pills; past ones show their year. minimal: flags only.
// More than COLLAPSE_AFTER (COLLAPSE_FLAGS_AFTER) fold behind a "+N more" pill.
function pillRow(id, label, cons, past, minimal) {
  let listClass = 'con-pills';
  let limit = COLLAPSE_AFTER;
  let makeItem = (con) => conPill(con, { past });
  if (minimal) {
    listClass = 'con-pills minimal';
    limit = COLLAPSE_FLAGS_AFTER;
    makeItem = (con) => conFlagButton(con, { past });
  }
  const list = createElement('ul', { class: listClass, 'aria-labelledby': id });
  const items = cons.map((con) => createElement('li', {}, [makeItem(con)]));
  list.append(...items.slice(0, limit));
  if (items.length > limit) {
    const rest = items.slice(limit);
    const moreText = translate('cons.more', { count: rest.length });
    let more = createElement('button', { class: 'con-pill con-more', type: 'button', text: moreText });
    if (minimal) {
      more = createElement('button', { class: 'con-flag-btn con-more', type: 'button', 'aria-label': moreText, title: moreText, text: `+${rest.length}` });
    }
    const moreItem = createElement('li', {}, [more]);
    more.addEventListener('click', () => {
      moreItem.replaceWith(...rest);
      const first = rest[0].querySelector('button');
      if (first) {
        first.focus();
      }
    });
    list.append(moreItem);
  }
  return createElement('section', { class: 'con-row' }, [
    createElement('h2', { class: 'con-row-label', id, text: label }),
    list,
  ]);
}

// "I'll be attending:" and, when the owner shows them, "I've attended:", each
// as pills or, as the owner chose, flags only (consMinimal). The split is by
// the visitor's own date. Null when there is nothing to show.
export function attendingRows(page) {
  let cons = [];
  if (Array.isArray(page.attending)) {
    cons = page.attending;
  }
  const today = todayLocal();
  const coming = cons.filter((con) => !conEnded(con, today));
  let attended = [];
  if (page.showAttended !== false) {
    // Most recent first.
    attended = cons.filter((con) => conEnded(con, today)).reverse();
  }
  if (coming.length === 0 && attended.length === 0) {
    return null;
  }
  let minimal = { coming: false, attended: false };
  if (page.consMinimal && typeof page.consMinimal === 'object') {
    minimal = page.consMinimal;
  }
  const rows = createElement('div', { class: 'con-rows' });
  if (coming.length > 0) {
    rows.append(pillRow('consComing', translate('cons.attending'), coming, false, minimal.coming === true));
  }
  if (attended.length > 0) {
    rows.append(pillRow('consAttended', translate('cons.attended'), attended, true, minimal.attended === true));
  }
  return rows;
}

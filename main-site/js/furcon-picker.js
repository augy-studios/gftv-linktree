// The editor's furcons: the cons the owner picked, as pills they can remove,
// the switch for the "I've attended" row, names or flags only for each row,
// and the picker, a sheet modelled on
// a con app's con list: Upcoming, Past and Picked tabs, a search, region
// chips, and the cons by month, each with its flag, dates and status.
//
// Every tap saves by itself, shortly after the last one, so nothing is lost
// by closing the sheet; the foot of the sheet says when it has. A con GFTV
// FURST lists as cancelled, deferred or closed asks first.

import { t as translate, getLocale } from '../assets/i18n/i18n.js';
import { api } from './api.js';
import { openModal, closeModal, createElement, errorText, toast } from './ui.js';
import { iconNode, hydrateIcons } from './icons.js';
import { makeQuery, conMatches, conRank } from './con-search.js';
import { conDates, conEnded, conPill, conSummary, conMark, continentOf, isOnline, statusKey, statusLabel, todayLocal, WARN_STATUSES } from './furcons.js';

const MAX_PICKED = 60;
const SAVE_AFTER_MS = 700;
const ROWS_AT_ONCE = 120;

const byId = (id) => document.getElementById(id);

let getPage = () => null;
let setPage = () => {};

// The whole list, loaded the first time the sheet opens.
let catalogue = null;
let loading = null;
// The ids picked, as the sheet has them (saved shortly after each change).
let picked = new Set();
let saveTimer = null;
let saving = false;
let saveAgain = false;
let tab = 'upcoming';
let region = 'all';
// The search's words (con-search.js makeQuery), or null when there is none.
let query = null;
let shown = ROWS_AT_ONCE;
let warnFor = null;

// --- the box in the Profile tab --------------------------------------------------

// A picked con as a pill with its remove button.
function pickedItem(con, past) {
  const remove = createElement('button', {
    class: 'con-remove',
    type: 'button',
    'aria-label': translate('cons.remove', { name: con.name }),
    title: translate('cons.remove', { name: con.name }),
    onclick: () => removeCon(con.id, remove),
  });
  remove.append(iconNode('close'));
  return createElement('li', { class: 'con-picked' }, [conPill(con, { past }), remove]);
}

// One labelled group of picked cons, with how many there are. note: a word
// beside the label, such as that the group is hidden on the page.
function pickedGroup(id, label, cons, past, note) {
  const heading = createElement('h4', { class: 'cons-picked-label', id }, [
    createElement('span', { text: label }),
    createElement('span', { class: 'cons-picked-count', text: String(cons.length) }),
  ]);
  if (note) {
    heading.append(createElement('span', { class: 'cons-picked-note', text: note }));
  }
  const list = createElement('ul', { class: 'con-pills editable', 'aria-labelledby': id }, cons.map((con) => pickedItem(con, past)));
  return createElement('section', { class: 'cons-picked-group' }, [heading, list]);
}

// The picked cons in two groups, Upcoming (soonest first) and Been there
// (most recent first), each pill with a remove button, and the switches.
export function renderConsBox() {
  const page = getPage();
  if (!page) {
    return;
  }
  let cons = [];
  if (Array.isArray(page.attending)) {
    cons = page.attending;
  }
  const today = todayLocal();
  const coming = cons.filter((con) => !conEnded(con, today));
  const past = cons.filter((con) => conEnded(con, today)).reverse();
  const groups = [];
  if (coming.length > 0) {
    groups.push(pickedGroup('consPickedComing', translate('cons.tab-upcoming'), coming, false, null));
  }
  if (past.length > 0) {
    let note = null;
    if (page.showAttended === false) {
      note = translate('cons.editor-past-hidden');
    }
    groups.push(pickedGroup('consPickedPast', translate('cons.tab-past'), past, true, note));
  }
  byId('consPicked').replaceChildren(...groups);
  byId('consEmpty').hidden = cons.length > 0;
  byId('consAttendedToggle').checked = page.showAttended !== false;
  let minimal = { coming: false, attended: false };
  if (page.consMinimal && typeof page.consMinimal === 'object') {
    minimal = page.consMinimal;
  }
  markStyle('consStyleComing', minimal.coming === true);
  markStyle('consStyleAttended', minimal.attended === true);
  // Nothing to style while the "I've attended" row is hidden.
  byId('consStyleAttendedRow').hidden = page.showAttended === false;
}

function markStyle(groupId, minimal) {
  for (const button of byId(groupId).querySelectorAll('[data-minimal]')) {
    button.setAttribute('aria-pressed', String((button.dataset.minimal === 'true') === minimal));
  }
}

// Names or flags only, for one row; saves at once.
async function chooseStyle(event) {
  const button = event.target.closest('[data-minimal]');
  if (!button || button.getAttribute('aria-pressed') === 'true') {
    return;
  }
  const group = event.currentTarget;
  const minimal = button.dataset.minimal === 'true';
  const buttons = group.querySelectorAll('[data-minimal]');
  byId('consError').textContent = '';
  markStyle(group.id, minimal);
  for (const each of buttons) {
    each.disabled = true;
  }
  try {
    await save({ consMinimal: { [group.dataset.row]: minimal } });
    let message = 'cons.style-full-saved';
    if (minimal) {
      message = 'cons.style-flags-saved';
    }
    toast(translate(message));
  } catch (error) {
    markStyle(group.id, !minimal);
    byId('consError').textContent = errorText(error);
  } finally {
    for (const each of buttons) {
      each.disabled = false;
    }
    button.focus();
  }
}

async function save(body) {
  const data = await api('/api/me/page', { method: 'PATCH', body });
  setPage(data.page);
  return data.page;
}

async function removeCon(id, button) {
  const page = getPage();
  const ids = page.attending.map((con) => con.id).filter((other) => other !== id);
  byId('consError').textContent = '';
  button.disabled = true;
  try {
    await save({ attending: ids });
    toast(translate('cons.removed'));
    // Focus stays in the list, on the next remove button or the add button.
    const next = byId('consPicked').querySelector('.con-remove');
    if (next) {
      next.focus();
    } else {
      byId('consOpen').focus();
    }
  } catch (error) {
    button.disabled = false;
    byId('consError').textContent = errorText(error);
  }
}

// --- loading the list ------------------------------------------------------------

function loadCatalogue() {
  if (catalogue) {
    return Promise.resolve(catalogue);
  }
  if (!loading) {
    loading = api('/api/public/furcons')
      .then((data) => {
        catalogue = data.cons;
        return catalogue;
      })
      .finally(() => {
        loading = null;
      });
  }
  return loading;
}

// --- searching -------------------------------------------------------------------

// By name, region or year, words in any order, or initials (con-search.js).
function matchesQuery(con) {
  return conMatches(con, query);
}

function matchesRegion(con) {
  if (region === 'all') {
    return true;
  }
  if (region === 'online') {
    return isOnline(con);
  }
  return continentOf(con.country) === region;
}

function compareDates(left, right, newestFirst) {
  // Undated cons go after the dated ones of their year.
  let leftKey = left.start;
  if (!leftKey) {
    leftKey = `${left.year}-12-32`;
  }
  let rightKey = right.start;
  if (!rightKey) {
    rightKey = `${right.year}-12-32`;
  }
  let order = 0;
  if (leftKey < rightKey) {
    order = -1;
  } else if (leftKey > rightKey) {
    order = 1;
  } else {
    order = left.name.localeCompare(right.name);
  }
  if (newestFirst) {
    return -order;
  }
  return order;
}

// The cons a tab shows, before the search and region chips.
function inTab(name) {
  const today = todayLocal();
  if (name === 'picked') {
    return catalogueWithPicked().filter((con) => picked.has(con.id)).sort((left, right) => compareDates(left, right, false));
  }
  if (name === 'past') {
    return catalogue.filter((con) => conEnded(con, today)).sort((left, right) => compareDates(left, right, true));
  }
  return catalogue.filter((con) => !conEnded(con, today)).sort((left, right) => compareDates(left, right, false));
}

// A con the owner picked that has since left the sheet is not in the list,
// but still belongs on the Picked tab.
function catalogueWithPicked() {
  const known = new Set(catalogue.map((con) => con.id));
  const page = getPage();
  let extra = [];
  if (page && Array.isArray(page.attending)) {
    extra = page.attending.filter((con) => !known.has(con.id));
  }
  return catalogue.concat(extra);
}

// --- drawing the list --------------------------------------------------------------

// The heading a con sits under: its month and year, or "Date not set" and
// its year.
function groupOf(con) {
  if (!con.start) {
    return { key: `tba-${con.year}`, label: translate('cons.group-tba', { year: con.year }) };
  }
  const label = new Intl.DateTimeFormat(getLocale(), { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${con.start}T12:00:00Z`));
  return { key: con.start.slice(0, 7), label };
}

function optionRow(con) {
  const on = picked.has(con.id);
  const key = statusKey(con.status);
  let chip = null;
  if (key && key !== 'to-hold' && key !== 'completed') {
    chip = createElement('span', { class: `con-chip status-${key}`, text: statusLabel(con.status) });
  }
  const meta = [conDates(con, { withYear: true })];
  if (con.region) {
    meta.push(con.region);
  }
  const check = createElement('span', { class: 'con-check', 'aria-hidden': 'true' });
  check.append(iconNode('check'));
  const row = createElement('button', {
    class: 'con-option',
    type: 'button',
    'aria-pressed': String(on),
    'data-id': con.id,
    'aria-label': conSummary(con),
  }, [
    conMark(con),
    createElement('span', { class: 'con-option-text' }, [
      createElement('span', { class: 'con-option-name', text: con.name }),
      createElement('span', { class: 'con-option-meta', text: meta.join(' · ') }),
    ]),
    chip,
    check,
  ]);
  row.addEventListener('click', () => toggle(con, row));
  return row;
}

function renderTabs() {
  document.querySelectorAll('#consTabs [data-tab]').forEach((button) => button.setAttribute('aria-pressed', String(button.dataset.tab === tab)));
  document.querySelectorAll('#consRegions [data-region]').forEach((button) => button.setAttribute('aria-pressed', String(button.dataset.region === region)));
  byId('consPickedTab').textContent = translate('cons.tab-picked', { count: picked.size });
}

function renderList() {
  renderTabs();
  const list = byId('consList');
  if (!catalogue) {
    return;
  }
  list.removeAttribute('aria-busy');
  let cons = inTab(tab).filter(matchesRegion).filter(matchesQuery);
  // The cons whose initials match the search come first, under their own
  // heading, so "AC" puts Anthrocon above ZodiaCon; the rest by month.
  let best = 0;
  if (query) {
    const top = cons.filter((con) => conRank(con, query) === 0);
    if (top.length > 0 && top.length < cons.length) {
      cons = top.concat(cons.filter((con) => conRank(con, query) !== 0));
      best = top.length;
    }
  }
  let count = translate('cons.count', { count: cons.length });
  // A search that finds nothing here may find something on the other tab.
  if (query && tab !== 'picked') {
    let other = 'past';
    if (tab === 'past') {
      other = 'upcoming';
    }
    const elsewhere = inTab(other).filter(matchesRegion).filter(matchesQuery).length;
    if (elsewhere > 0) {
      count = translate(`cons.count-also-${other}`, { count: cons.length, other: elsewhere });
    }
  }
  byId('consCount').textContent = count;

  if (cons.length === 0) {
    let empty = 'cons.none-found';
    if (tab === 'picked' && !query) {
      empty = 'cons.none-picked';
    } else if (catalogue.length === 0) {
      empty = 'cons.none-loaded';
    }
    list.replaceChildren(createElement('p', { class: 'empty-state', text: translate(empty) }));
    return;
  }

  const nodes = [];
  let group = null;
  cons.slice(0, shown).forEach((con, index) => {
    let next = groupOf(con);
    if (index < best) {
      next = { key: 'initials', label: translate('cons.group-initials') };
    }
    if (!group || group.key !== next.key) {
      group = next;
      nodes.push(createElement('h3', { class: 'con-month', text: next.label }));
    }
    nodes.push(optionRow(con));
  });
  if (cons.length > shown) {
    const more = createElement('button', { class: 'btn btn-small con-show-more', type: 'button', text: translate('cons.show-more', { count: cons.length - shown }) });
    more.addEventListener('click', () => {
      shown += ROWS_AT_ONCE;
      renderList();
    });
    nodes.push(more);
  }
  list.replaceChildren(...nodes);
  hydrateIcons(list);
}

// --- picking ---------------------------------------------------------------------

function toggle(con, row) {
  if (picked.has(con.id)) {
    picked.delete(con.id);
    afterToggle(row);
    return;
  }
  if (picked.size >= MAX_PICKED) {
    toast(translate('cons.too-many', { max: MAX_PICKED }), 3500);
    return;
  }
  if (WARN_STATUSES.has(statusKey(con.status))) {
    askFirst(con, row);
    return;
  }
  picked.add(con.id);
  afterToggle(row);
}

function afterToggle(row) {
  if (row && row.isConnected && tab !== 'picked') {
    row.setAttribute('aria-pressed', String(picked.has(row.dataset.id)));
    renderTabs();
  } else {
    renderList();
  }
  scheduleSave();
}

// "GFTV FURST lists this con as cancelled": pick it anyway, or not.
function askFirst(con, row) {
  warnFor = { con, row };
  byId('consWarnPill').replaceChildren(conPill(con, { tag: 'span' }));
  byId('consWarnBody').textContent = translate(`cons.warn-${statusKey(con.status)}`, { name: con.name, year: con.year });
  openModal('consWarnModal', { initialFocus: byId('consWarnYes') });
}

byId('consWarnYes').addEventListener('click', () => {
  closeModal('consWarnModal');
  if (!warnFor) {
    return;
  }
  const { con, row } = warnFor;
  warnFor = null;
  if (picked.size >= MAX_PICKED) {
    return;
  }
  picked.add(con.id);
  afterToggle(row);
});

// --- saving ----------------------------------------------------------------------

function setSaveState(key, isError = false) {
  const state = byId('consSaveState');
  state.classList.toggle('error', isError);
  if (!key) {
    state.textContent = '';
    return;
  }
  state.textContent = translate(key);
}

function scheduleSave() {
  clearTimeout(saveTimer);
  setSaveState('cons.unsaved');
  saveTimer = setTimeout(flushSave, SAVE_AFTER_MS);
}

async function flushSave() {
  clearTimeout(saveTimer);
  saveTimer = null;
  if (saving) {
    saveAgain = true;
    return;
  }
  const page = getPage();
  const current = page.attending.map((con) => con.id);
  if (current.length === picked.size && current.every((id) => picked.has(id))) {
    setSaveState('cons.saved');
    return;
  }
  saving = true;
  setSaveState('cons.saving');
  try {
    await save({ attending: [...picked] });
    setSaveState('cons.saved');
  } catch (error) {
    setSaveState(null);
    byId('consSaveState').textContent = errorText(error);
    byId('consSaveState').classList.add('error');
  } finally {
    saving = false;
  }
  if (saveAgain) {
    saveAgain = false;
    flushSave();
  }
}

// --- opening ---------------------------------------------------------------------

async function openPicker() {
  const page = getPage();
  picked = new Set(page.attending.map((con) => con.id));
  tab = 'upcoming';
  region = 'all';
  query = null;
  shown = ROWS_AT_ONCE;
  byId('consSearch').value = '';
  setSaveState(null);
  renderTabs();
  byId('consCount').textContent = '';
  const list = byId('consList');
  list.setAttribute('aria-busy', 'true');
  list.replaceChildren(...Array.from({ length: 6 }, () => createElement('div', { class: 'skeleton con-skeleton' })));
  openModal('consModal', {
    initialFocus: byId('consSearch'),
    onClose: () => {
      if (saveTimer) {
        flushSave();
      }
    },
  });
  try {
    await loadCatalogue();
    renderList();
  } catch (error) {
    list.removeAttribute('aria-busy');
    const retry = createElement('button', { class: 'btn btn-small', type: 'button', text: translate('cons.retry') });
    retry.addEventListener('click', openPickerAgain);
    list.replaceChildren(createElement('div', { class: 'empty-state' }, [
      createElement('p', { text: errorText(error) }),
      retry,
    ]));
  }
}

function openPickerAgain() {
  closeModal('consModal');
  openPicker();
}

// --- wiring ----------------------------------------------------------------------

let searchTimer = null;

// pageGetter returns the editor's page; pageSetter stores a new one and
// redraws the editor (which redraws this box).
export function startConsBox(pageGetter, pageSetter) {
  getPage = pageGetter;
  setPage = pageSetter;

  byId('consOpen').addEventListener('click', openPicker);
  byId('consStyleComing').addEventListener('click', chooseStyle);
  byId('consStyleAttended').addEventListener('click', chooseStyle);

  byId('consAttendedToggle').addEventListener('change', async (event) => {
    const input = event.target;
    byId('consError').textContent = '';
    input.disabled = true;
    try {
      await save({ showAttended: input.checked });
      let message = 'cons.attended-hidden';
      if (input.checked) {
        message = 'cons.attended-shown';
      }
      toast(translate(message));
    } catch (error) {
      input.checked = !input.checked;
      byId('consError').textContent = errorText(error);
    } finally {
      input.disabled = false;
    }
  });

  byId('consTabs').addEventListener('click', (event) => {
    const button = event.target.closest('[data-tab]');
    if (!button || button.dataset.tab === tab) {
      return;
    }
    tab = button.dataset.tab;
    shown = ROWS_AT_ONCE;
    renderList();
    byId('consList').scrollTop = 0;
  });

  byId('consRegions').addEventListener('click', (event) => {
    const button = event.target.closest('[data-region]');
    if (!button || button.dataset.region === region) {
      return;
    }
    region = button.dataset.region;
    shown = ROWS_AT_ONCE;
    renderList();
    byId('consList').scrollTop = 0;
  });

  byId('consSearch').addEventListener('input', () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      query = makeQuery(byId('consSearch').value);
      shown = ROWS_AT_ONCE;
      renderList();
    }, 120);
  });
}

// A language change redraws the open sheet.
export function relabelConsPicker() {
  if (catalogue && !byId('consModal').classList.contains('hidden')) {
    renderList();
  }
}

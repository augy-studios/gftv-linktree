// Writes the icon libraries a link can use, besides the featured set in
// icon-data.js:
//
//   main-site/js/icon-sets/lucide.js       Lucide (ISC), every icon
//   main-site/js/icon-sets/lucide-tags.js  its search words, for the picker
//   main-site/js/icon-sets/tabler.js       Tabler Icons (MIT), every outline icon
//   main-site/js/icon-sets/tabler-tags.js  its search words and category
//   main-site/js/icon-sets/animals.js      one icon per animal (animal-list.mjs)
//   main-site/js/icon-sets/animals-tags.js their groups, labels and search words
//   main-site/js/icon-sets/lucide-lab.js   Lucide Lab (ISC), every icon
//   main-site/js/icon-sets/iconoven/*.js   IconOven (MIT), in parts by name
//   main-site/js/icon-sets/iconoven-tags.js  its names and search words
//   main-site/js/icon-sets/uix/*.js        UIX Icons (MIT), in parts by name
//   main-site/js/icon-sets/uix-tags.js     its names and search words
//   main-site/js/icon-sets/parts.js        where each part starts
//   main-site/api/_lib/icon-set-names.js   every stored name, for the server
//   main-site/privacy.html                 the icon credits, between markers
//
// A link stores a Lucide icon as "lu-<name>", a Tabler icon as "tb-<name>",
// an animal as "an-<id>", a Lucide Lab icon as "ll-<name>", an IconOven icon
// as "io-<name>" and a UIX icon as "ux-<name>". Names over 24 characters
// need migrations/017_icon_sets.sql.
//
// IconOven and UIX are big (UIX is about 9 MB), so they are written in parts
// of about PART_SIZE, each holding the names from its first name up to the
// next part's. A public page loads only the parts its links use.
//
// Usage, from tools/:  npm ci && npm run icons
// After a version bump: bump VERSION in main-site/sw.js too.

import { readFileSync, readdirSync, writeFileSync, mkdirSync, rmSync } from 'node:fs';
import { buildAnimals } from './animal-icons.mjs';
import { GAME_ICON_AUTHOR_NAMES } from './animal-list.mjs';
import { buildIconOven, buildLab, buildUix } from './library-icons.mjs';

const modules = new URL('./node_modules/', import.meta.url);
const site = new URL('../main-site/', import.meta.url);

const versionOf = (packageName) => JSON.parse(readFileSync(new URL(`${packageName}/package.json`, modules), 'utf8')).version;

// The longest name the database allows (migrations/017_icon_sets.sql).
const MAX_STORED_NAME = 64;
const NAME = /^[a-z0-9]+(-[a-z0-9]+)*$/;

// Only these elements and attributes may appear inside an icon. Anything else
// stops the build, so a library update can never put a script, a link or a
// style into the pages.
const ELEMENTS = new Set(['path', 'circle', 'rect', 'line', 'polyline', 'polygon', 'ellipse']);
const ATTRIBUTES = new Set(['d', 'cx', 'cy', 'r', 'rx', 'ry', 'x', 'y', 'x1', 'y1', 'x2', 'y2', 'width', 'height', 'points', 'fill', 'stroke', 'stroke-width', 'opacity', 'fill-rule', 'stroke-linecap', 'stroke-linejoin']);
// Paint may only follow the text colour: never a colour, url() or anything
// else that could reach outside the drawing.
const PAINT_VALUE = /^(none|currentColor|evenodd|nonzero|butt|square|round|miter|bevel|[0-9.]+)$/;

// The drawing inside an <svg>, with comments and whitespace between tags
// removed, checked against the lists above.
function innerDrawing(file, label) {
  const svg = readFileSync(file, 'utf8').replace(/<!--[\s\S]*?-->/g, '');
  const match = svg.match(/<svg[^>]*viewBox="0 0 24 24"[^>]*>([\s\S]*)<\/svg>\s*$/);
  if (!match) {
    throw new Error(`${label} is not a 24 by 24 drawing`);
  }
  const body = match[1].replace(/>\s+</g, '><').replace(/\s+/g, ' ').replace(/\s*\/>/g, '/>').trim();
  // In path data a minus sign already starts a new number, so the space
  // before it is dropped (Tabler writes "1 -1"; "1-1" draws the same).
  const tidy = body.replace(/ d="([^"]*)"/g, (_whole, data) => ` d="${data.replace(/\s+-/g, '-')}"`);
  return checkDrawing(tidy, label);
}

// A drawing's elements and attributes, checked against the lists above.
function checkDrawing(tidy, label) {
  if (tidy.replace(/<[^>]*>/g, '').trim()) {
    throw new Error(`${label} has text outside its elements`);
  }
  for (const [, tag, attributes] of tidy.matchAll(/<\/?([a-zA-Z-]+)([^>]*)>/g)) {
    if (!ELEMENTS.has(tag)) {
      throw new Error(`${label}: <${tag}> is not allowed`);
    }
    if (attributes.replace(/\s[a-zA-Z][a-zA-Z0-9:-]*="[^"]*"/g, '').replace('/', '').trim()) {
      throw new Error(`${label}: <${tag}> has an attribute that is not name="value"`);
    }
    for (const [, attribute] of attributes.matchAll(/([a-zA-Z][a-zA-Z0-9:-]*)="[^"]*"/g)) {
      if (!ATTRIBUTES.has(attribute)) {
        throw new Error(`${label}: ${attribute}= is not allowed`);
      }
    }
    for (const [, attribute, value] of attributes.matchAll(/([a-zA-Z][a-zA-Z0-9:-]*)="([^"]*)"/g)) {
      if (attribute !== 'd' && attribute !== 'points' && !PAINT_VALUE.test(value)) {
        throw new Error(`${label}: ${attribute}="${value}" is not allowed`);
      }
    }
  }
  return tidy;
}

// Every .svg in a folder, by name, sorted.
function readFolder(folder, prefix, clean) {
  const icons = {};
  for (const file of readdirSync(folder).filter((name) => name.endsWith('.svg')).sort()) {
    const name = file.slice(0, -4);
    if (!NAME.test(name) || prefix.length + name.length > MAX_STORED_NAME) {
      throw new Error(`${prefix}${name} does not fit the stored name rules`);
    }
    icons[name] = clean(innerDrawing(new URL(file, folder), `${prefix}${name}`));
  }
  return icons;
}

// One entry per line, so a library update reads as a short diff. Values go
// in single quotes: the drawings are full of double quotes, and escaping
// each one would add a sixth to the file. innerDrawing() and searchWords()
// never let a single quote or a backslash through.
function objectLiteral(entries) {
  const lines = Object.entries(entries).map(([key, value]) => {
    if (/['\\\n]/.test(value)) {
      throw new Error(`${key} has a quote, backslash or line break`);
    }
    return `  ${JSON.stringify(key)}: '${value}',`;
  });
  return `{\n${lines.join('\n')}\n}`;
}

// Search words: lower case, one space apart, without the words already in
// the icon's own name.
function searchWords(name, words) {
  const own = new Set(name.split('-'));
  const kept = new Set();
  for (const word of words) {
    const cleaned = String(word).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
    if (cleaned && !own.has(cleaned)) {
      kept.add(cleaned);
    }
  }
  return [...kept].join(' ');
}

// Lucide: every icon in lucide-static, and its tags.json.
const lucideVersion = versionOf('lucide-static');
const lucide = readFolder(new URL('lucide-static/icons/', modules), 'lu-', (body) => body);
const lucideTagSource = JSON.parse(readFileSync(new URL('lucide-static/tags.json', modules), 'utf8'));
const lucideTags = {};
for (const name of Object.keys(lucide)) {
  const words = searchWords(name, lucideTagSource[name] ?? []);
  if (words) {
    lucideTags[name] = words;
  }
}

// Tabler: every outline icon. Each file starts with an invisible 24 by 24
// box (stroke="none"), which draws nothing here, so it is dropped.
const tablerVersion = versionOf('@tabler/icons');
const tabler = readFolder(new URL('@tabler/icons/icons/outline/', modules), 'tb-', (body) => body.replace('<path stroke="none" d="M0 0h24v24H0z" fill="none"/>', ''));
const tablerSource = JSON.parse(readFileSync(new URL('@tabler/icons/icons.json', modules), 'utf8'));
const tablerTags = {};
for (const name of Object.keys(tabler)) {
  const entry = tablerSource[name] ?? {};
  const words = searchWords(name, [...(entry.tags ?? []), entry.category ?? '']);
  if (words) {
    tablerTags[name] = words;
  }
}

const lucideCredit = `Lucide ${lucideVersion} (ISC, https://lucide.dev). Each icon's inside of a
// 24 by 24 outline drawing, by the name a link stores after "lu-".`;
const tablerCredit = `Tabler Icons ${tablerVersion} (MIT, https://tabler.io/icons), the outline
// style. Each icon's inside of a 24 by 24 outline drawing, by the name a link
// stores after "tb-".`;

mkdirSync(new URL('js/icon-sets/', site), { recursive: true });

writeFileSync(new URL('js/icon-sets/lucide.js', site), `// Generated by tools/make-icon-sets.mjs. Do not edit by hand.
//
// ${lucideCredit}

export const ICONS = ${objectLiteral(lucide)};
`);

writeFileSync(new URL('js/icon-sets/lucide-tags.js', site), `// Generated by tools/make-icon-sets.mjs. Do not edit by hand.
//
// Search words for ${lucideCredit.split('.')[0]}, from its tags.json. Loaded
// only by the editor's icon picker.

export const TAGS = ${objectLiteral(lucideTags)};
`);

writeFileSync(new URL('js/icon-sets/tabler.js', site), `// Generated by tools/make-icon-sets.mjs. Do not edit by hand.
//
// ${tablerCredit}

export const ICONS = ${objectLiteral(tabler)};
`);

writeFileSync(new URL('js/icon-sets/tabler-tags.js', site), `// Generated by tools/make-icon-sets.mjs. Do not edit by hand.
//
// Search words for Tabler Icons ${tablerVersion}, from its icons.json: each
// icon's tags and category. Loaded only by the editor's icon picker.

export const TAGS = ${objectLiteral(tablerTags)};
`);

// Animals: one icon per animal from several libraries (animal-list.mjs),
// made into the same 24 by 24 form by animal-icons.mjs and checked here.
const animals = buildAnimals();
for (const [id, body] of Object.entries(animals.icons)) {
  if (!NAME.test(id) || 'an-'.length + id.length > MAX_STORED_NAME) {
    throw new Error(`an-${id} does not fit the stored name rules`);
  }
  checkDrawing(body, `an-${id}`);
}
const animalCount = Object.keys(animals.icons).length;

writeFileSync(new URL('js/icon-sets/animals.js', site), `// Generated by tools/make-icon-sets.mjs from tools/animal-list.mjs. Do not
// edit by hand.
//
// One icon per animal, by the name a link stores after "an-". Each is the
// inside of a 24 by 24 drawing, resized from its library to fit: IconOven
// (MIT), UIX Icons (MIT), Health Icons (MIT), Lucide and Lucide Lab (ISC),
// Material Design Icons (Apache-2.0), IconPark (Apache-2.0) and
// Game-icons.net (CC BY 3.0), with a few drawn for OneLink. Which library
// each animal comes from, and the Game-icons authors, are in
// tools/animal-list.mjs and on the privacy page.

export const ICONS = ${objectLiteral(animals.icons)};
`);

writeFileSync(new URL('js/icon-sets/animals-tags.js', site), `// Generated by tools/make-icon-sets.mjs from tools/animal-list.mjs. Do not
// edit by hand.
//
// The Animals tab: its groups in order (each heading is the translation
// "icon.animals-<group>"), labels where an animal's name read as words would
// be wrong, and search words. Loaded only by the editor's icon picker.

export const GROUPS = [
${animals.groups.map(([group, ids]) => `  [${JSON.stringify(group)}, ${JSON.stringify(ids)}],`).join('\n')}
];

export const TITLES = ${objectLiteral(animals.titles)};

export const TAGS = ${objectLiteral(animals.tags)};
`);

// The privacy page credits every library an icon comes from. Game-icons.net
// asks for its authors by name (CC BY 3.0), so they are listed with their
// icons. The block between the markers is rewritten on every build.
const escapeHtml = (text) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const link = (href, text) => `<a class="text-link" href="${href}" target="_blank" rel="noopener">${escapeHtml(text)}</a>`;
const animalLabel = (id) => (animals.titles[id] ?? id.replace(/-/g, ' ')).toLowerCase();
const byAuthor = {};
for (const entry of animals.gameIcons.filter((item) => !item.cc0)) {
  (byAuthor[entry.author] ??= []).push(animalLabel(entry.id));
}
const authorList = Object.entries(byAuthor)
  .sort(([first], [second]) => first.localeCompare(second))
  .map(([author, ids]) => `${escapeHtml(GAME_ICON_AUTHOR_NAMES[author] ?? author)} (${ids.sort().join(', ')})`)
  .join('; ');
const cc0 = animals.gameIcons.filter((item) => item.cc0).map((item) => `${animalLabel(item.id)} by ${escapeHtml(GAME_ICON_AUTHOR_NAMES[item.author] ?? item.author)}`);
const credits = [
  `${link('https://iconoven.com', 'IconOven')} (MIT), ${link('https://uixicons.com', 'UIX Icons')} (MIT), ${link('https://healthicons.org', 'Health Icons')} (MIT), ${link('https://lucide.dev', 'Lucide')} and ${link('https://github.com/lucide-icons/lucide-lab', 'Lucide Lab')} (ISC), ${link('https://tabler.io/icons', 'Tabler Icons')} (MIT), ${link('https://feathericons.com', 'Feather')} (MIT), ${link('https://pictogrammers.com/library/mdi/', 'Material Design Icons')} (${link('https://www.apache.org/licenses/LICENSE-2.0', 'Apache 2.0')}), ${link('https://iconpark.oceanengine.com', 'IconPark')} (${link('https://www.apache.org/licenses/LICENSE-2.0', 'Apache 2.0')}), ${link('https://simpleicons.org', 'Simple Icons')} (CC0) and ${link('https://flagicons.lipis.dev', 'flag-icons')} (MIT).`,
  `${link('https://game-icons.net', 'Game-icons.net')}, ${link('https://creativecommons.org/licenses/by/3.0/', 'CC BY 3.0')}: ${authorList}.${cc0.length ? ` CC0: ${cc0.join(', ')}.` : ''}`,
];
const privacyFile = new URL('privacy.html', site);
const privacy = readFileSync(privacyFile, 'utf8');
const creditsBlock = /(<!-- icon-credits:start[^>]*-->)[\s\S]*?(<!-- icon-credits:end -->)/;
if (!creditsBlock.test(privacy)) {
  throw new Error('privacy.html has no icon-credits markers');
}
writeFileSync(privacyFile, privacy.replace(creditsBlock, (_whole, start, end) => `${start}\n            <ul class="icon-credits">\n${credits.map((item) => `                <li>${item}</li>`).join('\n')}\n            </ul>\n            ${end}`));

// Lucide Lab, IconOven and UIX (library-icons.mjs), checked like the rest.
function checkLibrary(prefix, library) {
  for (const [name, body] of Object.entries(library.icons)) {
    if (!NAME.test(name) || `${prefix}-`.length + name.length > MAX_STORED_NAME) {
      throw new Error(`${prefix}-${name} does not fit the stored name rules`);
    }
    checkDrawing(body, `${prefix}-${name}`);
  }
  const tags = {};
  for (const [name, words] of Object.entries(library.tags)) {
    const kept = searchWords(name, words);
    if (kept) {
      tags[name] = kept;
    }
  }
  return { ...library, tags, names: Object.keys(library.icons).sort() };
}
const lab = checkLibrary('ll', buildLab());
const iconOven = checkLibrary('io', await buildIconOven());
const uix = checkLibrary('ux', buildUix());

writeFileSync(new URL('js/icon-sets/lucide-lab.js', site), `// Generated by tools/make-icon-sets.mjs. Do not edit by hand.
//
// Lucide Lab ${lab.version} (ISC, https://github.com/lucide-icons/lucide-lab).
// Each icon's inside of a 24 by 24 outline drawing, by the name a link
// stores after "ll-". Lucide Lab has no search words.

export const ICONS = ${objectLiteral(lab.icons)};
`);

// A big library in parts of about PART_SIZE characters, cut between names
// in sorted order (the order icons.js compares them in). Each part's file is
// named after its first icon.
const PART_SIZE = 150000;
function writeParts(prefix, folder, library, credit) {
  const directory = new URL(`js/icon-sets/${folder}/`, site);
  rmSync(directory, { recursive: true, force: true });
  mkdirSync(directory, { recursive: true });
  const starts = [];
  let part = {};
  let size = 0;
  const flush = () => {
    const first = Object.keys(part)[0];
    starts.push(first);
    writeFileSync(new URL(`${first}.js`, directory), `// Generated by tools/make-icon-sets.mjs. Do not edit by hand.
//
// ${credit} The icons from "${first}" up to the next part (js/icon-sets/parts.js).

export const ICONS = ${objectLiteral(part)};
`);
    part = {};
    size = 0;
  };
  for (const name of library.names) {
    part[name] = library.icons[name];
    size += name.length + library.icons[name].length + 8;
    if (size >= PART_SIZE) {
      flush();
    }
  }
  if (Object.keys(part).length) {
    flush();
  }
  return starts;
}

const iconOvenCredit = `IconOven ${iconOven.sourceVersion} (MIT, https://iconoven.com), the Stroke
// style, drawn with a 1.5 unit stroke. Each icon's inside of a 24 by 24
// drawing, by the name a link stores after "io-".`;
const uixCredit = `UIX Icons (MIT, https://uixicons.com), the Regular Rounded style
// (@iconify-json/uix ${uix.version}), drawn with a 1.5 unit stroke. Each
// icon's inside of a 24 by 24 drawing, by the name a link stores after "ux-".`;
const iconOvenParts = writeParts('io', 'iconoven', iconOven, iconOvenCredit);
const uixParts = writeParts('ux', 'uix', uix, uixCredit);

writeFileSync(new URL('js/icon-sets/parts.js', site), `// Generated by tools/make-icon-sets.mjs. Do not edit by hand.
//
// The libraries written in parts, by prefix: each part's first icon, in
// order. An icon is in the last part that starts at or before its name
// (compared with <), in js/icon-sets/<folder>/<first icon>.js.

export const PARTS = {
  io: ${JSON.stringify(iconOvenParts)},
  ux: ${JSON.stringify(uixParts)},
};
`);

// The parts' search files also list every name, since the picker searches
// and shows a library before it has loaded any of its parts.
writeFileSync(new URL('js/icon-sets/iconoven-tags.js', site), `// Generated by tools/make-icon-sets.mjs. Do not edit by hand.
//
// Every IconOven icon's name, and its search words and category from
// @iconoven/icons ${iconOven.sourceVersion}. Loaded only by the editor's icon picker.

export const NAMES = ${JSON.stringify(iconOven.names.join(' '))}.split(' ');

export const TAGS = ${objectLiteral(iconOven.tags)};
`);

writeFileSync(new URL('js/icon-sets/uix-tags.js', site), `// Generated by tools/make-icon-sets.mjs. Do not edit by hand.
//
// Every UIX icon's name, and its synonyms and tags from @uixicons/mcp
// ${uix.searchVersion} (icons.search.json, MIT). Loaded only by the editor's icon
// picker.

export const NAMES = ${JSON.stringify(uix.names.join(' '))}.split(' ');

export const TAGS = ${objectLiteral(uix.tags)};
`);

// The service worker precaches neither IconOven nor UIX (sw.js): it saves
// each part the first time a page uses it, so a new visitor never downloads
// a whole library they may not see.

// The server only needs the names. One space-separated string keeps the file
// small and quick to load in every API function that checks a link.
const storedNames = [
  ...Object.keys(lucide).map((name) => `lu-${name}`),
  ...Object.keys(tabler).map((name) => `tb-${name}`),
  ...Object.keys(animals.icons).map((name) => `an-${name}`),
  ...lab.names.map((name) => `ll-${name}`),
  ...iconOven.names.map((name) => `io-${name}`),
  ...uix.names.map((name) => `ux-${name}`),
];
writeFileSync(new URL('api/_lib/icon-set-names.js', site), `// Generated by tools/make-icon-sets.mjs. Do not edit by hand.
//
// Every name a link may store from the full icon libraries: Lucide
// ${lucideVersion} as "lu-<name>", Tabler Icons ${tablerVersion} (outline)
// as "tb-<name>", the animals (tools/animal-list.mjs) as "an-<id>", Lucide
// Lab ${lab.version} as "ll-<name>", IconOven ${iconOven.sourceVersion} as "io-<name>" and UIX
// Icons as "ux-<name>". The drawings are in js/icon-sets/; the tests check
// the two agree.

export const ICON_SET_NAMES = new Set(
  ${JSON.stringify(storedNames.join(' '))}.split(' ')
);
`);

console.log(`wrote ${Object.keys(lucide).length} Lucide, ${Object.keys(tabler).length} Tabler, ${animalCount} animal, ${lab.names.length} Lucide Lab, ${iconOven.names.length} IconOven (${iconOvenParts.length} parts) and ${uix.names.length} UIX (${uixParts.length} parts) icons`);

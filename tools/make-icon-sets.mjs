// Writes the two full icon libraries a link can use, besides the featured set
// in icon-data.js:
//
//   main-site/js/icon-sets/lucide.js       Lucide (ISC), every icon
//   main-site/js/icon-sets/lucide-tags.js  its search words, for the picker
//   main-site/js/icon-sets/tabler.js       Tabler Icons (MIT), every outline icon
//   main-site/js/icon-sets/tabler-tags.js  its search words and category
//   main-site/api/_lib/icon-set-names.js   every stored name, for the server
//
// A link stores a Lucide icon as "lu-<name>" and a Tabler icon as
// "tb-<name>". Names over 24 characters need migrations/017_icon_sets.sql.
//
// Usage, from tools/:  npm ci && npm run icons
// After a version bump: bump VERSION in main-site/sw.js too.

import { readFileSync, readdirSync, writeFileSync, mkdirSync } from 'node:fs';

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
const ATTRIBUTES = new Set(['d', 'cx', 'cy', 'r', 'rx', 'ry', 'x', 'y', 'x1', 'y1', 'x2', 'y2', 'width', 'height', 'points', 'fill', 'stroke', 'stroke-width', 'opacity']);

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

// The server only needs the names. One space-separated string keeps the file
// small and quick to load in every API function that checks a link.
const storedNames = [...Object.keys(lucide).map((name) => `lu-${name}`), ...Object.keys(tabler).map((name) => `tb-${name}`)];
writeFileSync(new URL('api/_lib/icon-set-names.js', site), `// Generated by tools/make-icon-sets.mjs. Do not edit by hand.
//
// Every name a link may store from the full icon libraries: Lucide
// ${lucideVersion} as "lu-<name>" and Tabler Icons ${tablerVersion} (outline)
// as "tb-<name>". The drawings are in js/icon-sets/; the tests check the two
// agree.

export const ICON_SET_NAMES = new Set(
  ${JSON.stringify(storedNames.join(' '))}.split(' ')
);
`);

console.log(`wrote ${Object.keys(lucide).length} Lucide and ${Object.keys(tabler).length} Tabler icons`);

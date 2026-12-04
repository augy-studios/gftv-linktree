// Builds three more full icon libraries for the link icon picker. Used by
// make-icon-sets.mjs, which writes and checks the files.
//
//   IconOven (MIT), the Stroke style: every icon the official
//     @iconoven/icons package names, drawn from @iconify-json/iconoven (the
//     same drawings; Iconify also keeps the names IconOven has since
//     renamed, which would show each of those icons twice). Search words
//     and category from @iconoven/icons. Its "badge" variants (bell-check,
//     bag-plus and so on) are left out: each cuts a hole for its badge
//     with an SVG <mask>, which make-icon-sets.mjs never lets into a page.
//     The icon each one is a variant of is kept.
//   UIX Icons (MIT), the Regular Rounded style, from @iconify-json/uix.
//     Search words from @uixicons/mcp's icons.search.json (synonyms and
//     tags; MIT, the same file as @uixicons/icons').
//   Lucide Lab (ISC), from @lucide/lab. It has no search words.
//
// IconOven and UIX draw with a 1.5 unit stroke. Their drawings leave that
// width out, and icons.js draws them with stroke-width="1.5" (ICON_SETS'
// stroke). Lucide Lab uses the site's 2 unit stroke, so its drawings are
// used as they are.

import { readFileSync } from 'node:fs';
import { normalise } from './animal-icons.mjs';

const modules = new URL('./node_modules/', import.meta.url);
const readJson = (path) => JSON.parse(readFileSync(new URL(path, modules), 'utf8'));
const versionOf = (packageName) => readJson(`${packageName}/package.json`).version;

const BOX_24 = { width: 24, height: 24, left: 0, top: 0 };

// One Iconify icon's body, flattened into paths for the site's wrapper drawn
// with this stroke width.
function iconifyDrawing(json, name, label, wrapperWidth) {
  const entry = json.icons[name];
  if (!entry) {
    throw new Error(`${label} does not exist`);
  }
  if ((entry.width ?? json.width) !== 24 || (entry.height ?? json.height) !== 24 || entry.left || entry.top || entry.rotate || entry.hFlip || entry.vFlip) {
    throw new Error(`${label} is not a plain 24 by 24 drawing`);
  }
  return normalise(entry.body, BOX_24, {}, label, wrapperWidth, true);
}

export async function buildIconOven() {
  const json = readJson('@iconify-json/iconoven/icons.json');
  // The package's own list of icons, with each one's tags and category.
  const official = await import('@iconoven/icons/icons');
  const icons = {};
  const tags = {};
  const entries = Object.values(official)
    .filter((value) => value && typeof value === 'object' && typeof value.name === 'string' && !value.badge)
    .sort((first, second) => first.name.localeCompare(second.name));
  for (const entry of entries) {
    icons[entry.name] = iconifyDrawing(json, entry.name, `io-${entry.name}`, '1.5');
    tags[entry.name] = [...(entry.tags ?? []), entry.category ?? ''];
  }
  return { icons, tags, version: versionOf('@iconify-json/iconoven'), sourceVersion: versionOf('@iconoven/icons') };
}

export function buildUix() {
  const json = readJson('@iconify-json/uix/icons.json');
  const search = new Map(readJson('@uixicons/mcp/icons.search.json').map((entry) => [entry.name, entry]));
  const icons = {};
  const tags = {};
  for (const name of Object.keys(json.icons).sort()) {
    icons[name] = iconifyDrawing(json, name, `ux-${name}`, '1.5');
    const entry = search.get(name) ?? {};
    tags[name] = [...(entry.synonyms ?? []), ...(entry.tags ?? [])];
  }
  return { icons, tags, version: versionOf('@iconify-json/uix'), searchVersion: versionOf('@uixicons/mcp') };
}

export function buildLab() {
  const nodes = readJson('@lucide/lab/icon-nodes.json');
  const icons = {};
  for (const name of Object.keys(nodes).sort()) {
    icons[name] = nodes[name]
      .map(([tag, attributes]) => {
        const kept = Object.entries(attributes).filter(([key]) => key !== 'key');
        return `<${tag}${kept.map(([key, value]) => ` ${key}="${value}"`).join('')}/>`;
      })
      .join('');
  }
  return { icons, tags: {}, version: versionOf('@lucide/lab') };
}

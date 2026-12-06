// Copies the country flags (flag-icons, MIT) that furcon pills show into
// main-site/assets/flags/, one square drawing per country: <code>.svg, where
// <code> is the ISO 3166 two-letter code in lower case. Only two-letter codes
// (and xk, Kosovo) are copied; flag-icons' regional and organisation flags
// (gb-eng, eu, un, ...) are left out, since a con's region is a country.
//
// The page loads a flag as an <img> only when it shows that country, so the
// whole set costs nothing until it is used.
//
// Run from tools/: npm ci && node make-flags.mjs. Then bump VERSION in sw.js.

import { readdirSync, readFileSync, writeFileSync, mkdirSync, rmSync, copyFileSync } from 'node:fs';

const source = new URL('./node_modules/flag-icons/flags/1x1/', import.meta.url);
const target = new URL('../main-site/assets/flags/', import.meta.url);

rmSync(target, { recursive: true, force: true });
mkdirSync(target, { recursive: true });

const codes = readdirSync(source)
  .map((file) => file.replace(/\.svg$/, ''))
  .filter((code) => /^[a-z]{2}$/.test(code))
  .sort();

let bytes = 0;
for (const code of codes) {
  const svg = readFileSync(new URL(`${code}.svg`, source), 'utf8')
    .replace(/>\s+</g, '><')
    .trim();
  writeFileSync(new URL(`${code}.svg`, target), `${svg}\n`);
  bytes += svg.length;
}
copyFileSync(new URL('./node_modules/flag-icons/LICENSE', import.meta.url), new URL('LICENSE', target));

const version = JSON.parse(readFileSync(new URL('./node_modules/flag-icons/package.json', import.meta.url), 'utf8')).version;
writeFileSync(new URL('NOTICE.txt', target), `Country flags from flag-icons ${version} (MIT, https://flagicons.lipis.dev),
the square (1x1) drawings, with the whitespace between tags removed.
Made by tools/make-flags.mjs; see LICENSE beside this file.
`);

console.log(`wrote ${codes.length} flags, ${Math.round(bytes / 1024)} KB`);

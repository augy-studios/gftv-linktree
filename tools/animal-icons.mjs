// Builds the Animals tab's icons from tools/animal-list.mjs. Used by
// make-icon-sets.mjs, which writes and checks the files.
//
// The icons come from several libraries with different grids and styles, so
// each is turned into the same form as the Lucide and Tabler drawings: the
// inside of a 24 by 24 <svg> that icons.js wraps in fill="none"
// stroke="currentColor" stroke-width="2" with round caps and joins. Groups
// are flattened, transforms applied, every shape becomes a <path> scaled
// into the 24 by 24 box, and each path says its own fill and stroke where
// they differ from that wrapper (a filled drawing gets fill="currentColor"
// stroke="none"; a 1.5 unit outline keeps stroke-width="1.5").

import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { ANIMAL_GROUPS, DRAWN, GAME_ICON_AUTHORS, GAME_ICONS_CC0 } from './animal-list.mjs';

const require = createRequire(import.meta.url);
const svgpath = require('svgpath');
const modules = new URL('./node_modules/', import.meta.url);
const readJson = (path) => JSON.parse(readFileSync(new URL(path, modules), 'utf8'));

// Words added to every animal in a group, for the search box.
const GROUP_WORDS = {
  mammals: 'mammal animal',
  birds: 'bird animal',
  reptiles: 'reptile amphibian animal',
  sea: 'sea ocean marine animal',
  bugs: 'bug insect animal',
  prehistoric: 'prehistoric extinct animal',
  myths: 'myth legend fantasy creature',
  signs: 'animal',
};

// Labels where the id read as words would be wrong ("T rex").
const TITLES = {
  't-rex': 'T-rex',
  'aye-aye': 'Aye-aye',
  'sabre-tooth': 'Sabre-toothed cat',
  'blue-ringed-octopus': 'Blue-ringed octopus',
  'bird-of-paradise': 'Bird of paradise',
  'bee-eater': 'Bee-eater',
  'poison-dart-frog': 'Poison dart frog',
  'spider-web': 'Spider web',
  paw: 'Paw print',
  claw: 'Claw marks',
  hoof: 'Hoof print',
};

const libraries = {};
function library(name) {
  if (libraries[name]) {
    return libraries[name];
  }
  if (name === 'lu') {
    libraries[name] = { type: 'files', folder: new URL('lucide-static/icons/', modules), version: readJson('lucide-static/package.json').version };
  } else if (name === 'lab') {
    libraries[name] = { type: 'nodes', nodes: readJson('@lucide/lab/icon-nodes.json'), version: readJson('@lucide/lab/package.json').version };
  } else {
    libraries[name] = { type: 'iconify', json: readJson(`@iconify-json/${name}/icons.json`), info: readJson(`@iconify-json/${name}/info.json`), version: readJson(`@iconify-json/${name}/package.json`).version };
  }
  return libraries[name];
}

const PAINT = ['fill', 'stroke', 'stroke-width', 'stroke-linecap', 'stroke-linejoin', 'fill-rule', 'clip-rule', 'opacity', 'fill-opacity', 'stroke-opacity', 'stroke-miterlimit'];
const GEOMETRY = ['d', 'cx', 'cy', 'r', 'rx', 'ry', 'x', 'y', 'x1', 'y1', 'x2', 'y2', 'width', 'height', 'points', 'transform', 'pathLength'];
const SHAPES = new Set(['path', 'circle', 'rect', 'line', 'polyline', 'polygon', 'ellipse']);

const number = (value) => Number.parseFloat(value ?? 0) || 0;
const round = (value) => String(Math.round(value * 100) / 100);

function attributes(text) {
  const found = {};
  for (const [, key, value] of text.matchAll(/([a-zA-Z][a-zA-Z0-9:-]*)="([^"]*)"/g)) {
    found[key] = value;
  }
  return found;
}

// Any shape as path data.
function pathData(tag, a) {
  if (tag === 'path') {
    return a.d;
  }
  if (tag === 'circle' || tag === 'ellipse') {
    const cx = number(a.cx);
    const cy = number(a.cy);
    let rx = number(a.r);
    let ry = rx;
    if (tag === 'ellipse') {
      rx = number(a.rx);
      ry = number(a.ry);
    }
    return `M${cx - rx} ${cy}a${rx} ${ry} 0 1 0 ${2 * rx} 0a${rx} ${ry} 0 1 0 ${-2 * rx} 0Z`;
  }
  if (tag === 'line') {
    return `M${number(a.x1)} ${number(a.y1)}L${number(a.x2)} ${number(a.y2)}`;
  }
  if (tag === 'polyline') {
    return `M${a.points.trim()}`;
  }
  if (tag === 'polygon') {
    return `M${a.points.trim()}Z`;
  }
  // rect
  const x = number(a.x);
  const y = number(a.y);
  const w = number(a.width);
  const h = number(a.height);
  let rx = a.rx ?? a.ry;
  let ry = a.ry ?? a.rx;
  rx = Math.min(number(rx), w / 2);
  ry = Math.min(number(ry), h / 2);
  if (!rx && !ry) {
    return `M${x} ${y}h${w}v${h}h${-w}Z`;
  }
  return `M${x + rx} ${y}h${w - 2 * rx}a${rx} ${ry} 0 0 1 ${rx} ${ry}v${h - 2 * ry}a${rx} ${ry} 0 0 1 ${-rx} ${ry}h${-(w - 2 * rx)}a${rx} ${ry} 0 0 1 ${-rx} ${-ry}v${-(h - 2 * ry)}a${rx} ${ry} 0 0 1 ${rx} ${-ry}Z`;
}

// An SVG body drawn on a width by height box (from left, top), as <path>s in
// the 24 by 24 box. defaults is the paint the body assumes from its <svg>;
// wrapperWidth the stroke width icons.js draws the result with. With
// keepShapes, a drawing already on the 24 by 24 grid keeps its own elements
// and path data where nothing needs moving, which is smaller.
export function normalise(body, box, defaults, label, wrapperWidth = '2', keepShapes = false) {
  const scale = 24 / Math.max(box.width, box.height);
  const dx = (24 - box.width * scale) / 2 - box.left * scale;
  const dy = (24 - box.height * scale) / 2 - box.top * scale;
  const stack = [{ paint: { ...defaults }, transform: '' }];
  const out = [];
  const tags = body.replace(/<!--[\s\S]*?-->/g, '').matchAll(/<(\/?)([a-zA-Z-]+)((?:\s+[a-zA-Z][a-zA-Z0-9:-]*="[^"]*")*)\s*(\/?)>/g);
  for (const [, closing, tag, rest, selfClosing] of tags) {
    if (closing) {
      if (tag === 'g') {
        stack.pop();
      }
      continue;
    }
    const a = attributes(rest);
    const parent = stack.at(-1);
    const paint = { ...parent.paint };
    for (const key of PAINT) {
      if (a[key] !== undefined) {
        paint[key] = a[key];
      }
    }
    const transform = `${parent.transform} ${a.transform ?? ''}`.trim();
    if (tag === 'g') {
      if (!selfClosing) {
        stack.push({ paint, transform });
      }
      continue;
    }
    if (!SHAPES.has(tag)) {
      throw new Error(`${label}: <${tag}> is not allowed`);
    }
    for (const key of Object.keys(a)) {
      if (!PAINT.includes(key) && !GEOMETRY.includes(key)) {
        throw new Error(`${label}: ${key}= is not allowed`);
      }
    }
    if (paint.opacity === '0' || (paint.fill === 'none' && paint.stroke === 'none')) {
      continue;
    }
    let element = tag;
    let geometry;
    if (keepShapes && !transform && !box.hFlip && scale === 1 && dx === 0 && dy === 0) {
      geometry = Object.entries(a)
        .filter(([key]) => GEOMETRY.includes(key) && key !== 'transform' && key !== 'pathLength')
        .map(([key, value]) => ` ${key}="${value}"`)
        .join('');
    } else {
      let path = svgpath(pathData(tag, a));
      if (transform) {
        path = path.transform(transform);
      }
      if (box.hFlip) {
        path = path.scale(-1, 1).translate(box.width + 2 * box.left, 0);
      }
      element = 'path';
      geometry = ` d="${path.scale(scale).translate(dx, dy).abs().round(2).toString()}"`;
    }

    // Say only what differs from the wrapper (fill none, stroke currentColor,
    // width 2 or the library's own wrapperWidth, round caps and joins).
    const own = {};
    const fill = (paint.fill ?? 'currentColor').replace(/^currentcolor$/i, 'currentColor');
    const stroke = (paint.stroke ?? 'none').replace(/^currentcolor$/i, 'currentColor');
    if (fill !== 'none') {
      own.fill = fill;
      if (paint['fill-rule'] === 'evenodd') {
        own['fill-rule'] = 'evenodd';
      }
    }
    if (stroke === 'none') {
      own.stroke = 'none';
    } else {
      if (stroke !== 'currentColor') {
        own.stroke = stroke;
      }
      const width = round(number(paint['stroke-width'] ?? 1) * scale);
      if (width !== wrapperWidth) {
        own['stroke-width'] = width;
      }
      for (const key of ['stroke-linecap', 'stroke-linejoin']) {
        if (paint[key] && paint[key] !== 'round') {
          own[key] = paint[key];
        }
      }
    }
    if (paint.opacity && paint.opacity !== '1') {
      own.opacity = paint.opacity;
    }
    for (const value of Object.values(own)) {
      if (value !== 'none' && value !== 'currentColor' && value !== 'evenodd' && !/^[0-9.]+$/.test(value) && !/^(butt|square|miter|bevel)$/.test(value)) {
        throw new Error(`${label}: paint "${value}" is not allowed (only currentColor)`);
      }
    }
    out.push(`<${element}${Object.entries(own).map(([key, value]) => ` ${key}="${value}"`).join('')}${geometry}/>`);
  }
  if (!out.length) {
    throw new Error(`${label} draws nothing`);
  }
  return out.join('');
}

// The site wrapper's paint, which Lucide drawings assume.
const LUCIDE_PAINT = { fill: 'none', stroke: 'currentColor', 'stroke-width': '2', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' };
const BOX_24 = { width: 24, height: 24, left: 0, top: 0 };

function drawing(source, label) {
  if (source === 'drawn') {
    return normalise(DRAWN[label], BOX_24, LUCIDE_PAINT, label);
  }
  const [name, icon] = source.split(':');
  const lib = library(name);
  if (lib.type === 'files') {
    const svg = readFileSync(new URL(`${icon}.svg`, lib.folder), 'utf8');
    return normalise(svg.replace(/^[\s\S]*?<svg[^>]*>|<\/svg>\s*$/g, ''), BOX_24, LUCIDE_PAINT, source);
  }
  if (lib.type === 'nodes') {
    const nodes = lib.nodes[icon];
    if (!nodes) {
      throw new Error(`${source} does not exist`);
    }
    const body = nodes.map(([tag, a]) => `<${tag}${Object.entries(a).filter(([key]) => key !== 'key').map(([key, value]) => ` ${key}="${value}"`).join('')}/>`).join('');
    return normalise(body, BOX_24, LUCIDE_PAINT, source);
  }
  const { json } = lib;
  let entry = json.icons[icon];
  let alias = {};
  if (!entry && json.aliases?.[icon]) {
    alias = json.aliases[icon];
    entry = json.icons[alias.parent];
  }
  if (!entry) {
    throw new Error(`${source} does not exist`);
  }
  const box = {
    width: alias.width ?? entry.width ?? json.width ?? 16,
    height: alias.height ?? entry.height ?? json.height ?? 16,
    left: entry.left ?? json.left ?? 0,
    top: entry.top ?? json.top ?? 0,
    hFlip: Boolean(alias.hFlip ?? entry.hFlip),
  };
  if (alias.rotate || entry.rotate || alias.vFlip || entry.vFlip) {
    throw new Error(`${source}: rotated or flipped icons are not supported`);
  }
  // Iconify draws a body in an <svg> with no paint of its own.
  return normalise(entry.body, box, {}, source);
}

// Search words: lower case, one space apart, without the id's own words.
function searchWords(id, words) {
  const own = new Set(id.split('-'));
  const kept = new Set();
  for (const word of words.join(' ').toLowerCase().split(/[^a-z0-9]+/)) {
    if (word && !own.has(word)) {
      kept.add(word);
    }
  }
  return [...kept].join(' ');
}

export function buildAnimals() {
  const icons = {};
  const tags = {};
  const groups = [];
  const used = {};
  const gameIcons = [];
  for (const [group, entries] of ANIMAL_GROUPS) {
    if (!GROUP_WORDS[group]) {
      throw new Error(`group ${group} has no search words`);
    }
    const ids = [];
    for (const [id, source, words = ''] of entries) {
      if (Object.prototype.hasOwnProperty.call(icons, id)) {
        throw new Error(`${id} is listed twice`);
      }
      icons[id] = drawing(source, id);
      tags[id] = searchWords(id, [words, GROUP_WORDS[group], (TITLES[id] ?? '')]);
      ids.push(id);
      const lib = source.split(':')[0];
      used[lib] = (used[lib] ?? 0) + 1;
      if (lib === 'game-icons') {
        const icon = source.split(':')[1];
        if (!GAME_ICON_AUTHORS[icon]) {
          throw new Error(`${source} has no author in GAME_ICON_AUTHORS`);
        }
        gameIcons.push({ id, icon, author: GAME_ICON_AUTHORS[icon], cc0: GAME_ICONS_CC0.has(icon) });
      }
    }
    groups.push([group, ids]);
  }
  for (const id of Object.keys(DRAWN)) {
    if (!Object.prototype.hasOwnProperty.call(icons, id)) {
      throw new Error(`DRAWN ${id} is not in ANIMAL_GROUPS`);
    }
  }
  const versions = Object.fromEntries(Object.keys(used).filter((lib) => lib !== 'drawn').map((lib) => [lib, library(lib).version]));
  return { icons, tags, groups, titles: TITLES, used, versions, gameIcons };
}

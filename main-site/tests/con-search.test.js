// The editor's con search (js/con-search.js): name, region and year in any
// order, and initials as they are typed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { folded, nameWords, conInitials, makeQuery, conMatches, conRank } from '../js/con-search.js';

const CONS = [
  'Midwest FurFest',
  'Anthrocon',
  'Eurofurence',
  'Biggest Little Fur Con',
  'NordicFuzzCon',
  'Furry Weekend Atlanta',
  'Texas Furry Fiesta',
  'Japan Meeting of Furries',
  'ConFuzzled',
  'Further Confusion',
  'The Energetic Convention (T.E.C.)',
  'Garden State Fur The Weekend',
  'Golden State Fur Con',
  'Anthro Northwest',
  'ZodiaCon',
  'Ancieng Captian FurCon (ACFC) 古都有兽',
  'Flüüfff',
  'Furrburgfest aka Furrburg',
  '兽潮兽聚',
].map((name, index) => ({ id: String(index), name, region: 'Somewhere', year: 2026 }));

function find(text) {
  const words = makeQuery(text);
  return CONS.filter((con) => conMatches(con, words)).map((con) => con.name);
}

test('con search: folds case and accents', () => {
  assert.equal(folded('Flüüfff ČeSFuR'), 'fluufff cesfur');
});

test('con search: names split into words for initials', () => {
  assert.deepEqual(nameWords('Midwest FurFest'), ['midwest', 'fur', 'fest']);
  assert.deepEqual(nameWords('Anthrocon'), ['anthro', 'con']);
  assert.deepEqual(nameWords('Eurofurence'), ['euro', 'furence']);
  assert.deepEqual(nameWords('NordicFuzzCon'), ['nordic', 'fuzz', 'con']);
  assert.deepEqual(nameWords('Ancieng Captian FurCon (ACFC) 古都有兽'), ['ancieng', 'captian', 'fur', 'con']);
  assert.deepEqual(nameWords('Furrburgfest aka Furrburg'), ['furrburgfest']);
  assert.deepEqual(nameWords('兽潮兽聚'), []);
});

test('con search: initials with and without the small words', () => {
  assert.deepEqual(conInitials('Japan Meeting of Furries'), ['jmof', 'jmf']);
  assert.deepEqual(conInitials('Biggest Little Fur Con'), ['blfc']);
  assert.deepEqual(conInitials('Midwest FurFest'), ['mff', 'mwff']);
  assert.deepEqual(conInitials('兽潮兽聚'), []);
});

test('con search: an empty search finds every con', () => {
  assert.equal(makeQuery('   '), null);
  assert.equal(find('').length, CONS.length);
});

test('con search: initials find the con', () => {
  assert.deepEqual(find('MFF'), ['Midwest FurFest']);
  assert.deepEqual(find('ac'), ['Anthrocon', 'ZodiaCon', 'Ancieng Captian FurCon (ACFC) 古都有兽']);
  assert.deepEqual(find('MWFF'), ['Midwest FurFest']);
  assert.deepEqual(find('ANW'), ['Anthro Northwest']);
  assert.deepEqual(find('EF'), ['Eurofurence']);
  assert.deepEqual(find('blfc'), ['Biggest Little Fur Con']);
  assert.deepEqual(find('NFC'), ['NordicFuzzCon']);
  assert.deepEqual(find('FWA'), ['Furry Weekend Atlanta']);
  assert.deepEqual(find('tff'), ['Texas Furry Fiesta']);
  assert.deepEqual(find('JMoF'), ['Japan Meeting of Furries']);
  assert.deepEqual(find('jmf'), ['Japan Meeting of Furries']);
  assert.deepEqual(find('GSFTW'), ['Garden State Fur The Weekend']);
  assert.deepEqual(find('t.e.c.'), ['The Energetic Convention (T.E.C.)']);
});

test('con search: initials match as they are typed', () => {
  assert.deepEqual(find('blf'), ['Biggest Little Fur Con']);
  assert.deepEqual(find('jmo'), ['Japan Meeting of Furries']);
});

test('con search: initials typed with spaces', () => {
  assert.deepEqual(find('GS FC'), ['Golden State Fur Con']);
  assert.equal(find('m f f')[0], 'Midwest FurFest');
});

test('con search: invisible characters are left out', () => {
  assert.equal(makeQuery('\u200b'), null);
  assert.deepEqual(find('\u200bMFF'), ['Midwest FurFest']);
});

test('con search: initials matches rank first', () => {
  const words = makeQuery('ac');
  const ranked = CONS.filter((con) => conMatches(con, words))
    .sort((left, right) => conRank(left, words) - conRank(right, words))
    .map((con) => con.name);
  assert.deepEqual(ranked, ['Anthrocon', 'Ancieng Captian FurCon (ACFC) 古都有兽', 'ZodiaCon']);
  assert.equal(conRank(CONS[0], null), 1);
});

test('con search: words in any order, with the year', () => {
  assert.deepEqual(find('fest midwest'), ['Midwest FurFest']);
  assert.deepEqual(find('fiesta texas 2026'), ['Texas Furry Fiesta']);
  assert.deepEqual(find('mff 2026'), ['Midwest FurFest']);
  assert.deepEqual(find('mff 2025'), []);
  assert.deepEqual(find('midwest fiesta'), []);
});

test('con search: part of a name, an accent left out, and Chinese', () => {
  assert.deepEqual(find('furfe'), ['Midwest FurFest']);
  assert.deepEqual(find('fluufff'), ['Flüüfff']);
  assert.deepEqual(find('furrburg'), ['Furrburgfest aka Furrburg']);
  assert.deepEqual(find('兽潮'), ['兽潮兽聚']);
  assert.deepEqual(find('somewhere').length, CONS.length);
});

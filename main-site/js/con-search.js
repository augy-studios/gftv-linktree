// Searching the con list in the editor's picker. A search finds a con by any
// part of its name, region or year, by several words in any order ("fest
// midwest", "texas 2026"), and by its initials, so "MFF" finds Midwest
// FurFest, "BLFC" Biggest Little Fur Con, "NFC" NordicFuzzCon, "EF"
// Eurofurence and "AC" Anthrocon. Initials match as they are typed: "BLF"
// already finds Biggest Little Fur Con. "Midwest" and the like count as one
// word or two, so MWFF finds Midwest FurFest too, and ANW Anthro Northwest.
//
// While searching, the cons whose initials match come first (conRank), so
// "AC" puts Anthrocon above ZodiaCon and Scotiacon.
//
// No DOM here, so the tests can import it.

// Lower case, no accents, so "Fluufff" finds Flüüfff.
export function folded(text) {
  return String(text).normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase();
}

// Left out of the shorter set of initials: "JMF" and "JMOF" both find Japan
// Meeting of Furries.
const SMALL_WORDS = new Set(['a', 'an', 'and', 'at', 'in', 'of', 'on', 'the', 'to']);

// The words of a con's name, for its initials. A name is split at spaces and
// punctuation, where a capital follows a small letter ("FurFest", "VancouFur"),
// before "fur" inside a word ("Eurofurence"), and before a "con" that ends a
// word ("Anthrocon"). What is in brackets is left out: "(ACFC)" and "aka ..."
// are found as text already.
export function nameWords(name) {
  const words = [];
  const text = String(name)
    .replace(/\([^)]*\)/g, ' ')
    .replace(/\baka\b.*$/i, ' ')
    .replace(/(\p{Ll})(\p{Lu})/gu, '$1 $2')
    .replace(/(\p{Lu})(\p{Lu}\p{Ll})/gu, '$1 $2');
  for (const raw of folded(text).split(/[^\p{L}\p{N}]+/u)) {
    if (!raw) {
      continue;
    }
    // Only Latin words give initials: a Chinese name is found by its text.
    if (!/^[a-z0-9]+$/.test(raw)) {
      continue;
    }
    let rest = raw;
    const parts = [];
    let at = rest.indexOf('fur', 1);
    while (at > 0) {
      parts.push(rest.slice(0, at));
      rest = rest.slice(at);
      at = rest.indexOf('fur', 1);
    }
    if (rest.length > 5 && rest.endsWith('con')) {
      parts.push(rest.slice(0, -3), 'con');
    } else {
      parts.push(rest);
    }
    words.push(...parts);
  }
  return words;
}

// "Midwest", "Northwest" and "Southeast" as two words.
function compassWords(words) {
  return words.flatMap((word) => {
    const parts = word.match(/^(mid|north|south)(west|east)$/);
    if (parts) {
      return [parts[1], parts[2]];
    }
    return [word];
  });
}

// A con's initials, with and without the small words and with "Midwest" as
// one word or two: "jmof" and "jmf"; "mff" and "mwff".
export function conInitials(name) {
  const words = nameWords(name);
  const all = new Set();
  for (const set of [words, compassWords(words)]) {
    all.add(set.map((word) => word[0]).join(''));
    all.add(set.filter((word) => !SMALL_WORDS.has(word)).map((word) => word[0]).join(''));
  }
  all.delete('');
  return [...all];
}

// What was typed, ready to match: its folded words, or null when it is empty.
export function makeQuery(text) {
  // Invisible characters, such as a zero-width space pasted from a chat,
  // are left out.
  const words = folded(text).replace(/\p{Cf}/gu, '').trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) {
    return null;
  }
  return words;
}

// Each con's text and initials, worked out once.
const prepared = new WeakMap();

function prepare(con) {
  let entry = prepared.get(con);
  if (!entry) {
    entry = {
      text: folded(`${con.name} ${con.region || ''} ${con.year || ''}`),
      initials: conInitials(con.name),
    };
    prepared.set(con, entry);
  }
  return entry;
}

function startsInitials(initials, word) {
  const letters = word.replace(/[^\p{L}\p{N}]/gu, '');
  if (letters.length < 2) {
    return false;
  }
  return initials.some((each) => each.startsWith(letters));
}

// Whether the whole search is the start of the con's initials, spaces and
// dots left out: "MFF", "gs fc", "t.e.c.".
function initialsMatch(initials, words) {
  return startsInitials(initials, words.join(''));
}

// Whether a con fits the search: the search is the start of its initials, or
// every word typed is in its name, region or year or is the start of its
// initials ("mff 2026").
export function conMatches(con, words) {
  if (!words) {
    return true;
  }
  const { text, initials } = prepare(con);
  if (initialsMatch(initials, words)) {
    return true;
  }
  return words.every((word) => {
    if (text.includes(word)) {
      return true;
    }
    return startsInitials(initials, word);
  });
}

// Where a con that fits the search goes: 0 when the search is the start of
// its initials, else 1. Sort by this first and keep the order within each.
export function conRank(con, words) {
  if (!words) {
    return 1;
  }
  if (initialsMatch(prepare(con).initials, words)) {
    return 0;
  }
  return 1;
}

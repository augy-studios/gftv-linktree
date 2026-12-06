// A con's region, as GFTV FURST writes it ("Singapore", "Taiwan**",
// "Hong Kong SAR", "United States"), to the ISO 3166 code its flag is filed
// under in assets/flags/ ("sg", "tw", "hk", "us"), or null when it is not
// one country.
//
// English names come from the runtime's own list (Intl.DisplayNames), so a
// country the sheet adds later is found without a change here. ALIASES covers
// the names it writes differently.

// Every two-letter code with a flag in assets/flags/ (tools/make-flags.mjs).
const CODES = (
  'ad ae af ag ai al am ao aq ar as at au aw ax az ba bb bd be bf bg bh bi bj bl bm bn bo bq br bs bt bv bw by bz '
  + 'ca cc cd cf cg ch ci ck cl cm cn co cr cu cv cw cx cy cz de dj dk dm do dz ec ee eg eh er es et fi fj fk fm fo '
  + 'fr ga gb gd ge gf gg gh gi gl gm gn gp gq gr gs gt gu gw gy hk hm hn hr ht hu id ie il im in io iq ir is it je '
  + 'jm jo jp ke kg kh ki km kn kp kr kw ky kz la lb lc li lk lr ls lt lu lv ly ma mc md me mf mg mh mk ml mm mn mo '
  + 'mp mq mr ms mt mu mv mw mx my mz na nc ne nf ng ni nl no np nr nu nz om pa pe pf pg ph pk pl pm pn pr ps pt pw '
  + 'py qa re ro rs ru rw sa sb sc sd se sg sh si sj sk sl sm sn so sr ss st sv sx sy sz tc td tf tg th tj tk tl tm '
  + 'tn to tr tt tv tw tz ua ug um us uy uz va vc ve vg vi vn vu wf ws xk ye yt za zm zw'
).split(' ');

// Names the runtime's list spells another way, already normalised (see key()).
const ALIASES = {
  usa: 'us',
  'united states of america': 'us',
  us: 'us',
  america: 'us',
  uk: 'gb',
  britain: 'gb',
  'great britain': 'gb',
  england: 'gb',
  scotland: 'gb',
  wales: 'gb',
  'northern ireland': 'gb',
  'hong kong': 'hk',
  'hong kong sar': 'hk',
  macau: 'mo',
  macao: 'mo',
  'macau sar': 'mo',
  'macao sar': 'mo',
  taiwan: 'tw',
  'republic of korea': 'kr',
  korea: 'kr',
  'korea south': 'kr',
  'czech republic': 'cz',
  turkey: 'tr',
  turkiye: 'tr',
  'russian federation': 'ru',
  'viet nam': 'vn',
  uae: 'ae',
  'the netherlands': 'nl',
  holland: 'nl',
  'ivory coast': 'ci',
  'cote divoire': 'ci',
  'east timor': 'tl',
  'timor leste': 'tl',
  'north macedonia': 'mk',
  macedonia: 'mk',
  swaziland: 'sz',
  burma: 'mm',
  'cape verde': 'cv',
  palestine: 'ps',
  vatican: 'va',
  kosovo: 'xk',
  'dr congo': 'cd',
  'democratic republic of the congo': 'cd',
  'republic of the congo': 'cg',
  'mainland china': 'cn',
  prc: 'cn',
};

// Lower case, accents and footnote marks dropped, "&" as "and", one space
// between words: "Taiwan**" and "taiwan" read the same.
function key(name) {
  return String(name)
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[*†‡.'’()]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

let byName = null;

function names() {
  if (byName) {
    return byName;
  }
  byName = new Map();
  let display = null;
  try {
    display = new Intl.DisplayNames(['en'], { type: 'region' });
  } catch {
    display = null;
  }
  for (const code of CODES) {
    if (!display) {
      break;
    }
    let name = '';
    try {
      name = display.of(code.toUpperCase());
    } catch {
      name = '';
    }
    if (!name) {
      continue;
    }
    byName.set(key(name), code);
    // "Hong Kong SAR China" is also "Hong Kong SAR" and "Hong Kong".
    byName.set(key(name.replace(/\s*SAR China$/, ' SAR')), code);
  }
  for (const [alias, code] of Object.entries(ALIASES)) {
    byName.set(alias, code);
  }
  return byName;
}

// The flag code for a region, or null. "Singapore / Malaysia" or any other
// region naming more than one place is null: one flag would be wrong.
export function regionCountry(region) {
  let normalised = '';
  if (region) {
    normalised = key(region);
  }
  if (!normalised) {
    return null;
  }
  const code = names().get(normalised);
  if (code) {
    return code;
  }
  return null;
}

import type { Person } from '../fill/data.ts';

/**
 * #159: "Are you located in the US?", "Are you based in the SF Bay Area? If not, would you
 * relocate?": where the person is, from the profile's location, against the place a question
 * names. Only what the profile shows: a place it can't place them in or out of is unknown, and
 * the question is left for the person.
 */

/**
 * Asks where the person is (`place`): `where` when it asks whether they're there now, `relocate`
 * when it also (or only) asks whether they'd move there.
 */
export interface PlaceQuestion {
  place: string;
  where: boolean;
  relocate: boolean;
}

/** Asks whether *you* are somewhere now ("Are you currently located in the US?"). */
export const ASKS_WHERE =
  /\byou(?:'re| are)? (?:currently |now )?(?:located|based|living|residing|reside|live) in\b/;
/** Asks whether you'd move somewhere ("willing to relocate to", "if not, would you relocate?"). */
export const ASKS_RELOCATE =
  /\b(?:willing|open|able) to (?:relocat\w*|move)\b|\bwould you (?:be (?:open|willing) to )?(?:relocat\w*|move)\b|\b(?:if not|otherwise)\b[^?]*\b(?:relocat\w*|move)\b|\brelocating to\b/;

/** The place after "in" / "to": up to the question's end, or a word that ends the place. */
const PLACE = String.raw`(?:the )?([a-z][a-z .'-]{1,60}?)( area| region| metro(?:politan)? area)?(?=\?|,|\.|;|/| if | or | and | for | at | right now| currently| (?:at|in) (?:the )?(?:time|moment)|$)`;

/** A place followed by another ("the US or Canada", "Washington, DC"): never read as one. */
const MORE_PLACES = /^(?:\s*(?:,|\/)\s*[a-z]|\s+or\s+(?!(?:are|would|willing|open|if)\b)[a-z])/;
/**
 * A second condition after the place ("in New York and able to work onsite?"): the profile
 * knows only where they are, so the person answers. "for this role" and "at the time of hire"
 * add nothing.
 */
const MORE_ASKED =
  /^\s+(?:and|while|with|but|plus)\b|^\s+(?:for|at)\s+(?!(?:this|the) (?:role|position|job|opportunity)\b|(?:the |this )?(?:present )?(?:time|moment)\b|present\b)/;

function placeAfter(label: string, lead: RegExp): string | null | undefined {
  // "relocate to, the Bay Area": a comma may follow the lead.
  const match = new RegExp(`${lead.source},?\\s+${PLACE}`).exec(label);
  if (!match?.[1]) return undefined;
  let named = match[1].trim() + (match[2] ? ' area' : '');
  // No place here at all ("located in, or willing to relocate to, …"): nothing to read.
  if (/^(or|a|an|this|that|which|what|your|one|any)\b/.test(named)) return undefined;
  // An abbreviation's last dot ("the U.S. or Canada"): the place ends after it.
  let rest = label.slice(match.index + match[0].length);
  if (/(^|\.)[a-z]$/.test(named) && rest.startsWith('.')) rest = rest.slice(1);
  // "Austin, TX": a city with its US state is one place.
  const withState =
    /^\s*,\s*([a-z]{2}|[a-z]+(?: [a-z]+)?)\b(?=\s*(?:\?|$|,|\.| or | and | if ))/.exec(rest);
  if (withState?.[1] && stateCode(withState[1]) && !match[2]) {
    named = `${named}, ${withState[1]}`;
    rest = rest.slice(withState[0].length);
  }
  // A time phrase adds nothing, but what follows it still counts ("right now and able to …").
  rest = rest.replace(
    /^\s+(?:right now|currently|at present|(?:at|in) (?:the |this )?(?:present )?(?:time|moment))\b/,
    '',
  );
  if (MORE_PLACES.test(rest) || MORE_ASKED.test(rest)) return null;
  return named;
}

/** The place a question asks about, or null when it names none this can read. */
export function placeQuestion(label: string): PlaceQuestion | null {
  const where = ASKS_WHERE.test(label);
  const relocate = ASKS_RELOCATE.test(label);
  if (!where && !relocate) return null;
  // The place the person is asked about: after "you … in", never one a sentence before names
  // ("This role is based in the US. Are you located in California?").
  const inPlace = where ? placeAfter(label, ASKS_WHERE) : undefined;
  const toPlace = placeAfter(label, /\b(?:relocat\w*|move|moving) to/);
  // A list of places, or a place this can't read: the person answers. An "are you there?" that
  // can't be read is never judged against the place they'd move to.
  // "located in, or willing to relocate to, X?": no place after "in" at all, so X is both.
  const inOr = new RegExp(`${ASKS_WHERE.source}\\s*,?\\s*or\\b`).test(label);
  if (inPlace === null || toPlace === null || (where && inPlace === undefined && !inOr)) {
    return null;
  }
  const place = inPlace ?? toPlace;
  if (!place) return null;
  return { place, where, relocate };
}

/** US states by code, as forms name them. */
const US_STATES: Record<string, string> = {
  AL: 'alabama',
  AK: 'alaska',
  AZ: 'arizona',
  AR: 'arkansas',
  CA: 'california',
  CO: 'colorado',
  CT: 'connecticut',
  DE: 'delaware',
  DC: 'district of columbia',
  FL: 'florida',
  GA: 'georgia',
  HI: 'hawaii',
  ID: 'idaho',
  IL: 'illinois',
  IN: 'indiana',
  IA: 'iowa',
  KS: 'kansas',
  KY: 'kentucky',
  LA: 'louisiana',
  ME: 'maine',
  MD: 'maryland',
  MA: 'massachusetts',
  MI: 'michigan',
  MN: 'minnesota',
  MS: 'mississippi',
  MO: 'missouri',
  MT: 'montana',
  NE: 'nebraska',
  NV: 'nevada',
  NH: 'new hampshire',
  NJ: 'new jersey',
  NM: 'new mexico',
  NY: 'new york',
  NC: 'north carolina',
  ND: 'north dakota',
  OH: 'ohio',
  OK: 'oklahoma',
  OR: 'oregon',
  PA: 'pennsylvania',
  RI: 'rhode island',
  SC: 'south carolina',
  SD: 'south dakota',
  TN: 'tennessee',
  TX: 'texas',
  UT: 'utah',
  VT: 'vermont',
  VA: 'virginia',
  WA: 'washington',
  WV: 'west virginia',
  WI: 'wisconsin',
  WY: 'wyoming',
};

/**
 * Other names forms use for a country here, beyond its English name (Intl). Never "america"
 * (some forms mean the Americas), nor England, Scotland or Wales (only part of the UK).
 */
const COUNTRY_ALIASES: Record<string, string[]> = {
  US: ['us', 'u.s', 'u.s.', 'usa', 'u.s.a', 'u.s.a.', 'united states of america'],
  GB: ['uk', 'u.k', 'u.k.', 'great britain', 'britain'],
  AE: ['uae', 'u.a.e', 'u.a.e.'],
  // Names forms still use beside Intl's.
  TR: ['turkey'],
  CZ: ['czech republic'],
  CI: ['ivory coast'],
  MM: ['myanmar', 'burma'],
  BA: ['bosnia and herzegovina', 'bosnia'],
  MK: ['macedonia'],
  SZ: ['swaziland'],
  HK: ['hong kong'],
  KR: ['korea', 'republic of korea'],
};

/** Retired codes Intl still names, after the current ones: never read. */
const RETIRED = new Set([
  'UK',
  'FX',
  'SU',
  'YU',
  'DY',
  'HV',
  'RH',
  'NH',
  'TP',
  'BU',
  'ZR',
  'DD',
  'CS',
  'AN',
  'YD',
  'QU',
]);

/** Every country by the names a place question uses, lazily (Intl's English names). */
let countries: Map<string, string> | undefined;
function countryOf(named: string): string | undefined {
  if (!countries) {
    countries = new Map();
    const display = new Intl.DisplayNames(['en'], { type: 'region' });
    const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
    for (const a of letters) {
      for (const b of letters) {
        const name = display.of(a + b);
        // The first code for a name: a retired code Intl still names (UK, SU, YU) never
        // replaces the current one (GB, RU, RS).
        if (name && name !== a + b && !RETIRED.has(a + b) && !countries.has(clean(name))) {
          countries.set(clean(name), a + b);
        }
      }
    }
    for (const [code, names] of Object.entries(COUNTRY_ALIASES)) {
      for (const name of names) countries.set(name, code);
    }
    // Groupings that aren't countries (Intl names them too).
    // Groupings, and territories or parts of a country (Puerto Rico is in the US).
    for (const code of [
      'EU',
      'EZ',
      'UN',
      'QO',
      'ZZ',
      'XA',
      'XB',
      'PR',
      'GU',
      'VI',
      'AS',
      'MP',
      'UM',
      'IC',
      'EA',
      'CQ',
      'AC',
      'DG',
      'TA',
      'CP',
    ]) {
      const name = display.of(code);
      if (name) countries.delete(clean(name));
    }
    // Names that are also US states, or only part of a country: never a country here.
    for (const name of ['georgia', 'england', 'scotland', 'wales', 'northern ireland']) {
      countries.delete(name);
    }
  }
  return countries.get(named);
}

/** Metro areas forms name, and the cities in them (the best-known; a city not listed is unknown). */
const METROS: { names: RegExp; areaNames?: RegExp; states: string[]; cities: string[] }[] = [
  {
    names: /^(sf |san francisco )?bay( area)?$|^silicon valley$/,
    /** "the San Francisco area": a city's name counts as the metro only with "area". */
    areaNames: /^(sf|san francisco)$/,
    states: ['CA'],
    cities: [
      'san francisco',
      'oakland',
      'berkeley',
      'emeryville',
      'alameda',
      'san jose',
      'palo alto',
      'mountain view',
      'sunnyvale',
      'santa clara',
      'cupertino',
      'milpitas',
      'fremont',
      'hayward',
      'san mateo',
      'redwood city',
      'menlo park',
      'foster city',
      'burlingame',
      'south san francisco',
      'daly city',
      'san bruno',
      'millbrae',
      'belmont',
      'san carlos',
      'los altos',
      'los gatos',
      'campbell',
      'saratoga',
      'walnut creek',
      'pleasanton',
      'dublin',
      'livermore',
      'san ramon',
      'concord',
      'richmond',
      'san leandro',
      'union city',
      'newark',
      'san rafael',
      'mill valley',
      'sausalito',
      'novato',
    ],
  },
  {
    names: /^(new york metro|greater new york|new york city metro|tri-state)$/,
    /** Also "the New York area" (an area, never the state). */
    areaNames: /^(new york|new york city|nyc)$/,
    states: ['NY', 'NJ'],
    cities: [
      'new york',
      'new york city',
      'nyc',
      'manhattan',
      'brooklyn',
      'queens',
      'bronx',
      'the bronx',
      'staten island',
      'long island city',
      'jersey city',
      'hoboken',
      'newark',
      'yonkers',
    ],
  },
  {
    names: /^(greater seattle|seattle metro|puget sound)$/,
    areaNames: /^seattle$/,
    states: ['WA'],
    cities: [
      'seattle',
      'bellevue',
      'redmond',
      'kirkland',
      'bothell',
      'renton',
      'tacoma',
      'everett',
      'issaquah',
      'sammamish',
    ],
  },
  {
    names: /^(greater los angeles|socal|southern california)$/,
    areaNames: /^(los angeles|la)$/,
    states: ['CA'],
    cities: [
      'los angeles',
      'santa monica',
      'culver city',
      'pasadena',
      'burbank',
      'glendale',
      'long beach',
      'irvine',
      'el segundo',
      'playa vista',
      'venice',
      'beverly hills',
      'west hollywood',
      'torrance',
    ],
  },
  {
    names: /^(greater boston|boston metro)$/,
    areaNames: /^boston$/,
    states: ['MA'],
    cities: [
      'boston',
      'cambridge',
      'somerville',
      'brookline',
      'newton',
      'waltham',
      'quincy',
      'burlington',
      'lexington',
    ],
  },
];

const clean = (value: string) => value.toLowerCase().replace(/\s+/g, ' ').trim();

/** State names that also name a country or a city: never read as the state. */
const AMBIGUOUS = new Set(['georgia', 'washington']);

/**
 * #159: whether a place is one this can ever place someone in or out of (a country, an
 * unambiguous US state, a metro area). Anything else is the person's to answer, and to save.
 */
export function knownPlace(place: string): boolean {
  const asked = clean(place).replace(/^the /, '');
  const named = asked.replace(/ area$/, '');
  const area = / area$/.test(asked) || named === 'new york';
  if (countryOf(named)) return true;
  // "Austin, TX": a city with its US state.
  const withState = /^.+, ([a-z]+(?: [a-z]+)?)$/.exec(asked);
  if (withState?.[1] && stateCode(withState[1])) return true;
  if (
    METROS.some(
      (m) => m.names.test(named) || m.names.test(asked) || (area && m.areaNames?.test(named)),
    )
  ) {
    return true;
  }
  return !AMBIGUOUS.has(named) && Object.values(US_STATES).includes(named);
}

/** A saved region as a US state code (a code, or a state's full name), or undefined. */
function stateCode(region: string | undefined): string | undefined {
  if (!region) return undefined;
  const value = clean(region).replace(/\.$/, '');
  if (/^[a-z]{2}$/.test(value) && US_STATES[value.toUpperCase()]) return value.toUpperCase();
  return Object.entries(US_STATES).find(([, name]) => name === value)?.[0];
}

/**
 * Whether the person is in `place`: true or false when the profile shows it, undefined when it
 * can't tell (no location saved, or a place this doesn't know).
 */
export function isIn(person: Person, place: string): boolean | undefined {
  const where = person.location;
  if (!where) return undefined;
  const asked = clean(place).replace(/^the /, '');
  // "the New York area", and "New York" alone (most often the city): a metro, never the state.
  const named = asked.replace(/ area$/, '');
  const area = / area$/.test(asked) || named === 'new york';
  const city = where.city ? clean(where.city) : undefined;
  const country = where.country;
  const state = country === 'US' ? stateCode(where.region) : undefined;

  const metro = METROS.find(
    (m) => m.names.test(named) || m.names.test(asked) || (area && m.areaNames?.test(named)),
  );
  if (!area || !metro) {
    // A country.
    const code = countryOf(named);
    if (code) return country === code;
    // A US state, by name; never one that's also a country or a city (Georgia, Washington).
    if (AMBIGUOUS.has(named)) return undefined;
    const stateAsked = Object.entries(US_STATES).find(([, name]) => name === named)?.[0];
    if (stateAsked) {
      if (country !== 'US') return false;
      return state === undefined ? undefined : state === stateAsked;
    }
  }
  // A metro area: its best-known cities, in its own states only (Newark, NJ is not Newark, CA).
  if (metro) {
    if (country !== 'US') return false;
    if (state === undefined) return undefined;
    // "New York" alone: New York state's cities only (New Jersey only with "the New York area").
    const states = named === 'new york' && !/ area$/.test(asked) ? ['NY'] : metro.states;
    if (!states.includes(state)) return false;
    return city !== undefined && metro.cities.includes(city) ? true : undefined;
  }
  // "Austin, TX": in it when the city and state are the profile's; out of it when the state
  // isn't. A city alone ("based in Portland?") is never answered: the name is in other states.
  const withState = /^(.+), ([a-z]+(?: [a-z]+)?)$/.exec(asked);
  const stateAsked = withState?.[2] ? stateCode(withState[2]) : undefined;
  if (withState && stateAsked) {
    if (country !== 'US') return false;
    if (state === undefined) return undefined;
    if (state !== stateAsked) return false;
    return city === clean(withState[1] ?? '') ? true : undefined;
  }
  return undefined;
}

/**
 * Greenhouse's "Location (City)" options, as its place search words them ("San Francisco,
 * California, United States"): the one that is the profile's city, in its country, and in its
 * region when one is saved. A city name found in two regions with none saved (Hyderabad in
 * Telangana and in Andhra Pradesh) is the person's to choose. The same place listed twice is one.
 */
export function cityPick(person: Person): ((options: string[]) => number | null) | null {
  const where = person.location;
  if (!where?.city) return null;
  const city = clean(where.city);
  const region = where.region ? clean(where.region).replace(/\.$/, '') : undefined;
  const state = where.country === 'US' ? stateCode(where.region) : undefined;
  return (options) => {
    const places = new Set<string>();
    let first: number | null = null;
    options.forEach((option, index) => {
      const parts = option.split(',').map(clean);
      const last = parts.at(-1);
      if (parts.length < 2 || !last || parts[0] !== city || countryOf(last) !== where.country) {
        return;
      }
      const middle = parts.slice(1, -1).join(', ');
      if (region !== undefined && (state ? stateCode(middle) !== state : middle !== region)) return;
      places.add(parts.join(', '));
      first ??= index;
    });
    return places.size === 1 ? first : null;
  };
}

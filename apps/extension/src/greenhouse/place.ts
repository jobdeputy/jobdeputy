import type { Person } from '../fill/data.ts';

/**
 * #159: "Are you located in the US?", "Are you based in the SF Bay Area? If not, would you
 * relocate?": where the person is, from the profile's location, against the place a question
 * names. Only what the profile shows: a place it can't place them in or out of is unknown, and
 * the question is left for the person.
 */

/** Asks where the person is (`place`), and maybe whether they'd move there (`relocate`). */
export interface PlaceQuestion {
  place: string;
  relocate: boolean;
}

const WHERE = String.raw`(?:currently )?(?:located|based|living|residing|reside|live|work(?:ing)?) in`;
const TO = String.raw`(?:relocat(?:e|ing|ion)|move|moving) to`;
/** The place a question names: up to its end, a comma, or "if not" / "or" / "for this role". */
const PLACE = String.raw`(?:the )?([a-z][a-z .'-]{1,60}?)(?: area| region| metro(?:politan)? area)?(?=\?|,|\.|;| if | or | and | for | (?:at|in) (?:the )?(?:time|moment)|$)`;

/** The place a question asks the person to be in, or null when it names none. */
export function placeQuestion(label: string): PlaceQuestion | null {
  const relocate = /relocat|\bmove\b|\bmoving\b/.test(label);
  const where = new RegExp(`\\b${WHERE} ${PLACE}`).exec(label);
  // "based in or willing to relocate to the Bay Area": the place follows "relocate to".
  const to = new RegExp(`\\b${TO} ${PLACE}`).exec(label);
  const named = (where?.[1] ?? to?.[1])?.trim();
  if (!named || named === 'or' || /^(or|a|an|this|which|what|your)\b/.test(named)) {
    return to?.[1] ? { place: to[1].trim(), relocate: true } : null;
  }
  return { place: named, relocate };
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

/** How forms name a country, by its code (beyond its English name). */
const COUNTRY_ALIASES: Record<string, string[]> = {
  US: [
    'us',
    'u.s',
    'u.s.',
    'usa',
    'u.s.a',
    'u.s.a.',
    'united states',
    'united states of america',
    'america',
    'the us',
    'the united states',
  ],
  GB: ['uk', 'u.k', 'u.k.', 'united kingdom', 'great britain', 'britain', 'england'],
  IN: ['india'],
  CA: ['canada'],
};

/** Metro areas forms name, and the cities in them (the best-known; a city not listed is unknown). */
const METROS: { names: RegExp; state: string; cities: string[] }[] = [
  {
    names: /^(sf |san francisco )?bay( area)?$|^silicon valley$|^(sf|san francisco)$/,
    state: 'CA',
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
    names: /^(nyc|new york city|new york metro|greater new york|new york city metro|tri-state)$/,
    state: 'NY',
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
    names: /^(seattle|greater seattle|seattle metro|puget sound)$/,
    state: 'WA',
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
    names: /^(los angeles|la|greater los angeles|socal|southern california)$/,
    state: 'CA',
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
    names: /^(boston|greater boston|boston metro)$/,
    state: 'MA',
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

/**
 * Whether the person is in `place`: true or false when the profile shows it, undefined when it
 * can't tell (no location saved, or a place this doesn't know).
 */
export function isIn(person: Person, place: string): boolean | undefined {
  const where = person.location;
  if (!where) return undefined;
  const named = clean(place).replace(/^the /, '');
  const city = where.city ? clean(where.city) : undefined;
  const region = where.region ? clean(where.region) : undefined;
  const country = where.country;

  // A country.
  for (const [code, names] of Object.entries(COUNTRY_ALIASES)) {
    if (names.includes(named)) return country === code;
  }
  // A US state, by name.
  const state = Object.entries(US_STATES).find(([, name]) => name === named)?.[0];
  if (state) {
    if (country !== 'US') return false;
    if (!region) return undefined;
    return region.toUpperCase() === state || region === named;
  }
  // A metro area: known cities only.
  const metro = METROS.find((m) => m.names.test(named));
  if (metro) {
    if (country !== 'US') return false;
    if (!city) return undefined;
    if (metro.cities.includes(city)) return true;
    // Elsewhere in the same state, or another state: out of it, as far as the profile shows,
    // but only for a city the table would know (a small town beside the metro stays unknown).
    if (region && region.toUpperCase() !== metro.state) return false;
    return undefined;
  }
  // The person's own city ("based in Austin").
  if (city && named === city) return true;
  return undefined;
}

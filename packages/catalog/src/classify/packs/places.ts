/**
 * #378: a place as a posting writes it ("Austin, TX", "Bengaluru, Karnataka, India",
 * "Greater London") read against the country packs' names. No network call, no gazetteer
 * beyond the packs' tables: an unknown name stays unknown.
 *
 * A name is resolved only as far as all its readings agree. "Springfield" is in three
 * states, so it gives the US and no state; "Cambridge" is in England and Massachusetts, so
 * it gives nothing; "Hyderabad" is also a city in Pakistan, so it gives nothing until the
 * text names India or Telangana beside it. A qualifier that reads two ways ("IN": India or
 * Indiana; "CA": California, and Canada's ISO code) settles only a name that is itself in
 * one country.
 */
import { type CountryPack, type PackCountry, placeKey } from './country.js';

/** A place read from text, as far as it is sure. */
export interface PackPlace {
  country: PackCountry;
  /** A US state's code, a UK nation's or an Indian state's name. */
  region?: string;
  city?: string;
}

type Kind = 'country' | 'region' | 'city' | 'area';
interface Reading extends PackPlace {
  kind: Kind;
}

/** Longer text is no one place. */
export const MAX_PLACE = 200;
/** More parts than "city, county, state, country" is no one place either. */
const MAX_PARTS = 4;

/**
 * US state codes that are also ISO 3166 country codes ("CA" is Canada's, "IN" India's, "DE"
 * Germany's): beside a city the packs do not know, they say nothing sure.
 */
const CODES_OF_COUNTRIES = new Set(
  'AL AR AZ CA CO DE GA ID IL IN KY LA MA MD ME MN MS MT NC NE PA SC SD TN VA'.split(' '),
);

/** "Greater Boston", "Seattle Metro Area": the place is the city. */
const AROUND = [/^greater /, / (?:metropolitan|metro) area$/, / metro$/, / area$/];

export interface PlaceReader {
  /** One place: `undefined` when the text is no place the packs know for sure. */
  read(text: string): PackPlace | undefined;
  /** Several places in one text ("New York, NY; London, UK"), each read alone. */
  readAll(text: string): PackPlace[];
  /** For the classifier core's `isPlace`: whether a part of a title is only a place name. */
  isPlace(text: string): boolean;
}

function add<V>(map: Map<string, V[]>, key: string, value: V) {
  if (key === '') return;
  const list = map.get(key);
  if (list) list.push(value);
  else map.set(key, [value]);
}

/** The pack's `cities` text as rows: `[name, region, ...aliases]`. */
export function cityRows(pack: CountryPack): string[][] {
  return pack.cities
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '')
    .map((line) => line.split('|').map((cell) => cell.trim()));
}

/**
 * Names that are words of a title more often than a place in one ("Engineer - Phoenix" is a
 * project; "Reading" a skill): the classifier's `isPlace` does not take them, though they are
 * places when a feed's place field says so.
 */
const WORDS_TOO = new Set(
  [
    'Reading',
    'Hammersmith',
    'Bath',
    'Providence',
    'Phoenix',
    'Aurora',
    'Charlotte',
    'Madison',
    'Lincoln',
    'Jackson',
    'Henderson',
    'Irving',
    'Gilbert',
    'Chandler',
    'Garland',
    'Columbia',
    'Columbus',
    'Durham',
    'Mesa',
    'Eugene',
    'Preston',
    'Derby',
    'Hull',
    'Cary',
    'Edison',
    'Newport',
    'Salem',
    'Kota',
    'Midwest',
    'Midlands',
    'DMV',
    'MMR',
    'BKC',
    'RTP',
    'DFW',
  ].map(placeKey),
);

export function createPlaceReader(packs: readonly CountryPack[]): PlaceReader {
  /** What a name alone can be. */
  const heads = new Map<string, Reading[]>();
  /** What a later part ("TX", "Karnataka", "UK") can say about the parts before it. */
  const qualifiers = new Map<string, Reading[]>();
  /** Names that are also a large place outside the packs' countries, with those countries. */
  const elsewhere = new Map<string, Set<string>>();

  for (const pack of packs) {
    const country = pack.country;
    for (const name of pack.names) {
      add(heads, placeKey(name), { kind: 'country', country });
      add(qualifiers, placeKey(name), { kind: 'country', country });
    }
    add(qualifiers, placeKey(country), { kind: 'country', country });
    const regions = new Set<string>();
    for (const region of pack.regions) {
      regions.add(region.id);
      const reading: Reading = { kind: 'region', country, region: region.id };
      for (const name of [region.name, ...(region.aliases ?? [])]) {
        add(heads, placeKey(name), reading);
        add(qualifiers, placeKey(name), reading);
      }
      if (region.code !== undefined) add(qualifiers, placeKey(region.code), reading);
    }
    const check = (region: string | undefined, what: string) => {
      if (region !== undefined && !regions.has(region)) {
        throw new Error(`The ${country} pack: ${what} names a region it does not have: ${region}`);
      }
    };
    for (const [name, region, ...aliases] of cityRows(pack)) {
      if (name === undefined || region === undefined) continue;
      check(region, name);
      const reading: Reading = { kind: 'city', country, region, city: name };
      for (const written of [name, ...aliases]) {
        add(heads, placeKey(written), reading);
        // "Whitefield, Bangalore", "Manhattan, New York": a part of the city, then the city.
        add(qualifiers, placeKey(written), reading);
      }
    }
    for (const area of pack.areas) {
      check(area.region, area.name);
      add(heads, placeKey(area.name), {
        kind: 'area',
        country,
        ...(area.region !== undefined ? { region: area.region } : {}),
        ...(area.city !== undefined ? { city: area.city } : {}),
      });
    }
    for (const [name, where] of Object.entries(pack.elsewhere)) {
      const codes = elsewhere.get(placeKey(name)) ?? new Set<string>();
      for (const code of where.split(/[ ,]+/)) if (code !== '') codes.add(code.toUpperCase());
      elsewhere.set(placeKey(name), codes);
    }
  }

  const headOf = (key: string): Reading[] | undefined => {
    const found = heads.get(key);
    if (found) return found;
    let inner = key;
    for (const around of AROUND) inner = inner.replace(around, '');
    return inner !== key ? heads.get(inner) : undefined;
  };

  const read = (text: string): PackPlace | undefined => {
    if (text.length > MAX_PLACE) return undefined;
    // Workday's "USA-CA-San Jose" and "IN-KA-Bangalore": the same parts, the other way round.
    const coded = /^\s*([A-Za-z]{2,3})\s?-\s?([A-Za-z]{2,3})\s?-\s?([^-,]+)$/.exec(text);
    const ordered = coded ? `${coded[3]}, ${coded[2]}, ${coded[1]}` : text;
    const parts = ordered
      .split(/[,()]/)
      .map(placeKey)
      .filter((part) => part !== '');
    const [head, ...rest] = parts;
    if (head === undefined || parts.length > MAX_PARTS) return undefined;

    const said = rest.map((part) => qualifiers.get(part));
    if (said.some((readings) => readings === undefined)) return undefined;
    const quals = said as Reading[][];
    let found = headOf(head);
    const countries = (readings: readonly Reading[]) => new Set(readings.map((r) => r.country));

    if (found === undefined) {
      // A name the packs do not know, before a state or a country they do ("Redmond, WA").
      if (quals.length === 0) return undefined;
      const sure = rest.every(
        (part) =>
          !elsewhere.has(part) &&
          !(CODES_OF_COUNTRIES.has(part.toUpperCase()) && rest.length === 1),
      );
      if (!sure) return undefined;
      found = quals.flat();
      for (const readings of quals) found = found.filter((r) => readings.some((q) => fits(r, q)));
      return merge(found);
    }

    if (quals.length === 0) {
      if (elsewhere.has(head)) return undefined;
      return merge(found);
    }
    // "Richmond, CA" may be British Columbia's: Canada's code beside a name Canada has too.
    const also = elsewhere.get(head);
    if (also && rest.some((part) => also.has(part.toUpperCase()))) return undefined;
    for (const readings of quals) {
      // "Salem, IN": a qualifier of two countries settles only a name of one.
      if (countries(readings).size > 1 && countries(found).size > 1) return undefined;
      found = found.filter((r) => readings.some((q) => fits(r, q)));
    }
    return merge(found);
  };

  const readAll = (text: string): PackPlace[] => {
    const out: PackPlace[] = [];
    // " or " in lower case only: "Portland, OR" is Oregon.
    for (const one of text
      .slice(0, MAX_PLACE * 5)
      .split(/[;|/\n]| or /)
      .slice(0, 20)) {
      const place = read(one);
      if (place) out.push(place);
    }
    return out;
  };

  const isPlace = (text: string): boolean => {
    if (text.length > MAX_PLACE) return false;
    return text.split('/').every((one) => {
      const key = placeKey(one);
      // Two letters ("OR", "IN", "PA") are a word, an operating room or a role as often.
      return key.length > 2 && !WORDS_TOO.has(key) && headOf(key) !== undefined;
    });
  };

  return { read, readAll, isPlace };
}

/** Whether a reading of the name agrees with a reading of the qualifier after it. */
function fits(reading: Reading, qualifier: Reading): boolean {
  if (reading.country !== qualifier.country) return false;
  if (qualifier.kind === 'country') return true;
  // A state after a country's name ("USA, CA") is no place we read.
  if (reading.kind === 'country') return false;
  if (reading.region !== undefined && reading.region !== qualifier.region) return false;
  // After a city's name, only that city or a part of it ("Whitefield, Bangalore").
  if (qualifier.kind === 'city') {
    return (
      reading.kind !== 'region' && (reading.city === undefined || reading.city === qualifier.city)
    );
  }
  return true;
}

/** What every reading agrees on; a city's reading wins over its own region's same name. */
function merge(readings: readonly Reading[]): PackPlace | undefined {
  if (readings.length === 0) return undefined;
  // "New York" is the city and the state, "Delhi" the city and the territory: the city.
  const cities = readings.filter((r) => r.kind === 'city');
  const kept = readings.filter(
    (r) =>
      !(
        r.kind === 'region' && cities.some((c) => c.country === r.country && c.region === r.region)
      ),
  );
  const first = kept[0] as Reading;
  if (kept.some((r) => r.country !== first.country)) return undefined;
  const region = kept.every((r) => r.region === first.region) ? first.region : undefined;
  const city = kept.every((r) => r.city === first.city) ? first.city : undefined;
  return {
    country: first.country,
    ...(region !== undefined ? { region } : {}),
    ...(city !== undefined && region !== undefined ? { city } : {}),
  };
}

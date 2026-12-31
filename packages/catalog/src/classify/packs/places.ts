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
 * US state codes that job boards also write for somewhere else: a country's ISO code they use
 * as one ("CA" Canada, "DE" Germany, "IN" India, "IL" Israel, "AR" Argentina, "CO" Colombia,
 * "ID" Indonesia, "MT" Malta), or another country's state ("WA" Western Australia). Beside a
 * town the packs do not know, they say nothing sure: "Perth, WA" is Australia's. ("NT" and
 * "SA" are Australia's too, but no US state's, so they are no qualifier here at all.) India's
 * "HR", "MH", "MP" and "AS" are also countries' codes (Croatia, the Marshall Islands, the
 * Northern Mariana Islands, American Samoa), so they join the set.
 */
const CODES_OF_COUNTRIES = new Set('CA DE IN IL AR CO ID MT WA AS HR MH MP'.split(' '));

/** A ZIP code, a UK postcode or an Indian PIN after a place: "TX 78701", "London EC2A 4NE". */
const POSTCODE_AFTER = /\s(?:\d{5}(?:-\d{4})?|\d{6}|[A-Z]{1,2}\d[A-Z\d]?(?:\s?\d[A-Z]{2})?)\s*$/i;
/** A part that is only one: "London, EC1", "Austin, 78701". */
const POSTCODE_ONLY = /^\s*(?:\d{5}(?:-\d{4})?|\d{6}|[A-Z]{1,2}\d[A-Z\d]?(?:\s?\d[A-Z]{2})?)\s*$/i;

/** "Greater Boston", "Seattle Metro Area": the place is the city. */
const AROUND = [/^greater /, / (?:metropolitan|metro) area$/, / metro$/, / area$/];

/** How much of a text that names several places is read, and how many of its parts. */
const MAX_PARTS_TEXT = MAX_PLACE * 5;
const MAX_PLACES_IN_TEXT = 20;
/** What stands between two places: "New York; London", "Leeds | York", "Pune or Remote". */
const PART_MARK = /[;|/\n•]| or /;
const PART_MARK_AT_START = /^(?:[;|/\n•]| or )/;
/** A street address ("12 Example Street"): no place of its own. */
const NO_PLACE_OF_ITS_OWN = /^\d+[a-z]?\s/i;

/** #1196: a market some employers write after the country ("Austin, Texas, United States, AMER"). */
const MARKET_AFTER = /, ?(?:AMER|APAC|EMEA)$/;
/** What stands between a country written first and its place: "UK - London", "US-NYC". */
const AFTER_COUNTRY = /^ ?[-–—:,] ?(?=[^\s])/;
/** What may stand between a place and the country after it, a comma aside: "CA. USA". */
const BEFORE_COUNTRY = /[\s.,–—-]$/;

/** "Non-US", "Outside the UK": the country is where the job is not. */
const EXCLUDES = /\b(?:non|not|no|ex|outside|except|excluding|excl|without|but)\b/i;

/** Operating room, physician assistant, medical assistant, doctor: "Boston, MA - Surgery, OR". */
const WORK_CODES = new Set(['OR', 'PA', 'MA', 'MD']);

/** One part of a text that names several places. */
export interface PlacePart {
  text: string;
  place?: PackPlace;
  /** Only a postcode or a street address: it counts as a part, and is kept as no place. */
  address?: true;
}

/**
 * A part's words without the marks around them: ", - London, UK" is "London, UK". A full
 * stop stays after a lone letter ("Washington, D.C."). The end is read backwards: a pattern
 * for the marks at the end tries again from each of them, so its time grows with the square of a
 * row of dashes (callers cut the text first; this holds without them).
 */
export function tidyPart(text: string): string {
  const part = text.replace(/^[^\p{L}\p{N}]+/u, '');
  const chars = Array.from(part);
  let end = chars.length;
  while (end > 0 && !/[\p{L}\p{N}.]/u.test(chars[end - 1] ?? '')) end--;
  let stops = end;
  while (stops > 0 && chars[stops - 1] === '.') stops--;
  const letter = (at: number) => /\p{L}/u.test(chars[at] ?? '');
  const lone = stops > 0 && letter(stops - 1) && !letter(stops - 2);
  // After a lone letter one full stop is its own, and any more are not.
  if (stops < end) end = lone ? stops + 1 : stops;
  return chars.slice(0, end).join('');
}

export interface PlaceReader {
  /** One place: `undefined` when the text is no place the packs know for sure. */
  read(text: string): PackPlace | undefined;
  /** Several places in one text ("New York, NY; London, UK"), each read alone. */
  readAll(text: string): PackPlace[];
  /** The same, each with the words it was read from. */
  readEach(text: string): { text: string; place: PackPlace }[];
  /**
   * Every part of such a text, with its place when the packs know it ("Berlin" has none).
   * `prepare` gives, for a part as written, the words to read it from and the words to keep.
   */
  readParts(text: string, prepare?: (part: string) => { read: string; text: string }): PlacePart[];
  /** A region by a code that names only it ("TX"), for a list of codes ("CA, NY or TX"). */
  regionByCode(code: string): PackPlace | undefined;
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
  /** The towns read only beside their region's code, by that code. */
  const towns = new Map<string, { names: Set<string> }>();
  /** The countries' names and codes as they are written, the longest first. */
  const written = packs
    .flatMap((pack) => [...pack.names, pack.country])
    .sort((a, b) => b.length - a.length);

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
    for (const [region, names] of Object.entries(pack.towns ?? {})) {
      check(region, 'its list of towns');
      const keys = names.split('|').map(placeKey);
      towns.set(region, { names: new Set(keys.filter((name) => name !== '')) });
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
      // "Austin, TX 78701", "London EC2A 4NE", "London, EC1", "Mumbai 400001": the code goes.
      .filter((part) => !POSTCODE_ONLY.test(part))
      .map((part) => placeKey(part.replace(POSTCODE_AFTER, '')))
      .filter((part) => part !== '');
    const [head, ...rest] = parts;
    if (head === undefined || parts.length > MAX_PARTS) return undefined;

    const said = rest.map((part) => qualifiers.get(part));
    if (said.some((readings) => readings === undefined)) return undefined;
    const quals = said as Reading[][];
    // Before what the name is elsewhere: "Kent, WA" is no part of England.
    // "Washington" is the city too, so "Arlington, Washington" stays as unsure as it was.
    const beside = quals[0]?.find(
      (q) =>
        q.kind === 'region' &&
        !quals[0]?.some((other) => other.kind === 'city') &&
        towns.get(q.region as string)?.names.has(head) &&
        quals.slice(1).every((later) => later.some((r) => fits(q, r))),
    );
    if (beside) return { country: beside.country, region: beside.region as string };
    let found = headOf(head);
    const countries = (readings: readonly Reading[]) => new Set(readings.map((r) => r.country));

    // A town the packs do not know there, before a state or a country they do ("Malvern, PA").
    const townIn = (): PackPlace | undefined => {
      if (quals.length === 0) return undefined;
      // "US, UK": two countries, not a town called US in the UK.
      const own = heads.get(head)?.find((q) => q.kind === 'country')?.country;
      const countriesOnly = quals.every((readings) => readings.every((q) => q.kind === 'country'));
      if (own && countriesOnly) return undefined;
      // "Casablanca, MA" is Morocco's, not a town in Massachusetts.
      if (elsewhere.has(head)) return undefined;
      const sure = rest.every(
        (part) =>
          !elsewhere.has(part) &&
          !(CODES_OF_COUNTRIES.has(part.toUpperCase()) && rest.length === 1),
      );
      if (!sure) return undefined;
      let inside = quals.flat();
      for (const readings of quals) inside = inside.filter((r) => readings.some((q) => fits(r, q)));
      // "US, London", "UK, IN": the second is in another country than the first.
      const place = merge(inside);
      return own && place?.country !== own ? undefined : place;
    };
    if (found === undefined) return townIn();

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
    // "Columbia, MD": a name we list only in other states, so a town we do not.
    if (found.length === 0 && !elsewhere.has(head)) return townIn();
    return merge(found);
  };

  const isRegion = (text: string) =>
    qualifiers.get(placeKey(text))?.some((reading) => reading.kind === 'region') === true;
  const isCountry = (text: string) =>
    qualifiers.get(placeKey(text))?.every((reading) => reading.kind === 'country') === true;

  /** Sure enough to stand beside another country: a country, or a city its pack has. */
  const isKnown = (text: string, place: PackPlace) => place.city !== undefined || isCountry(text);

  const codeOf = (name: string) => packs.find((pack) => pack.country === name)?.country;

  /** "US, UK and India": a place each, when the words are countries and nothing else. */
  const countriesIn = (text: string): PlacePart[] | undefined => {
    const names = isCountry(text)
      ? [text]
      : text
          .split(/,|&| and /)
          .map((part) => tidyPart(part.replace(/^ ?and | and ?$/, '')))
          .filter((part) => part !== '');
    // "US & IN", "US, IN, UK": India's code. "US, IN" and "US-IN" are Indiana as often.
    const others = names.filter(isCountry);
    const india = others.length > 1 || (others.length === 1 && /&| and /.test(text));
    const isOne = (name: string) => isCountry(name) || (india && codeOf(name) !== undefined);
    if (names.length === 0 || !names.every(isOne)) return undefined;
    return names.flatMap((name) => {
      const code = codeOf(name);
      if (code && !isCountry(name)) return [{ text: name, place: { country: code } }];
      const place = read(name) ?? read(`${name}, ${name}`);
      return place ? [{ text: name, place }] : [];
    });
  };

  /** "UK - London", "US, MA, Lexington": the place that comes with its country, in order. */
  const inCountry = (words: string, country: string): PlacePart[] | undefined => {
    const named = countriesIn(words);
    if (named) {
      // "UK - IN": India's code. Beside the US it may be Indiana's.
      const code = named.some((one) => one.place?.country === 'US') ? undefined : codeOf(country);
      if (code && named.some((one) => one.place?.country === code)) return named;
      const also =
        countriesIn(country) ?? (code ? [{ text: country, place: { country: code } }] : undefined);
      return also && [...named, ...also];
    }
    const place = read(country);
    const alone = read(words);
    if (words.includes(',') && place && alone && alone.country !== place.country) {
      // "London, UK - US": two places. "Panaji, GA, India" is not in Georgia.
      return isKnown(words, alone)
        ? [
            { text: words, place: alone },
            { text: country, place },
          ]
        : undefined;
    }
    const [first, second, ...more] = words.split(',');
    const turned =
      first !== undefined && second !== undefined && more.length === 0 && isRegion(first)
        ? !isRegion(second)
        : false;
    const together = read(`${turned ? `${second}, ${first}` : words}, ${country}`);
    // "London - US": London's, or a town's in the US. "US - Manchester" is New Hampshire's.
    const elsewhereToo = alone && alone.country !== together?.country;
    // "California - UK": two places.
    if (elsewhereToo && place && isRegion(words) && !alone.city && !together?.city) {
      return [
        { text: words, place: alone },
        { text: country, place },
      ];
    }
    if (elsewhereToo && alone.city && !together?.city) return undefined;
    return together ? [{ text: words, place: together }] : undefined;
  };

  /**
   * #1196: a place field no strict reading knows, as it would read with its country last and
   * after a comma, and without a market or a note after it. Each try is read strictly. Two
   * parts when it names two places.
   */
  const respelled = (text: string): PlacePart[] | undefined => {
    if (text.length > MAX_PLACE) return undefined;
    const whole = text.trim().replace(MARKET_AFTER, '');
    const plain = read(whole);
    if (plain && !EXCLUDES.test(whole)) return [{ text: whole, place: plain }];
    const countries = countriesIn(whole);
    if (countries && countries.length > 1) return countries;
    if (isMixed(whole.split(',').map((item) => tidyPart(item.replace(/^ ?and /, '')))))
      return undefined;
    // "London, United Kingdom - Deliveroo", "St. Louis, MO - Globe": the place, then a note.
    // "San Francisco, CA - New York, NY": two places.
    const dash = whole.search(/ [-–—] /);
    const before = dash > 0 ? whole.slice(0, dash) : '';
    // "US, UK - London": countries, and a city in one of them.
    const several = before.includes(',') ? countriesIn(before) : undefined;
    if (several) return [...several, ...(countriesIn(whole.slice(dash + 3)) ?? [])];
    const place = before.includes(',') && !EXCLUDES.test(before) ? read(before) : undefined;
    if (place) {
      const after = whole.slice(dash + 3).trim();
      // "Austin, TX - 1234 Research Blvd, TX 78759": an address, unless a city follows its street.
      const street = NO_PLACE_OF_ITS_OWN.test(after);
      const next = street ? read(after.slice(after.indexOf(',') + 1)) : read(after);
      // "Engineering, US" and "Surgery, OR" are notes: "Texas, US" and "Kent, WA" are places.
      const name = after.split(',')[0] as string;
      const listed = towns.get(next?.region ?? '')?.names.has(placeKey(name)) === true;
      const unlisted = next?.region !== undefined && !WORK_CODES.has(next.region);
      const sure =
        next && (isKnown(after, next) || (!street && (isRegion(name) || listed || unlisted)));
      const again =
        next?.city !== undefined && next.city === place.city && next.region === place.region;
      return next && sure && !again && (after.includes(',') || next.country !== place.country)
        ? [
            { text: before, place },
            { text: after, place: next },
          ]
        : [{ text: whole, place }];
    }
    if (EXCLUDES.test(whole)) return undefined;
    // "San Mateo, CA United States", "Northeast - United States".
    const last = written.find(
      (name) => whole.endsWith(name) && BEFORE_COUNTRY.test(whole.slice(0, -name.length)),
    );
    const words = last && tidyPart(whole.slice(0, -last.length));
    const found = last && words ? inCountry(words, last) : undefined;
    if (found) return found;
    // "UK - London", "United States, San Mateo, CA".
    const first = written.find(
      (name) => whole.startsWith(name) && AFTER_COUNTRY.test(whole.slice(name.length)),
    );
    const others = first && tidyPart(whole.slice(first.length));
    const there = first && others ? inCountry(others, first) : undefined;
    if (there) return there;
    // "London, Greater London, England, United Kingdom": the area says no more than its city.
    const shorter = read(whole.replace(/, ?Greater London(?=,)/, ''));
    return shorter ? [{ text: whole, place: shorter }] : listIn(whole);
  };

  /** "UK, Manchester, US, Boston": a country before each city, or after it? Not sure. */
  const isMixed = (items: readonly string[]) => {
    const [start = '', next = ''] = items;
    return (
      isCountry(start) &&
      !isCountry(next) &&
      !isCountry(items.at(-1) as string) &&
      items.slice(2).some((item) => isCountry(item) && read(item)?.country !== read(start)?.country)
    );
  };

  /** The place a list has at this item, and how many of its items say it. */
  const groupAt = (items: readonly string[], at: number, states: boolean) => {
    const [first = '', second = '', third = ''] = items.slice(at, at + 3);
    // "US-SF"; not "India - US", which is two.
    const apart = first.includes('-') ? respelled(first) : undefined;
    const alone =
      read(first) ??
      (apart?.length === 1 ? apart[0]?.place : undefined) ??
      (!states && (elsewhere.has(placeKey(first)) || CODES_OF_COUNTRIES.has(first))
        ? undefined
        : regionByCode(first));
    const one = alone && { size: 1, place: alone };
    if (isCountry(first)) return one;
    const nextCity = read(second)?.city;
    // "Portland, New York" is not New York City.
    const isNext = (place: PackPlace) =>
      nextCity !== undefined &&
      place.city === nextCity &&
      alone?.city !== nextCity &&
      placeKey(first) !== placeKey(second);
    // Only a reading that is the first item's.
    const agrees = (place: PackPlace) =>
      (!alone?.city || place.city !== undefined) &&
      (!alone?.region ||
        !isRegion(first) ||
        alone.city !== undefined ||
        place.country === alone.country) &&
      !isNext(place);
    if (isCountry(second)) {
      // "Dehradun, UK, India": a state again, not two countries.
      if (!alone?.city && isCountry(third) && !isRegion(first)) return undefined;
      // "Georgia, US"; "NY, US", the state's code first.
      const plain = read(`${first}, ${second}`);
      const turned = isRegion(first) ? read(`${second}, ${first}, ${second}`) : undefined;
      const place = plain?.region ? plain : (turned ?? plain);
      // "Dehradun, UK": a city we know in another country.
      if (place && agrees(place)) return { size: 2, place };
      // "US-Chicago, US": the city, then its country.
      if (apart && alone && alone.country === read(second)?.country)
        return { size: 2, place: alone };
      // "Texas, UK": two places.
      return alone?.region && isRegion(first) && !alone.city ? one : undefined;
    }
    if (!isRegion(second)) return one;
    // "Redwood City, CA, United States"; not "Chicago, New York, United States".
    const full = isCountry(third) ? read(`${first}, ${second}, ${third}`) : undefined;
    const whole = alone?.city ? full?.city === alone.city : !(isRegion(first) && !full?.city);
    if (full && whole && agrees(full)) return { size: 3, place: full };
    // "Armonk, New York, United States": the state, not its city.
    if (full && !alone && !isRegion(first))
      return { size: 3, place: { country: full.country, region: full.region as string } };
    const pair = read(`${first}, ${second}`);
    // "New York, New Jersey", "CA, TX": two states. "New York, NY", "Washington, DC": a city.
    if (isRegion(first))
      return pair?.city &&
        agrees(pair) &&
        !(read(second)?.city && placeKey(first) !== placeKey(second))
        ? { size: 2, place: pair }
        : one;
    // "Chicago, New York" and "Chicago, Washington" are two cities; "London, KY" is in Kentucky.
    if (alone?.city && pair?.city !== alone.city && (!pair?.region || pair.city)) {
      return read(second) ? one : undefined;
    }
    // "Panaji, GA, India": Goa, and not in Georgia.
    if (isCountry(third) && !full) return undefined;
    // "Toronto, Seattle": a city is not the state of a town we do not know.
    if (pair && isNext(pair)) return one;
    return pair ? { size: 2, place: pair } : undefined;
  };

  /**
   * #1198: "San Francisco, New York City, Seattle", "NY, US, CA, US": several places with only
   * commas between them, the longest reading first. Every item must be a place we know, so
   * "London, ON" and "London, Paris" stay unread.
   */
  const listIn = (text: string): PlacePart[] | undefined => {
    const known = (item: string) =>
      qualifiers.has(placeKey(item)) || headOf(placeKey(item)) !== undefined;
    // "Jammu and Kashmir", "Brighton & Hove": one place.
    const items = text
      .split(',')
      .flatMap((item) => (known(item) ? [item] : item.split('&')))
      .flatMap((item) => (known(item) ? [item] : item.split(' and ')))
      .map((item) => tidyPart(item.replace(/^ ?and /, '')))
      .filter((item) => item !== '');
    if (items.length < 2 || items.length > MAX_PLACES_IN_TEXT) return undefined;
    // "CA, TX, Boston", "California, Georgia, Texas": beside a sure state, not "UK, DE, CA".
    const states =
      items.some(
        (item) =>
          !CODES_OF_COUNTRIES.has(item) &&
          !elsewhere.has(placeKey(item)) &&
          regionByCode(item)?.country === 'US',
      ) && items.every((item) => !isCountry(item) || read(item)?.country === 'US');
    const out: PlacePart[] = [];
    for (let at = 0; at < items.length; ) {
      const group = groupAt(items, at, states);
      if (!group) return undefined;
      out.push({ text: items.slice(at, at + group.size).join(', '), place: group.place });
      at += group.size;
    }
    return out;
  };

  const readParts = (
    text: string,
    prepare: (part: string) => { read: string; text: string } = (part) => ({
      read: part,
      text: part,
    }),
  ): PlacePart[] => {
    const out: PlacePart[] = [];
    // " or " in lower case only: "Portland, OR" is Oregon.
    const pieces = text.slice(0, MAX_PARTS_TEXT).split(PART_MARK);
    // The part the bound runs through is cut short ("Ber"): it is left out.
    if (text.length > MAX_PARTS_TEXT && !PART_MARK_AT_START.test(text.slice(MAX_PARTS_TEXT))) {
      pieces.pop();
    }
    for (const one of pieces.slice(0, MAX_PLACES_IN_TEXT)) {
      const { read: readable, text: kept } = prepare(one);
      const words = tidyPart(kept);
      if (words === '' || words.length > MAX_PLACE) continue;
      // "EC1A 1BB", "12 Example Street": a part of a place, not a place of its own.
      const said = tidyPart(readable);
      if (POSTCODE_ONLY.test(said) || NO_PLACE_OF_ITS_OWN.test(said)) {
        out.push({ text: words, address: true });
        continue;
      }
      const place = read(readable);
      const again = place ? undefined : respelled(said);
      if (again !== undefined && again.length > 1) {
        for (const one of again) out.push({ ...one, text: tidyPart(one.text) });
      } else {
        const only = place ?? again?.[0]?.place;
        out.push(only ? { text: words, place: only } : { text: words });
      }
    }
    return out;
  };
  const readEach = (text: string): { text: string; place: PackPlace }[] =>
    readParts(text).filter((one): one is { text: string; place: PackPlace } => !!one.place);
  const readAll = (text: string): PackPlace[] => readEach(text).map((one) => one.place);

  /** A US state, or an Indian state, by a code that names only it ("TX"; not "TN"). */
  const regionByCode = (code: string): PackPlace | undefined => {
    const readings = qualifiers.get(placeKey(code));
    if (readings?.length !== 1 || readings[0]?.kind !== 'region') return undefined;
    const { kind: _, ...place } = readings[0];
    return place;
  };

  const isPlace = (text: string): boolean => {
    if (text.length > MAX_PLACE) return false;
    return text.split('/').every((one) => {
      const key = placeKey(one);
      // Two letters ("OR", "IN", "PA") are a word, an operating room or a role as often.
      return key.length > 2 && !WORDS_TOO.has(key) && headOf(key) !== undefined;
    });
  };

  return { read, readAll, readEach, readParts, regionByCode, isPlace };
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

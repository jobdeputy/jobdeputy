import {
  COUNTRY_PACKS,
  cityRows,
  isCountryPlace,
  placeKey,
  regionNamed,
} from '@jobdeputy/catalog/classify';
import type { SearchCall } from './saved-search.js';

/**
 * #890: what a person types in Find jobs is often a whole wish: "remote software engineer in
 * Seattle". Every word of a search must be in a job's title or company, so the words that are a
 * filter of the search are read out of it here. Plain rules: no request, and no model is called.
 */

/** What was read out of the words, as the answer names it. */
export interface Understood {
  remote?: true;
  level?: 'junior';
  sponsor?: 'sponsors';
  place?: string;
}

/** Not the work itself ("Remote Sensing Engineer"), the company called Remote, nor "not remote". */
const REMOTE =
  /(?<!\b(?:at|not|no|non)[ -](?:fully )?)\b(?:(?:fully )?remote(?: only)?|work from home|wfh)\b(?![ -](?:sensing|sensors?|access|desktop|monitoring|support|pilots?|operat\w+|hands|control\w*|sites?|infrastructure|patient|proctor\w*)\b)/i;
const JUNIOR = /(?<!\b(?:not|no|non)[ -])\b(?:entry[ -]level|early[ -]career|junior|jr)\b\.?/i;
/** Not "no H1B visa sponsorship", nor the work of a "Visa Sponsorship Manager". */
const SPONSORS =
  /(?<!\b(?:no|not|non|without|don['’]?t|doesn['’]?t)[ -](?:(?:needs?|requires?) )?(?:h-?1b )?)(?:\b(?:with|offering|offers|needs?|requires?|requiring) )?\b(?:h-?1b(?: visa)?(?: sponsor(?:ship|s)?)?|visa sponsor(?:ship|s)?)\b(?! (?:(?:visa|sponsor\w*) ){0,2}(?:visa|sponsor\w*|managers?|specialists?|analysts?|coordinators?|paralegals?|attorneys?|lawyers?)\b)/i;
/** The most words of a place: "in Salt Lake City UT". */
const PLACE_WORDS = 4;
const IN = /^(?:in|near|around)$/i;

const SIGNS = new Set(' ,;|–-');

/** One space between words, no empty brackets, and no sign left at either end. */
function spaced(text: string): string {
  const words = text.split(/\s/).filter((word) => word !== '' && word !== '()');
  const line = words.join(' ').replace('( )', '');
  let from = 0;
  let to = line.length;
  while (from < to && SIGNS.has(line[from] as string)) from++;
  while (to > from && SIGNS.has(line[to - 1] as string)) to--;
  return line.slice(from, to);
}

interface Named {
  country: string;
  name: string;
  /** The region it is, or lies in; a country has none. */
  region?: string;
  /** It is that region itself: a state, not a city in one. */
  whole?: true;
}

interface NamedAs extends Named {
  /** Its state or country stands after it ("Austin TX"). */
  sure: boolean;
  /** As the search takes it. */
  asked: string[];
}

/** Every place the country packs name, by each way it is written. A city comes before a state. */
const PLACES = new Map<string, Named[]>();
for (const pack of COUNTRY_PACKS) {
  const { country } = pack;
  const add = (written: string, place: Named) => {
    const key = placeKey(written);
    const known = PLACES.get(key) ?? [];
    if (key !== '') PLACES.set(key, [...known, place]);
  };
  for (const [name = '', region = '', ...aliases] of cityRows(pack)) {
    for (const written of [name, ...aliases]) add(written, { country, name, region });
  }
  if (country === 'US') add('SF', { country, name: 'San Francisco', region: 'CA' });
  for (const { name, region = '' } of pack.areas) add(name, { country, name, region });
  for (const { id, name, aliases = [] } of pack.regions) {
    for (const written of [name, ...aliases])
      add(written, { country, name, region: id, whole: true });
  }
  for (const written of new Set([...pack.names, country])) {
    add(written, { country, name: pack.names[0] ?? country });
  }
}

/** A place as the search takes it; of several, any will do. */
function asked(said: string, { country, name, region, whole }: Named, sure: boolean): string[] {
  // Beside its state or country, that one: "Austin, TX"; "Texas, USA" is "TX".
  if (sure) return [whole ? (region ?? name) : country === 'US' ? `${name}, ${region}` : name];
  // "Bangalore" is "Bengaluru" in some jobs. But "Washington" is a state besides "Washington DC".
  const isState = PLACES.get(placeKey(name))?.some((place) => place.whole);
  return whole || isState ? [said] : [...new Set([said, name])];
}

/**
 * The place some words name. One that two countries have ("Cambridge") is the one in the person's
 * own countries.
 */
function placeNamed(said: string, home: readonly string[]): NamedAs | undefined {
  const pick = (places: Named[], sure: boolean) => {
    const near = places.filter(({ country }) => home.includes(country));
    const [first, ...others] = near.length > 0 ? near : places;
    if (!first || others.some(({ country }) => country !== first.country)) return undefined;
    return { ...first, sure, asked: asked(said, first, sure) };
  };
  const alone = PLACES.get(placeKey(said));
  if (alone) return pick(alone, false);
  const words = said.split(' ');
  const after = words.pop() ?? '';
  const before = PLACES.get(placeKey(words.join(' '))) ?? [];
  return pick(
    before.filter(
      ({ country, region }) =>
        region !== undefined &&
        (regionNamed(country, after) === region ||
          PLACES.get(placeKey(after))?.some((p) => !p.region && p.country === country)),
    ),
    true,
  );
}

/** The place the words end in, and the words before it. */
function endingPlace(text: string, home: readonly string[]) {
  const words = text.split(' ');
  // The longest first: "New York" before "York". A word at least stays.
  for (let n = Math.min(PLACE_WORDS, words.length - 1); n > 0; n--) {
    const said = words.slice(-n).join(' ');
    const before = words.slice(0, -n);
    // "Near Seattle" and "Greater Seattle" are the cities around it too.
    let around = /^greater$/i.test(before.at(-1) ?? '');
    if (around) before.pop();
    if (/^the$/i.test(before.at(-1) ?? '') && IN.test(before.at(-2) ?? '')) before.pop();
    const isIn = IN.test(before.at(-1) ?? '');
    around ||= isIn && !/^in$/i.test(before.at(-1) ?? '');
    // A state's code only as one is written: "in WA", not "in or".
    const state =
      isIn && /^[A-Z]{2}$/.test(said)
        ? home.find((country) => regionNamed(country, said) !== undefined)
        : undefined;
    const place = state
      ? { country: state, name: said, region: said, whole: true, sure: true, asked: [said] }
      : placeNamed(said, home);
    if (!place) continue;
    if (isIn) {
      before.pop();
      if (/^not$/i.test(before.at(-1) ?? '')) return undefined;
    }
    // Without "in" it may be the end of a name: "Bank of America", "Air India", "Project Phoenix".
    else if (/^of$/i.test(before.at(-1) ?? '')) return undefined;
    else if (!place.sure && !/^(?:uk|UK|usa|USA|US|sf|SF)$/.test(said)) {
      if (place.region === undefined || !isCountryPlace(said)) return undefined;
    }
    const rest = spaced(before.join(' '));
    if (rest === '') return undefined;
    const near = around && !place.whole ? place.asked.map((one) => `near ${one}`) : [];
    return { rest, place: { ...place, asked: [...place.asked, ...near] } };
  }
  return undefined;
}

/**
 * The search a typed line asks for; the line as it is when it holds nothing but such words. `home`:
 * the person's own countries.
 */
export function readWish(
  typed: string,
  home: readonly string[],
): {
  call: Pick<
    SearchCall,
    'query' | 'country' | 'place' | 'level' | 'remote' | 'sponsor' | 'ignoreSaved'
  >;
  understood?: Understood;
} {
  const understood: Understood = {};
  let rest = spaced(typed);
  const take = (words: RegExp): boolean => {
    const without = spaced(rest.replace(words, ' '));
    if (without === rest) return false;
    rest = without;
    return true;
  };
  if (take(SPONSORS)) understood.sponsor = 'sponsors';
  if (take(REMOTE)) understood.remote = true;
  if (take(JUNIOR)) understood.level = 'junior';
  const at = endingPlace(rest, home);
  if (at) {
    rest = at.rest;
    understood.place = at.place.name;
  }
  // "Remote jobs" names no work: its words are searched as typed.
  const names = rest.replace(/\b(?:jobs?|roles?|positions?|work|openings?)\b/gi, '');
  if (Object.keys(understood).length === 0 || !/[\p{L}\p{N}]/u.test(names)) {
    return { call: { query: typed } };
  }
  const { place: _, ...filters } = understood;
  return {
    call: {
      query: rest,
      ...filters,
      // The country typed, whole: not the saved places in it.
      ...(at ? { country: at.place.country, ignoreSaved: ['places' as const] } : {}),
      // A country alone is the search's own input, not a place in it.
      ...(at?.place.region !== undefined ? { place: at.place.asked } : {}),
    },
    understood,
  };
}

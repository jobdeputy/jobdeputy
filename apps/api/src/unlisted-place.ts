import { COUNTRY_PACKS, regionNamed } from '@jobdeputy/catalog/classify';
import { askedPlaces } from '@jobdeputy/catalog/filter';
import { namesWhoDoes } from './catalog-search.js';
import { placesRespelled } from './respell.js';
import { IS_FIELD, isFullJob, readWish } from './typed-wish.js';

/** The most words of a city no list has: "Wright-Patterson Air Force Base". */
const CITY_WORDS = 5;
const STATE_WORDS = 3;

/** A line's words that may be a place we don't know, in one country. */
export interface MaybePlace {
  place: string;
  country: string;
  /** The line with the country in their place, read for its work and filters. */
  line: string;
}

/** "Foster City CA" as "Foster City, CA". */
function withComma(place: string, country: string): string {
  if (place.includes(',')) return place;
  const words = place.split(' ');
  for (let n = Math.min(STATE_WORDS, words.length - 1); n > 0; n--) {
    const state = words.slice(-n).join(' ');
    if (regionNamed(country, state)) return `${words.slice(0, -n).join(' ')}, ${state}`;
  }
  return place;
}

/**
 * #1171: "engineer in Foster City, CA", a city on no list of ours. Whether it is a place is for the
 * jobs to say (`isTheirCity`), in each country the person looks in.
 */
export function maybePlaces(typed: string, home: readonly string[]): MaybePlace[] {
  const { call } = readWish(typed, home);
  if (call.place !== undefined || !call.query) return [];
  const words = call.query.split(' ');
  const at = words.findLastIndex((word) => /^in$/i.test(word));
  const said = words.slice(at + 1);
  if (at < 0 || said.length === 0 || said.length > CITY_WORDS + STATE_WORDS) return [];
  if (/^not$/i.test(words[at - 1] ?? '')) return [];
  const written = said.join(' ');
  // "San Fransisco" is a known city misspelled, though some jobs write it so too.
  if (placesRespelled(written) !== undefined) return [];
  // Two letters are a code, and other words when no state has it: "in QA".
  if (written.length < 3 || !/^[\p{L}\p{M} ,.'’-]+$/u.test(written)) return [];
  const from = typed.lastIndexOf(written);
  if (from < 0) return [];
  const countries = call.country ? [call.country].flat() : [...new Set(home)];
  return countries.flatMap((country) => {
    const name = COUNTRY_PACKS.find((pack) => pack.country === country)?.names[0];
    // States, not a city in one: "NY NJ".
    if (!name || said.every((word) => regionNamed(country, word))) return [];
    const line = typed.slice(0, from) + name + typed.slice(from + written.length);
    // As typed too: "Fort Washington" is no Fort in Washington.
    const places = new Set([withComma(written, country), written]);
    return [...places].map((place) => ({ place, country, line }));
  });
}

const key = (text: string): string =>
  text
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();

/**
 * Whether most jobs found at a place state it as their city, or a city of the area it names
 * ("Vegas"): "columbia" is not the District of Columbia.
 */
export function isTheirCity(
  { place, country }: Pick<MaybePlace, 'place' | 'country'>,
  jobs: readonly { locations: string[] }[],
): boolean {
  const cities = new Set(
    [place.split(',', 1)[0], ...askedPlaces(place, country).map(({ city }) => city)].map((city) =>
      key(city ?? ''),
    ),
  );
  cities.delete('');
  const there = jobs.filter(({ locations }) =>
    locations.some((said) => said.split(/[,;|/()]| - /).some((part) => cities.has(key(part)))),
  );
  return there.length * 2 > jobs.length;
}

/** "Engineer phoenix", which found nothing: each way it may be a job, then its place. */
export function withIn(typed: string): string[] {
  const words = typed.split(/\s+/).filter((word) => word !== '');
  const lines: string[] = [];
  for (let n = Math.min(CITY_WORDS, words.length - 1); n > 0; n--) {
    const job = words.slice(0, -n).join(' ');
    const place = words.slice(-n).join(' ');
    // The job ends in who does it: not "engineer at the Hartford". "Mobile" is work, not Alabama's.
    const isJob = isFullJob(job) || namesWhoDoes(words[words.length - n - 1] ?? '');
    if (isJob && !IS_FIELD.test(place) && !/^the /i.test(place)) lines.push(`${job} in ${place}`);
  }
  return lines;
}

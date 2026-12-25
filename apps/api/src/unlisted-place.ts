import { COUNTRY_PACKS } from '@jobdeputy/catalog/classify';
import { namesWhoDoes } from './catalog-search.js';
import { placesRespelled } from './respell.js';
import { isFullJob, readWish } from './typed-wish.js';

/** The most words of a city no list has: "Wright-Patterson Air Force Base". */
const CITY_WORDS = 5;

/** A line's words that may be a place we don't know, and the line with the country in their place. */
export interface MaybePlace {
  place: string;
  /** Read for its work and filters. */
  line: string;
}

/**
 * #1171: "engineer in Foster City, CA", a city on no list of ours. Whether it is a place is for the
 * jobs to say (`isTheirCity`).
 */
export function maybePlace(typed: string, home: readonly string[]): MaybePlace | undefined {
  const { call } = readWish(typed, home);
  if (call.place !== undefined || !call.query) return undefined;
  const words = call.query.split(' ');
  const at = words.findLastIndex((word) => /^in$/i.test(word));
  const said = words.slice(at + 1);
  if (at < 0 || said.length === 0 || said.length > CITY_WORDS + 2) return undefined;
  if (/^not$/i.test(words[at - 1] ?? '')) return undefined;
  const place = said.join(' ');
  // "San Fransisco" is a known city misspelled, though some jobs write it so too.
  if (placesRespelled(place) !== undefined) return undefined;
  // Two letters are a code, and other words when no state has it: "in QA".
  if (place.length < 3 || !/^[\p{L}\p{M} ,.'’-]+$/u.test(place)) return undefined;
  const country = COUNTRY_PACKS.find((pack) => pack.country === (call.country ?? home[0]))
    ?.names[0];
  const from = typed.lastIndexOf(place);
  if (!country || from < 0) return undefined;
  return { place, line: typed.slice(0, from) + country + typed.slice(from + place.length) };
}

const key = (text: string): string =>
  text
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();

/** Whether each of these jobs states the city: "columbia" is not the District of Columbia. */
export function isTheirCity(place: string, jobs: readonly { locations: string[] }[]): boolean {
  const city = key(place.split(',', 1)[0] ?? '');
  return (
    city !== '' &&
    jobs.length > 0 &&
    jobs.every(({ locations }) =>
      locations.some((said) => said.split(/[,;|/()]| - /).some((part) => key(part) === city)),
    )
  );
}

/** "Engineer phoenix", which found nothing: each way it may be a job, then its place. */
export function withIn(typed: string): string[] {
  const words = typed.split(/\s+/).filter((word) => word !== '');
  const lines: string[] = [];
  for (let n = Math.min(CITY_WORDS, words.length - 1); n > 0; n--) {
    const job = words.slice(0, -n).join(' ');
    if (isFullJob(job) || namesWhoDoes(job)) lines.push(`${job} in ${words.slice(-n).join(' ')}`);
  }
  return lines;
}

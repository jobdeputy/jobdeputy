/**
 * #378: the country packs and what the visit (#380) reads with them. The classifier core
 * takes `isCountryPlace` (`createClassifier({ isPlace: isCountryPlace })`); the rest fill a
 * job's `locations`, `countries`, `remoteCountries`, `workplace` and `salary`.
 *
 * Order of trust, as for the title (decision 0034, section 4): what the feed's own fields
 * say first, then its place text, then the description.
 */
import type { JobLocation, Workplace } from '../../job.js';
import type { CountryPack, PackCountry } from './country.js';
import { gbPack } from './gb.js';
import { inPack } from './in.js';
import { type PackPay, readPay } from './pay.js';
import { createPlaceReader, type PackPlace } from './places.js';
import { usPack } from './us.js';
import { createWorkplaceReader } from './workplace.js';

/** A new country adds its pack here (docs/flows/catalog.md, "Three ways to extend"). */
export const COUNTRY_PACKS: readonly CountryPack[] = [usPack, gbPack, inPack];

const places = createPlaceReader(COUNTRY_PACKS);
const workplaces = createWorkplaceReader(COUNTRY_PACKS, places);

/** The classifier core's `isPlace`: whether a part of a title is only a place's name. */
export const isCountryPlace = places.isPlace;
/** One place as a posting writes it, as far as it is sure. */
export const readPlace = (text: string): PackPlace | undefined => places.read(text);
export const readWorkplaceField = workplaces.readField;
export const readWorkplaceDescription = workplaces.readDescription;

export function countryPack(country: string | undefined): CountryPack | undefined {
  return COUNTRY_PACKS.find((pack) => pack.country === country?.toUpperCase());
}

/** A feed's place, as `JobLocation` holds it. */
export interface FeedPlace {
  text?: string | undefined;
  city?: string | undefined;
  region?: string | undefined;
  /** ISO 3166-1 alpha-2, as `finalizeJob` keeps it. */
  country?: string | undefined;
}

export interface JobPlaces {
  /** Each place, with what the packs could add where the feed left it out. */
  locations: JobLocation[];
  /** Where the job is (ISO codes, sorted). None known: it is not published. */
  countries: string[];
  /** Where a remote job is open (sorted). */
  remoteCountries: string[];
  workplace?: Workplace;
}

const MAX_LOCATIONS = 20;

/**
 * A job's places and workplace: the feed's fields first, then the place text, then the
 * description. A remote job is open where its place says ("Remote - US", "Remote (India)");
 * a remote job with no place is open nowhere we know.
 */
export function readJobPlaces(
  locations: readonly FeedPlace[],
  job: { workplace?: Workplace | undefined; description?: string | undefined } = {},
): JobPlaces {
  const out: JobLocation[] = [];
  const countries = new Set<string>();
  const remote = new Set<string>();
  const said = new Set<Workplace>();
  // Each place's text: a place met before, in this field or another, is kept once.
  const stored = new Set<string>();
  for (const location of locations.slice(0, MAX_LOCATIONS)) {
    const text =
      location.text ??
      [location.city, location.region, location.country].filter((part) => part).join(', ');
    const field = workplaces.readField(text);
    if (field.workplace) said.add(field.workplace);
    const fed = location.country?.toUpperCase();
    // "New York, NY; London, UK; Berlin, Germany": one place each, when the feed gave none.
    // A part no pack knows ("Berlin, Germany") is kept as its text alone, with no country
    // (as "Remote" is); a part that is only a postcode or a street address is not kept.
    if (fed === undefined && location.city === undefined && field.parts.length > 1) {
      for (const { text: one, place, address } of field.parts) {
        if (address || stored.has(one)) continue;
        stored.add(one);
        out.push(place ? { text: one, ...place } : { text: one });
        if (!place) continue;
        countries.add(place.country);
        if (field.workplace === 'remote' || (!field.workplace && job.workplace === 'remote')) {
          remote.add(place.country);
        }
      }
      continue;
    }
    const read = field.places[0];
    const country = fed ?? read?.country;
    const fits = read !== undefined && read.country === country;
    const city = location.city ?? (fits ? read.city : undefined);
    const region = location.region ?? (fits ? read.region : undefined);
    if (!stored.has(text)) {
      stored.add(text);
      out.push({
        text,
        ...(city !== undefined ? { city } : {}),
        ...(region !== undefined ? { region } : {}),
        ...(country !== undefined ? { country } : {}),
      });
    }
    const here = fed !== undefined ? [fed] : field.places.map((place) => place.country);
    for (const one of here) countries.add(one);
    const isRemote =
      field.workplace === 'remote' || (!field.workplace && job.workplace === 'remote');
    if (isRemote) for (const one of here) remote.add(one);
  }

  let workplace = job.workplace ?? (said.size === 1 ? [...said][0] : undefined);
  if (job.description !== undefined && (workplace === undefined || workplace === 'remote')) {
    const described = workplaces.readDescription(job.description);
    workplace ??= described.workplace;
    // "Remote within the UK": a remote job its places did not tie to a country.
    if (workplace === 'remote' && remote.size === 0 && countries.size === 0) {
      for (const place of described.openTo ?? []) {
        remote.add(place.country);
        countries.add(place.country);
      }
    }
  }
  // A remote job placed in London, with nothing more said, is open in the UK.
  if (workplace === 'remote' && remote.size === 0) for (const one of countries) remote.add(one);
  return {
    locations: out,
    countries: [...countries].sort(),
    remoteCountries: [...remote].sort(),
    ...(workplace !== undefined ? { workplace } : {}),
  };
}

/**
 * The job's pay from its description (the feed's own pay fields come first, in the adapter).
 * `countries` are the job's, for "$" and "Rs", which other countries use too.
 */
export function readJobPay(text: string, countries: readonly string[]): PackPay | undefined {
  return readPay(text, COUNTRY_PACKS, countries);
}

export type { PackCountry };

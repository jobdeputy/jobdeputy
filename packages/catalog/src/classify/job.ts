/**
 * #380 (docs/flows/catalog.md, "Classifying a job, in code"): one job read the way the visit
 * stores it. The core and the packs are used as they are; this file only puts their answers
 * together, in the order of trust decision 0034 gives: what the feed's own fields say first,
 * then its place text and the title, then the list's own description.
 *
 * - Title: field, family, occupation code, level and grade (`createClassifier` with
 *   `FIELD_PACKS`), and the job type and workplace where the feed gave none.
 * - Places: `readJobPlaces`, one location a place; `countries` and `remoteCountries`.
 * - Pay: the feed's, else `readJobPay` on the list's description (`basis: 'ctc'` kept).
 *
 * The IT facts of a description (`readItFacts`, `facets`) are the description step's (#381),
 * not read here. No pack object is stored or returned: only the values read with it.
 *
 * `CLASSIFIER_VERSION` (the core's) is the version of everything this file returns: raise it in
 * the PR that changes what a title, a place or a pay gets (the core, a field pack, a country
 * pack, or this file). `test/classify-job.test.ts` (its fingerprint) fails when the answers move and the
 * version does not.
 */
import type { CatalogJob } from '@jobdeputy/shared';
import { JOB_LIMITS } from '../job.js';
import { employerSponsor, SPONSOR_UNREAD, type SponsorLookup, sponsorFiles } from '../sponsors.js';
import { type JobReading, type ListedValues, listedValues } from '../visit.js';
import { CLASSIFIER_VERSION, type ClassifierOptions, createClassifier } from './classify.js';
import { isCountryPlace, type JobPlaces, readJobPay, readJobPlaces } from './packs/countries.js';
import { FIELD_PACKS } from './packs/index.js';

/** What is read of a job: its title, and the feed's own values. */
export interface ReadableJob extends ListedValues {
  title: string;
  /** The list's own text, when it carries one (Lever, Ashby, Gem). */
  description?: string | undefined;
}

export interface JobReaders {
  /**
   * `CLASSIFIER_VERSION`, for a caller that must not load the title table by importing this
   * entry's values (the visit worker's code is imported by scripts that never classify).
   */
  version: number;
  /** A listed job, in a visit. */
  read: (job: ReadableJob, employer: string) => JobReading;
  /**
   * A stored job again, in a `reclassify` visit: from the feed's own values (`asListed`), with no
   * text. A job whose stored values came partly from its list's text (`asListed.text`) keeps its
   * places, workplace and pay as stored; only its title is read again.
   */
  reread: (job: CatalogJob, employer: string) => JobReading;
}

/** One spelling of a value whatever order its keys were written in. */
const spelled = (value: unknown): string =>
  JSON.stringify(value, (_key, inner: unknown) =>
    inner !== null && typeof inner === 'object' && !Array.isArray(inner)
      ? Object.fromEntries(Object.entries(inner).sort(([a], [b]) => (a < b ? -1 : 1)))
      : inner,
  );

/** Stored locations at most: the same cap `finalizeJob` puts on a feed's places. */
export const MAX_LOCATIONS = JOB_LIMITS.maxLocations;

/**
 * The places stored: each once, and at most `MAX_LOCATIONS`. Past the cap, the places with a
 * country first, then the text no pack placed (#482), each by their text, not in the feed's
 * order, so a feed that lists the same places in another order keeps the same ones and the job
 * is not rewritten (#380), and a known place never gives way to unknown text.
 */
function capped<T extends { text: string; country?: string | undefined }>(
  locations: readonly T[],
): T[] {
  const once = [...new Map(locations.map((place) => [JSON.stringify(place), place])).values()];
  if (once.length <= MAX_LOCATIONS) return once;
  return once
    .map(
      (place) =>
        [
          `${place.country === undefined ? 1 : 0}\u0000${place.text}\u0000${JSON.stringify(place)}`,
          place,
        ] as const,
    )
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .slice(0, MAX_LOCATIONS)
    .map(([, place]) => place);
}

const samePlaces = (a: JobPlaces, b: JobPlaces) =>
  spelled([a.locations, a.countries, a.remoteCountries, a.workplace ?? null]) ===
  spelled([b.locations, b.countries, b.remoteCountries, b.workplace ?? null]);

/**
 * Made once a container: the title table is parsed here (about a second), and a pack with a
 * mistake throws here, not per job. `options` is for tests (their own table).
 */
export function createJobReaders(
  options: Pick<ClassifierOptions, 'table'> & {
    /**
     * #399: the sponsor sources as last loaded (the visit worker's `SponsorMaps`), asked at each
     * job; none, or `undefined`: no job gets a `sponsor`.
     */
    sponsors?: () => SponsorLookup | undefined;
  } = {},
): JobReaders {
  const { sponsors, ...classifier } = options;
  const classify = createClassifier({
    packs: FIELD_PACKS,
    isPlace: isCountryPlace,
    ...classifier,
  });
  // #399: the employer's record, for the countries the reading found.
  const withSponsor = (reading: JobReading, employer: string): JobReading => {
    // Readers made without sources (tests, scripts): the reading as it was before #399.
    if (sponsors === undefined) return reading;
    const lookup = sponsors();
    // The US states the job's places name, for a one-word employer name.
    const usStates = [
      ...new Set(
        reading.locations.flatMap((place) =>
          place.country === 'US' && /^[A-Z]{2}$/.test(place.region ?? '')
            ? [place.region as string]
            : [],
        ),
      ),
    ];
    const sponsor = employerSponsor(lookup, employer, reading.countries, usStates);
    if (sponsor === SPONSOR_UNREAD) return { ...reading, sponsorUnread: true };
    const files = sponsorFiles(lookup, reading.countries);
    return {
      ...reading,
      ...(sponsor !== undefined ? { sponsor } : {}),
      ...(Object.keys(files).length > 0 ? { sponsorFiles: files } : {}),
    };
  };

  const title = (job: ReadableJob, employer: string) =>
    classify({
      title: job.title,
      locations: job.locations,
      employer,
      employmentType: job.employmentType,
      workplace: job.workplace,
    });

  const readListed = (job: ReadableJob, employer: string): JobReading => {
    const named = title(job, employer);
    // The feed's workplace, else the title's ("Engineer (Remote)"): a remote job's places then
    // say where it is open.
    const plain = readJobPlaces(job.locations, { workplace: named.workplace });
    const places =
      job.description === undefined
        ? plain
        : readJobPlaces(job.locations, {
            workplace: named.workplace,
            description: job.description,
          });
    const textPay =
      job.salary === undefined && job.description !== undefined
        ? readJobPay(job.description, places.countries)
        : undefined;
    const salary = job.salary ?? textPay;
    const employmentType = named.employmentType;
    const workplace = places.workplace;
    const reading: JobReading = {
      field: named.field,
      ...(named.family !== undefined ? { family: named.family } : {}),
      occ: named.occ,
      ...(named.level !== undefined ? { level: named.level } : {}),
      ...(named.grade !== undefined ? { grade: named.grade } : {}),
      classifierVersion: named.classifierVersion,
      // The packs split a feed's place ("New York, NY; London, UK") into one entry each: at most
      // as many stored as a feed may give, so 20 feed places of 8 cities each are not 160. The
      // countries are still every place's (they decide where the job is published).
      locations: capped(places.locations),
      countries: places.countries,
      remoteCountries: places.remoteCountries,
      ...(workplace !== undefined ? { workplace } : {}),
      ...(employmentType !== undefined ? { employmentType } : {}),
      ...(salary !== undefined ? { salary } : {}),
    };
    // The feed's own values, kept only where the reading changed one, so a reclassify run can
    // read the job again as this visit did.
    const text = textPay !== undefined || !samePlaces(plain, places);
    const changed =
      text ||
      spelled(reading.locations) !== spelled(job.locations) ||
      workplace !== job.workplace ||
      employmentType !== job.employmentType;
    if (changed) {
      reading.asListed = {
        locations: job.locations,
        ...(job.workplace ? { workplace: job.workplace } : {}),
        ...(job.employmentType ? { employmentType: job.employmentType } : {}),
        ...(job.salary ? { salary: job.salary } : {}),
        ...(text ? { text: true as const } : {}),
      };
    }
    return reading;
  };

  const read = (job: ReadableJob, employer: string) =>
    withSponsor(readListed(job, employer), employer);

  const reread = (job: CatalogJob, employer: string): JobReading => {
    const { text, ...listed } = listedValues(job);
    const again = readListed({ title: job.title, ...listed }, employer);
    if (!text) return withSponsor(again, employer);
    // What the list's text added cannot be read again without the text: kept as stored.
    const { workplace: _w, salary: _s, asListed: _a, ...named } = again;
    return withSponsor(
      {
        ...named,
        locations: job.locations,
        countries: job.countries ?? [],
        remoteCountries: job.remoteCountries ?? [],
        ...(job.workplace ? { workplace: job.workplace } : {}),
        ...(job.salary ? { salary: job.salary } : {}),
        ...(job.asListed ? { asListed: job.asListed } : {}),
      },
      employer,
    );
  };

  return { version: CLASSIFIER_VERSION, read, reread };
}

import { S3Client } from '@aws-sdk/client-s3';
import { isCatalogOnly, linkTarget, pasteHeld } from '@jobdeputy/catalog';
import { askedPlaces, type FilterPlace } from '@jobdeputy/catalog/filter';
import {
  ApplicantRepository,
  type CallCount,
  CatalogSnapshotStore,
  countAgentCall,
  documentClient,
  PreferencesRepository,
  ProfileRepository,
  ssmCatalogSwitchesOrThrow,
  ssmCrawlLimits,
  tieredLimits,
} from '@jobdeputy/db';
import {
  callerFromEvent,
  createLogger,
  type HttpResponse,
  json,
  problem,
  type SearchCounts,
  setRequestKeys,
  type Tier,
  validationProblem,
} from '@jobdeputy/shared';
import type { APIGatewayProxyEventV2WithJWTAuthorizer, Context } from 'aws-lambda';
import { z } from 'zod';
import {
  type CatalogSearch,
  type CatalogSearchAnswer,
  CatalogUnavailableError,
  catalogSearcher,
  countryOf,
  type FoundJob,
  SEARCH_PAGE,
  SEARCH_PAGE_MAX,
  searchWords,
} from './catalog-search.js';
import { placesRespelled, respelled } from './respell.js';
import { type SavedFilters, type SavedWants, type SearchCall, searchWith } from './saved-search.js';
import { withProfileSkills } from './search-counts.js';
import { readWish, type Understood } from './typed-wish.js';
import { isTheirCity, maybePlaces, withIn } from './unlisted-place.js';
import {
  aloneWords,
  byKnownName,
  inSupportLines,
  widened,
  withoutSkills,
  withoutTier,
} from './widen.js';

const logger = createLogger('api-first-jobs');

/** How many jobs the empty Matches tab shows. */
export const FIRST_JOBS = 5;

/**
 * #548 (docs/flows/catalog.md, "The first jobs"): `GET /me/first-jobs`, what Matches shows before
 * the person has any: a few open jobs the shared catalog already holds that Matches' own filter
 * would keep for their target roles and settings. It only reads: nothing is saved, no employer's
 * site is asked and no model is called. #1025: with how many open jobs the saved search finds,
 * counted in the same pass.
 */
export interface FirstJobsDeps {
  preferences: Pick<PreferencesRepository, 'getSearch' | 'listRoles'>;
  profiles: Pick<ProfileRepository, 'get'>;
  /** The right-to-work answers: where the person needs sponsorship (#417). */
  applicants: Pick<ApplicantRepository, 'get'>;
  search: (search: CatalogSearch) => Promise<CatalogSearchAnswer>;
  /** #875: counts one typed search, unless the person is at a limit. */
  countSearch: (userId: string, tier: Tier) => Promise<CallCount>;
}

/**
 * #875: what a person's typed searches are counted under in `usage`, where an assistant's calls
 * have its grant's id: the limits are one assistant's, and no assistant's calls use them up.
 */
const WEB_SEARCHES = 'web-search';

/** #875: `GET /me/open-jobs`: the words typed, as `search_jobs`' `query`. */
const openJobsQuery = z.object({
  query: z.string().trim().min(1).max(200),
  offset: z.coerce.number().int().min(0).max(100_000).optional(),
});

function defaultDeps(): FirstJobsDeps {
  const {
    PREFERENCES_TABLE_NAME,
    USERS_TABLE_NAME,
    CATALOG_SWITCHES_PARAMETER,
    DOCUMENTS_BUCKET_NAME,
    USAGE_TABLE_NAME,
    CRAWL_LIMITS_PARAMETER,
  } = process.env;
  if (
    !PREFERENCES_TABLE_NAME ||
    !USERS_TABLE_NAME ||
    !CATALOG_SWITCHES_PARAMETER ||
    !DOCUMENTS_BUCKET_NAME ||
    !USAGE_TABLE_NAME ||
    !CRAWL_LIMITS_PARAMETER
  ) {
    throw new Error(
      'PREFERENCES_TABLE_NAME, USERS_TABLE_NAME, CATALOG_SWITCHES_PARAMETER, DOCUMENTS_BUCKET_NAME, USAGE_TABLE_NAME and CRAWL_LIMITS_PARAMETER must be set',
    );
  }
  const client = documentClient();
  const limits = ssmCrawlLimits(CRAWL_LIMITS_PARAMETER);
  return {
    preferences: new PreferencesRepository(client, PREFERENCES_TABLE_NAME),
    profiles: new ProfileRepository(client, USERS_TABLE_NAME),
    applicants: new ApplicantRepository(client, USERS_TABLE_NAME),
    search: catalogSearcher({
      switches: ssmCatalogSwitchesOrThrow(CATALOG_SWITCHES_PARAMETER),
      store: new CatalogSnapshotStore(new S3Client({}), DOCUMENTS_BUCKET_NAME),
      now: () => Date.now(),
    }),
    countSearch: async (userId, tier) => {
      const { agentCallsPerMinute, agentCallsPerDay } = await tieredLimits(limits, tier)();
      return countAgentCall(client, USAGE_TABLE_NAME, {
        userId,
        grantId: WEB_SEARCHES,
        at: new Date(),
        limits: { perMinute: agentCallsPerMinute, perDay: agentCallsPerDay },
      });
    },
  };
}

/** The first `count` jobs, a different company each while there is one, in the order given. */
export function spread(jobs: readonly FoundJob[], count: number): FoundJob[] {
  const companies = new Set<string>();
  const first: FoundJob[] = [];
  const again: FoundJob[] = [];
  for (const job of jobs) {
    const company = job.companyName.toLowerCase();
    (companies.has(company) ? again : first).push(job);
    companies.add(company);
  }
  return [...first, ...again].slice(0, count);
}

/** The search for a person's first jobs; undefined when what they saved can't say what to find. */
export function firstSearch(
  saved: SavedWants,
  country: string | undefined,
  needsSponsorshipIn: readonly string[],
): CatalogSearch | undefined {
  // With no role every IT job would "fit".
  if (saved.roles.length === 0) return undefined;
  const { search } = savedSearch({ limit: SEARCH_PAGE_MAX }, saved, country, needsSponsorshipIn);
  return search && { ...search, counts: true };
}

/**
 * "Remote … in Seattle": the place says where the person is, so a remote job open to the whole
 * country fits too, as it does for a saved place.
 */
function openFrom({ place, ...search }: CatalogSearch): CatalogSearch {
  const country = [search.country].flat()[0] ?? '';
  const locations = [place ?? []].flat().flatMap((one) => askedPlaces(one, country));
  const { roles = [], skills = [], search: settings } = search.wanted ?? {};
  return {
    ...search,
    wanted: {
      roles,
      skills,
      search: {
        workplace: [],
        employmentTypes: [],
        seniority: [],
        excludeKeywords: [],
        ...settings,
        locations,
      },
    },
  };
}

/** The places, each once: two roles often have the same. */
const distinct = (places: FilterPlace[]): FilterPlace[] => [
  ...new Map(
    places.map((p) => [JSON.stringify([p.city, p.region, p.country]).toLowerCase(), p]),
  ).values(),
];

/** Where a search looks when no place is typed. `typed`: words are, in place of the saved roles. */
function savedPlaces(
  { search, roles }: SavedWants,
  country: string | undefined,
  typed: boolean,
): FilterPlace[] {
  // The set-up asks for a country, not for places: with none saved, the whole country.
  const home: FilterPlace[] = country ? [{ country: countryOf(country) }] : [];
  // #875: typed words take the saved roles' place, but not their places: where the settings have
  // none, those say where the person looks, and a role without any is looked for in the country.
  const ofRoles = typed
    ? roles.flatMap((role) => (role.locations?.length ? role.locations : home))
    : [];
  if (search.locations.length > 0) return search.locations;
  return ofRoles.length > 0 ? distinct(ofRoles) : home;
}

/** A search with what the person saved, and the saved filters in it; none without a country. */
function savedSearch(
  call: SearchCall,
  saved: SavedWants,
  country: string | undefined,
  needsSponsorshipIn: readonly string[],
): { search?: CatalogSearch; savedFilters?: SavedFilters } {
  const locations = savedPlaces(saved, country, Boolean(call.query ?? call.titles));
  const { search, savedFilters } = searchWith(call, {
    // A role with an empty list of places is open to any, as Matches reads it: the person's own.
    roles: saved.roles.map((role) =>
      role.locations?.length === 0 ? { ...role, locations: undefined } : role,
    ),
    search: { ...saved.search, locations },
  });
  if (!search) return {};
  return {
    search: { ...search, needsSponsorshipIn, link: addable },
    ...(savedFilters ? { savedFilters } : {}),
  };
}

/**
 * Whether Add to Matches brings in this very job: its link names one posting on a job board the
 * crawl reads. Not an employer's own page (a search of it may read the whole board it embeds), a
 * site only the catalog reads, or a platform whose links are held (Workday's, #503).
 */
export function addable(jobUrl: string): boolean {
  if (!URL.canParse(jobUrl)) return false;
  const target = linkTarget(new URL(jobUrl));
  return (
    target !== undefined &&
    target !== 'never_read' &&
    target.posting &&
    !isCatalogOnly(target.ref) &&
    !pasteHeld(target, [])
  );
}

type Event = APIGatewayProxyEventV2WithJWTAuthorizer;

export async function route(event: Event, deps: FirstJobsDeps): Promise<HttpResponse> {
  const requestId = event.requestContext.requestId;
  const caller = callerFromEvent(event);
  if (!caller) return problem(401, 'Unauthorized', { requestId });
  const { userId, tier } = caller;
  try {
    switch (event.routeKey) {
      case 'GET /me/first-jobs': {
        let unread: unknown;
        const { saved, country, needsSponsorshipIn, skills } = await readPerson(userId, {
          ...deps,
          profiles: {
            get: (id) =>
              deps.profiles.get(id).catch((error: unknown) => {
                unread = error;
                return undefined;
              }),
          },
        });
        if (unread) {
          // With no saved place the profile's country says where to look: no answer without it.
          if (saved.search.locations.length === 0) throw unread;
          logger.warn('Profile not read: counts say nothing of its skills', { error: unread });
        }
        const search = firstSearch(saved, country, needsSponsorshipIn);
        if (!search) return json(200, { jobs: [] });
        const { jobs, counts } = await deps.search(search);
        const reply: { jobs: FoundJob[]; counts?: SearchCounts } = {
          jobs: spread(jobs, FIRST_JOBS),
          ...(counts ? { counts: unread ? counts : withProfileSkills(counts, skills) } : {}),
        };
        return json(200, reply);
      }
      case 'GET /me/open-jobs': {
        const asked = openJobsQuery.safeParse(event.queryStringParameters ?? {});
        if (!asked.success) return validationProblem(asked.error, requestId);
        // Only signs: no word to look for, where the search would answer with every job.
        if (searchWords(asked.data.query).length === 0) return json(200, NO_JOBS);
        const count = await deps.countSearch(userId, tier);
        if (!count.ok) return tooManySearches(count, requestId);
        const { saved, country, needsSponsorshipIn } = await readPerson(userId, deps);
        const home = savedPlaces(saved, country, true).map((place) => place.country);
        // #963: an empty line asks for any job, by what they saved.
        const readLine = (line: string): ReturnType<typeof readWish> =>
          line === '' ? { call: {} } : readWish(line, home);
        const answer = async (
          typed: string,
          /** A place no list has, in place of the line's country. */
          place?: string,
        ): Promise<
          CatalogSearchAnswer & { understood?: Understood; savedFilters?: SavedFilters }
        > => {
          const read = readLine(typed);
          const call = place ? { ...read.call, place } : read.call;
          const understood = place ? { ...read.understood, place } : read.understood;
          const { search, savedFilters } = savedSearch(
            { offset: asked.data.offset, ...call, skillsInText: true, limit: SEARCH_PAGE },
            saved,
            country,
            needsSponsorshipIn,
          );
          if (!search) return NO_JOBS;
          const isEither = call.workplace === 'remote_or_hybrid';
          const open = call.place && (call.remote || isEither) ? openFrom(search) : search;
          // #1014: a hybrid job is one in the place itself, so the place stays asked for.
          const found = await deps.search(isEither ? { ...open, place: search.place } : open);
          return {
            ...(understood ? { understood } : {}),
            ...(savedFilters ? { savedFilters } : {}),
            ...found,
          };
        };
        /** The answer to another line than the one typed, which it names; none when it finds nothing. */
        const instead = async (line: string) => {
          const again = await answer(line);
          if (again.total === 0) return undefined;
          const { call } = readLine(line);
          const query = call.query ?? call.titles?.join(' or ');
          return query ? { ...again, understood: { ...again.understood, query } } : again;
        };
        /** #1171: the answer with the words after "in" as the place, when its jobs say they are one. */
        const inTheirCity = async (typed: string, asTyped: FoundJob[]) => {
          for (const maybe of maybePlaces(typed, home)) {
            // "Jobs in media" is the work, though a town has the name: the city only when the line as
            // typed finds nothing (more), or jobs of that city.
            if (asTyped.length > 0 && !isTheirCity(maybe, asTyped)) continue;
            const { country, place, line } = maybe;
            // Any job there: a remote one is open to the whole country.
            const { jobs } = await deps.search({ country, place, limit: SEARCH_PAGE });
            if (!isTheirCity(maybe, jobs)) continue;
            const there = await answer(line, place);
            if (there.total > 0) return there;
          }
          return undefined;
        };
        // #963: "stem opt" alone, before "opt" finds what is optical.
        const alone = aloneWords(asked.data.query, home);
        const byAlone = alone === undefined ? undefined : await instead(alone);
        if (byAlone) return json(200, byAlone);
        const found = await answer(asked.data.query);
        const there = await inTheirCity(asked.data.query, found.jobs);
        if (there) return json(200, there);
        if (found.total > 0) return json(200, found);
        // #902: only a search that finds nothing is read as misspelled; then (#925) without the
        // words no job lists.
        // #1033: a place first, in the words no place was read in: "san fransisco usa".
        const { call: read } = readLine(asked.data.query);
        const isPlaceOff = placesRespelled(read.query ?? '') !== undefined;
        const placed = isPlaceOff ? placesRespelled(asked.data.query) : undefined;
        const both = placed && respelled(placed);
        const right = respelled(asked.data.query);
        // The words as typed too: "Exxon Mobil" is no misspelling.
        const lines = [
          placed,
          placed && widened(placed, home),
          both,
          both && widened(both, home),
          right,
          right && widened(right, home),
          widened(asked.data.query, home),
        ];
        // By another name (#1149), "L2 support" as the UK says it (#958), then without its tier (#1091); last, the job without
        // the skills no open one names.
        for (const other of [byKnownName, inSupportLines, withoutTier, withoutSkills])
          for (const line of [asked.data.query, ...lines])
            lines.push(line && other(line, home, asked.data.query));
        for (const line of new Set(lines)) {
          if (line === undefined) continue;
          const again = await instead(line);
          if (again) return json(200, again);
        }
        // #1171: "engineer phoenix".
        for (const line of withIn(asked.data.query)) {
          const again = readLine(line).call.place ? await answer(line) : NO_JOBS;
          if (again.total > 0) return json(200, again);
        }
        return json(200, found);
      }
      default:
        return problem(404, 'Not found', { requestId });
    }
  } catch (error) {
    if (!(error instanceof CatalogUnavailableError)) throw error;
    logger.warn('Catalog search unavailable', { error });
    return problem(503, 'Try again in a moment', { code: 'catalog-unavailable', requestId });
  }
}

/** #875: the answer where there is nothing to search for, or no country to search in. */
const NO_JOBS: CatalogSearchAnswer = { jobs: [], total: 0, countries: [] };

/** What a search reads of the person: what they saved, their country, their right to work. */
async function readPerson(userId: string, deps: FirstJobsDeps) {
  const [settings, roles, profile, applicant] = await Promise.all([
    deps.preferences.getSearch(userId),
    deps.preferences.listRoles(userId),
    deps.profiles.get(userId),
    deps.applicants.get(userId),
  ]);
  const saved: SavedWants = {
    search: {
      ...settings,
      locations: settings?.locations ?? [],
      workplace: settings?.workplace ?? [],
      employmentTypes: settings?.employmentTypes ?? [],
      seniority: settings?.seniority ?? [],
      excludeKeywords: settings?.excludeKeywords ?? [],
    },
    roles: roles.filter((role) => role.active),
  };
  return {
    saved,
    country: profile?.location?.country,
    skills: profile?.skills ?? [],
    needsSponsorshipIn: (applicant?.workAuthorization ?? [])
      .filter((w) => w.needsSponsorship)
      .map((w) => w.country),
  };
}

/** #875: 429 with when to try again: the next minute, or the next UTC day. */
function tooManySearches(count: Extract<CallCount, { ok: false }>, requestId: string) {
  const day = count.limit === 'calls_per_day';
  const seconds = day
    ? Math.max(1, Math.ceil((Date.parse(count.resetAt) - Date.now()) / 1000))
    : count.retryAfter;
  const res = problem(429, day ? 'Daily search limit reached' : 'Too many searches', {
    detail: day
      ? 'You have reached today’s limit of searches by words. Try again tomorrow.'
      : 'You have searched many times in a minute. Try again in a moment.',
    code: day ? 'daily-search-limit-reached' : 'too-many-searches',
    requestId,
  });
  return { ...res, headers: { ...res.headers, 'retry-after': String(seconds) } };
}

let deps: FirstJobsDeps | undefined;

export async function handler(event: Event, context: Context): Promise<HttpResponse> {
  logger.addContext(context);
  setRequestKeys({ apiRequestId: event.requestContext.requestId });
  try {
    deps ??= defaultDeps();
    return await route(event, deps);
  } catch (error) {
    logger.error('Unhandled error', { error: error as Error });
    return problem(500, 'Internal error', { requestId: event.requestContext.requestId });
  }
}

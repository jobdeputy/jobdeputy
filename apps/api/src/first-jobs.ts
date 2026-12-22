import { S3Client } from '@aws-sdk/client-s3';
import { isCatalogOnly, linkTarget, pasteHeld } from '@jobdeputy/catalog';
import {
  ApplicantRepository,
  CatalogSnapshotStore,
  documentClient,
  PreferencesRepository,
  ProfileRepository,
  ssmCatalogSwitchesOrThrow,
} from '@jobdeputy/db';
import {
  callerFromEvent,
  createLogger,
  type HttpResponse,
  json,
  problem,
  setRequestKeys,
} from '@jobdeputy/shared';
import type { APIGatewayProxyEventV2WithJWTAuthorizer, Context } from 'aws-lambda';
import {
  type CatalogSearch,
  type CatalogSearchAnswer,
  CatalogUnavailableError,
  catalogSearcher,
  countryOf,
  type FoundJob,
  SEARCH_PAGE_MAX,
} from './catalog-search.js';
import { type SavedWants, searchWith } from './saved-search.js';

const logger = createLogger('api-first-jobs');

/** How many jobs the empty Matches tab shows. */
export const FIRST_JOBS = 5;

/**
 * #548 (docs/flows/catalog.md, "The first jobs"): `GET /me/first-jobs`, what Matches shows before
 * the person has any: a few open jobs the shared catalog already holds that Matches' own filter
 * would keep for their target roles and settings. It only reads: nothing is saved, no employer's
 * site is asked and no model is called.
 */
export interface FirstJobsDeps {
  preferences: Pick<PreferencesRepository, 'getSearch' | 'listRoles'>;
  profiles: Pick<ProfileRepository, 'get'>;
  /** The right-to-work answers: where the person needs sponsorship (#417). */
  applicants: Pick<ApplicantRepository, 'get'>;
  search: (search: CatalogSearch) => Promise<CatalogSearchAnswer>;
}

function defaultDeps(): FirstJobsDeps {
  const {
    PREFERENCES_TABLE_NAME,
    USERS_TABLE_NAME,
    CATALOG_SWITCHES_PARAMETER,
    DOCUMENTS_BUCKET_NAME,
  } = process.env;
  if (
    !PREFERENCES_TABLE_NAME ||
    !USERS_TABLE_NAME ||
    !CATALOG_SWITCHES_PARAMETER ||
    !DOCUMENTS_BUCKET_NAME
  ) {
    throw new Error(
      'PREFERENCES_TABLE_NAME, USERS_TABLE_NAME, CATALOG_SWITCHES_PARAMETER and DOCUMENTS_BUCKET_NAME must be set',
    );
  }
  const client = documentClient();
  return {
    preferences: new PreferencesRepository(client, PREFERENCES_TABLE_NAME),
    profiles: new ProfileRepository(client, USERS_TABLE_NAME),
    applicants: new ApplicantRepository(client, USERS_TABLE_NAME),
    search: catalogSearcher({
      switches: ssmCatalogSwitchesOrThrow(CATALOG_SWITCHES_PARAMETER),
      store: new CatalogSnapshotStore(new S3Client({}), DOCUMENTS_BUCKET_NAME),
      now: () => Date.now(),
    }),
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
  // The set-up asks for a country, not for places: with none saved, the whole country.
  const locations =
    saved.search.locations.length > 0
      ? saved.search.locations
      : country
        ? [{ country: countryOf(country) }]
        : [];
  const { search } = searchWith(
    { limit: SEARCH_PAGE_MAX },
    {
      // A role with an empty list of places is open to any, as Matches reads it: the person's own.
      roles: saved.roles.map((role) =>
        role.locations?.length === 0 ? { ...role, locations: undefined } : role,
      ),
      search: { ...saved.search, locations },
    },
  );
  if (!search) return undefined;
  return { ...search, needsSponsorshipIn, link: addable };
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
  if (event.routeKey !== 'GET /me/first-jobs') return problem(404, 'Not found', { requestId });

  const { userId } = caller;
  const [settings, roles, profile, applicant] = await Promise.all([
    deps.preferences.getSearch(userId),
    deps.preferences.listRoles(userId),
    deps.profiles.get(userId),
    deps.applicants.get(userId),
  ]);
  const search = firstSearch(
    {
      search: {
        ...settings,
        locations: settings?.locations ?? [],
        workplace: settings?.workplace ?? [],
        employmentTypes: settings?.employmentTypes ?? [],
        seniority: settings?.seniority ?? [],
        excludeKeywords: settings?.excludeKeywords ?? [],
      },
      roles: roles.filter((role) => role.active),
    },
    profile?.location?.country,
    (applicant?.workAuthorization ?? []).filter((w) => w.needsSponsorship).map((w) => w.country),
  );
  if (!search) return json(200, { jobs: [] });
  try {
    const { jobs } = await deps.search(search);
    return json(200, { jobs: spread(jobs, FIRST_JOBS) });
  } catch (error) {
    if (!(error instanceof CatalogUnavailableError)) throw error;
    logger.warn('Catalog search unavailable', { error });
    return problem(503, 'Try again in a moment', { code: 'catalog-unavailable', requestId });
  }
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

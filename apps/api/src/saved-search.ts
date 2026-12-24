/**
 * #619: `search_jobs` with what the person saved. Their search settings and target roles fill in
 * what a call leaves out; what the call gives wins; the answer names the saved ones used. The
 * rules themselves are the relevance filter's (`@jobdeputy/catalog/filter`), as for Matches.
 */

import type { FilterPlace, FilterProfile, FilterRole } from '@jobdeputy/catalog/filter';
import {
  companyNames,
  type HttpResponse,
  type JobLevel,
  money,
  POSTED_WITHIN,
  type SearchInput,
} from '@jobdeputy/shared';
import { z } from 'zod';
import { type CatalogSearch, countryOf, SEARCH_LEVELS } from './catalog-search.js';
import { withoutLevelsOf } from './not-level.js';

/** The saved filters, as an answer names them (`savedFilters`) and `ignoreSaved` turns them off. */
export const SAVED_FILTERS = [
  'roles',
  'places',
  'workplace',
  'employmentTypes',
  'minPay',
  'levels',
  'excludeWords',
  'sponsorsOnly',
  'excludeCompanies',
  'postedWithin',
  'payStatedOnly',
] as const;
type SavedFilter = (typeof SAVED_FILTERS)[number];

const place = z.string().max(100);
const level = z.enum(SEARCH_LEVELS);

/** The inputs of `search_jobs` that a saved setting can fill in. */
export const SAVED_SEARCH_INPUT = {
  country: z
    .string()
    .regex(/^[A-Za-z]{2}$/)
    .optional()
    .describe(
      'Where the job is, or is open to remotely: a two-letter code (US, GB, IN). Left out: the countries of the person’s saved places; needed when they saved none.',
    ),
  query: z
    .string()
    .max(200)
    .optional()
    .describe(
      'Words every job must have in its title or company, such as "backend engineer". Fewer words find more. Used in place of the saved target roles.',
    ),
  titles: z
    .array(z.string().trim().min(1).max(120))
    .max(10)
    .optional()
    .describe(
      'Job titles, any of which may match ("Software Engineer", "Backend Developer"). Used in place of the saved target roles.',
    ),
  place: z
    .union([place, z.array(place).max(20)])
    .optional()
    .describe(
      'A city, or a US state’s two-letter code, such as "Seattle" or "WA"; or a list, any of which may match. Used in place of the saved places.',
    ),
  level: z
    .union([level, z.array(level).max(SEARCH_LEVELS.length)])
    .optional()
    .describe('Only jobs known to be at this level, or one of these; many jobs don’t say theirs.'),
  minPay: money
    .optional()
    .describe(
      'The lowest pay wanted. A job whose stated pay tops out below it is left out; one that states no pay is kept, marked `payNotStated`, and listed after those that state enough. Pay in another currency is not compared.',
    ),
  excludeWords: z
    .array(z.string().trim().min(1).max(60))
    .max(50)
    .optional()
    .describe('Words that leave a job out when its title has one.'),
  excludeCompanies: companyNames
    .optional()
    .describe(
      'Companies whose jobs are left out, by name; case, punctuation and endings such as "Inc" don’t matter. Used in place of the saved ones; an empty list leaves none out.',
    ),
  postedWithin: z
    .enum(POSTED_WITHIN)
    .optional()
    .describe(
      'Only jobs posted in the last day, three days, week or month (30 days). A job that states no date is kept, has no `postedAt`, and is listed after those that do.',
    ),
  payStatedOnly: z
    .boolean()
    .optional()
    .describe('true: only jobs that state their pay, which most don’t. false: all of them.'),
  ignoreSaved: z
    .array(z.enum(['all', ...SAVED_FILTERS]))
    .max(SAVED_FILTERS.length + 1)
    .optional()
    .describe(
      'Saved filters to search without, by their names in `savedFilters`; ["all"] searches without anything saved.',
    ),
};

/** A call's filters: what `SAVED_SEARCH_INPUT` takes, and the rest of the catalog's search. */
export type SearchCall = z.infer<z.ZodObject<typeof SAVED_SEARCH_INPUT>> &
  Pick<
    CatalogSearch,
    | 'skillsInText'
    | 'queries'
    | 'notLevel'
    | 'family'
    | 'remote'
    | 'workplace'
    | 'employmentType'
    | 'sponsor'
    | 'offset'
    | 'limit'
  > & {
    /** #1045: those of `notLevel` that were named, not only implied by one that was. */
    notLevelNamed?: readonly JobLevel[];
  };

/** What the person saved: their settings, and their active target roles. */
export interface SavedWants {
  search: Pick<
    SearchInput,
    | 'locations'
    | 'workplace'
    | 'employmentTypes'
    | 'minSalary'
    | 'seniority'
    | 'excludeKeywords'
    | 'sponsorsOnly'
    | 'excludeCompanies'
    | 'postedWithin'
    | 'payStatedOnly'
  >;
  roles: FilterRole[];
}

/** The saved filters a search used, for the assistant to tell the person. */
export interface SavedFilters {
  /** The countries searched, when the call named none. */
  countries?: string[];
  roles?: {
    title: string;
    altTitles?: string[];
    places?: string[];
    levels?: JobLevel[];
    excludeWords?: string[];
  }[];
  places?: string[];
  workplace?: string[];
  employmentTypes?: string[];
  minPay?: SearchInput['minSalary'];
  levels?: JobLevel[];
  excludeWords?: string[];
  sponsorsOnly?: true;
  excludeCompanies?: string[];
  postedWithin?: SearchInput['postedWithin'];
  payStatedOnly?: true;
}

/** The two reads of the profile API, as one; or the answer of the one that failed. */
export async function readSaved(
  read: (routeKey: 'GET /me/preferences/search' | 'GET /me/roles') => Promise<HttpResponse>,
): Promise<SavedWants | HttpResponse> {
  const [settings, roles] = await Promise.all([
    read('GET /me/preferences/search'),
    read('GET /me/roles'),
  ]);
  if (settings.statusCode !== 200) return settings;
  if (roles.statusCode !== 200) return roles;
  const search = JSON.parse(settings.body ?? '{}') as Partial<SavedWants['search']>;
  const saved = (JSON.parse(roles.body ?? '{}') as { roles?: (FilterRole & { active: boolean })[] })
    .roles;
  return {
    search: {
      ...search,
      locations: search.locations ?? [],
      workplace: search.workplace ?? [],
      employmentTypes: search.employmentTypes ?? [],
      seniority: search.seniority ?? [],
      excludeKeywords: search.excludeKeywords ?? [],
    },
    roles: (saved ?? []).filter((role) => role.active),
  };
}

const named = ({ city, region, country }: FilterPlace) =>
  [city, region, country].filter(Boolean).join(', ');

/** The object without its empty lists and absent values: only what says something. */
function filled<T extends object>(value: T): T {
  return Object.fromEntries(
    Object.entries(value).filter(([, v]) => v !== undefined && !(Array.isArray(v) && !v.length)),
  ) as T;
}

/**
 * The search to run, and the saved filters in it. No `search`: no country is known, from the call
 * or the saved places. Without `saved` (nothing may be read, or all of it is ignored) and with
 * none of #619's own inputs, it is the call as given.
 */
export function searchWith(
  call: SearchCall,
  saved: SavedWants | undefined,
): { search?: CatalogSearch; savedFilters?: SavedFilters } {
  const {
    titles,
    minPay,
    excludeWords,
    excludeCompanies,
    postedWithin,
    payStatedOnly,
    ignoreSaved = [],
    country,
    notLevelNamed = [],
    ...rest
  } = call;
  const off = new Set<string>(ignoreSaved);
  /** The saved settings when this filter comes from them: not given in the call, nor ignored. */
  const from = (filter: SavedFilter, given: unknown) =>
    given !== undefined || off.has('all') || off.has(filter) ? undefined : saved?.search;

  // What kind of job: the call's words, titles or family, else the saved roles.
  const kind = call.query?.trim() || titles || call.family;
  const savedRoles = from('roles', kind || undefined) ? (saved?.roles ?? []) : [];

  // Where: a role's own places come before the settings', as in the relevance filter. A call that
  // names a place and no country asks in the countries of the saved places.
  const home = from('places', undefined)?.locations ?? [];
  const every =
    from('places', undefined) && savedRoles.length > 0
      ? savedRoles.flatMap((role) => role.locations ?? home)
      : home;
  const countries = country ? [countryOf(country)] : [...new Set(every.map((p) => p.country))];
  if (countries.length === 0) return {};
  // Saved places all in other countries than the one asked for say nothing about it.
  const narrow = call.place === undefined && every.some((p) => countries.includes(p.country));
  const locations = narrow ? home : [];

  const levels = from('levels', call.level);
  const words = from('excludeWords', excludeWords);
  const pay = from('minPay', minPay)?.minSalary;
  const workplace = from('workplace', call.remote)?.workplace ?? [];
  const employmentTypes = from('employmentTypes', undefined)?.employmentTypes ?? [];
  const sponsorsOnly = from('sponsorsOnly', call.sponsor)?.sponsorsOnly === true;
  // #1036
  const companies = from('excludeCompanies', excludeCompanies)?.excludeCompanies ?? [];
  const within = from('postedWithin', postedWithin)?.postedWithin;
  const payStated = from('payStatedOnly', payStatedOnly)?.payStatedOnly === true;

  const roles: FilterRole[] = titles
    ? titles.map((title, i) => ({
        roleId: `asked-${i}`,
        title,
        altTitles: [],
        seniority: [],
        exclude: [],
        priority: 50,
      }))
    : savedRoles.map((role) => ({
        ...role,
        locations: narrow ? role.locations : undefined,
        seniority: levels ? role.seniority : [],
        exclude: words ? role.exclude : [],
      }));
  const minSalary = minPay ?? pay;
  const seniority = levels?.seniority ?? [];
  const wanted: FilterProfile = {
    roles,
    search: {
      locations,
      workplace,
      employmentTypes,
      ...(minSalary && minSalary.amount > 0 ? { minSalary } : {}),
      seniority,
      excludeKeywords: excludeWords ?? words?.excludeKeywords ?? [],
      ...filled({
        excludeCompanies: excludeCompanies ?? companies,
        postedWithin: postedWithin ?? within,
        payStatedOnly: payStatedOnly || payStated || undefined,
      }),
    },
    skills: [],
  };
  const asks = roles.length > 0 || Object.keys(filled(wanted.search ?? {})).length > 0;

  // The settings' own places and levels count only where a role has none of its own.
  const shared = (own: (role: FilterRole) => boolean) =>
    savedRoles.length === 0 || !savedRoles.every(own);
  const savedFilters = filled<SavedFilters>({
    countries: country ? [] : countries,
    roles: titles
      ? []
      : roles.map((role) =>
          filled({
            title: role.title,
            altTitles: role.altTitles,
            places: (role.locations ?? []).map(named),
            levels: role.seniority,
            excludeWords: role.exclude,
          }),
        ),
    places: shared((role) => role.locations !== undefined) ? locations.map(named) : [],
    workplace,
    employmentTypes,
    ...(pay && pay.amount > 0 ? { minPay: pay } : {}),
    levels: shared((role) => role.seniority.length > 0) ? seniority : [],
    excludeWords: words?.excludeKeywords ?? [],
    ...(sponsorsOnly ? { sponsorsOnly } : {}),
    excludeCompanies: companies,
    ...(within ? { postedWithin: within } : {}),
    ...(payStated ? { payStatedOnly: true } : {}),
  });

  return {
    search: {
      ...rest,
      // #1045: "remote jobs not senior", for someone who saved "Engineering Manager".
      ...(call.notLevel
        ? {
            notLevel: withoutLevelsOf(
              call.notLevel,
              notLevelNamed,
              savedRoles.flatMap((role) => [role.title, ...role.altTitles]).join(' '),
            ),
          }
        : {}),
      country: countries.length === 1 ? (countries[0] as string) : countries,
      ...(sponsorsOnly ? { sponsor: 'sponsors' as const } : {}),
      ...(asks ? { wanted } : {}),
      // With no role to match, the filter reads no level from a title: the catalog's own is used.
      ...(roles.length === 0 && seniority.length > 0 ? { levelIfKnown: seniority } : {}),
    },
    ...(Object.keys(savedFilters).length > 0 ? { savedFilters } : {}),
  };
}

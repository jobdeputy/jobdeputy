import {
  type BoardRef,
  EmployersOut,
  employerNames,
  type PoolJob,
  pickPay,
  rankPool,
} from '@jobdeputy/catalog';
import { filterJob } from '@jobdeputy/catalog/filter';
import {
  type CatalogBoardRepository,
  type CatalogJobRepository,
  type CompanyApplicationsRepository,
  type CompanyLimitRepository,
  coolingDown,
  type DailyPicksRepository,
  type JobRepository,
  type PickToSave,
} from '@jobdeputy/db';
import {
  adaptersOn,
  BROUGHT_COMPANY_PREFIX,
  type CatalogSwitches,
  type CrawlLimitsConfig,
  DAILY_PICKS_MAX,
  type DailyPicksSwitch,
  isAwayFromPicks,
  isRecentPicksDay,
  mayGetPicks,
  picksDay,
} from '@jobdeputy/shared';
import type { PicksEmailOutcome } from './daily-picks-email.js';
import type { PoolReader } from './daily-picks-pool.js';
import { postingsFromCatalog } from './jobs/catalog-answer.js';
import type { FitInputs } from './relevance/fit.js';

export interface DailyPicksDeps {
  /** Throws while it cannot be read. */
  setting: () => Promise<DailyPicksSwitch>;
  /** Throws while they cannot be read. */
  switches: () => Promise<CatalogSwitches>;
  limits: () => Promise<CrawlLimitsConfig>;
  premium: () => Promise<ReadonlySet<string>>;
  /** T12: nothing is written for an account being deleted. */
  isBeingDeleted: (userId: string) => Promise<boolean>;
  /**
   * #700: the UTC day of the person's last visit (`usage` `SEEN`); undefined when none is
   * recorded. Throws while it cannot be read.
   */
  seenOn: (userId: string) => Promise<string | undefined>;
  inputs: (userId: string) => Promise<FitInputs>;
  pool: PoolReader;
  /** #699: which family's files a role's titles need (the catalog's classifier, made once a container). */
  familyOf: FamilyOf;
  picks: Pick<DailyPicksRepository, 'isDone' | 'pickedBefore' | 'save'>;
  jobs: Pick<JobRepository, 'sightings' | 'getSummaries'>;
  companies: Pick<CompanyLimitRepository, 'get' | 'listShown'>;
  applications: Pick<CompanyApplicationsRepository, 'list'>;
  catalogJobs: Pick<CatalogJobRepository, 'getJob'>;
  catalogBoards: Pick<CatalogBoardRepository, 'getBoard'>;
  auditTable: string;
  newId: () => string;
  now: () => Date;
  /**
   * #546: emails the day's saved picks to a person who chose it (`emailPicks`, behind its own
   * switch). Never throws. Absent: no email.
   */
  email?: (userId: string, picks: readonly PickToSave[], day: string) => Promise<PicksEmailOutcome>;
}

/** How a run for one person ended. Only `saved` and `day_done` mean the day has its picks. */
export type PicksOutcome =
  | 'saved'
  | 'day_done'
  /** Switched off, the catalog off or the cost mode paused: nothing read of the person. */
  | 'off'
  | 'not_eligible'
  /** The account is being deleted; its final sweep takes what a run already under way wrote. */
  | 'being_deleted'
  /**
   * #700: no visit (the web app or an MCP call) in more than 30 days: nothing saved, no email.
   * Picks start again the day after their next visit is recorded.
   */
  | 'inactive'
  | 'no_role'
  /** #549: the person said they are not looking; picks start again once they say otherwise. */
  | 'not_looking'
  /** The person's places name no country the catalog shows. */
  | 'no_country'
  /** Nothing is published yet for their countries. */
  | 'not_published';

export interface PicksReport {
  outcome: PicksOutcome;
  day: string;
  picked?: number;
  /** Of the published jobs, how many passed the person's filter. */
  fitting?: number;
  stoppedEarly?: true;
  /** #546: how the day's email went, when picks were saved. */
  email?: PicksEmailOutcome;
}

/** Jobs asked about at a time, and at most in one run (the person holds that many already). */
const CHECKED_AT_ONCE = 50;
export const CHECKED_AT_MOST = 2000;
/** Something the run read changed before it saved: read again, at most this often. */
export const PICK_ATTEMPTS = 3;

/** A board whose jobs may be given out. */
const GIVES_OUT = new Set(['new', 'ok', 'failing', 'blocked']);

const countryOf = (place: { country: string }) => {
  const country = place.country.toUpperCase();
  return country === 'UK' ? 'GB' : country;
};

type Role = FitInputs['profile']['roles'][number];

/** The countries one role looks in: its own places, else the settings'. */
const roleCountries = (role: Role, profile: FitInputs['profile']): string[] =>
  (role.locations ?? profile.search?.locations ?? []).map(countryOf);

/**
 * As the first jobs (`apps/api/src/first-jobs.ts`): the set-up asks for a country, not for places,
 * so with no place saved in the settings the person's own country, whole. A role with an empty
 * list of places is open to any, as Matches reads it: the settings' places, then that country.
 */
export function withHomeCountry(inputs: FitInputs): FitInputs {
  const { profile, homeCountry } = inputs;
  const roles = profile.roles.map((role) =>
    role.locations?.length === 0 ? { ...role, locations: undefined } : role,
  );
  if ((profile.search?.locations.length ?? 0) > 0 || !homeCountry) {
    return { ...inputs, profile: { ...profile, roles } };
  }
  const home = [{ country: countryOf({ country: homeCountry }) }];
  const search = profile.search
    ? { ...profile.search, locations: home }
    : { locations: home, workplace: [], employmentTypes: [], seniority: [], excludeKeywords: [] };
  return { ...inputs, profile: { ...profile, roles, search } };
}

/** The countries the person looks in: each active role's own places, else the settings'. */
export function countriesWanted(profile: FitInputs['profile']): string[] {
  return [...new Set(profile.roles.flatMap((role) => roleCountries(role, profile)))].sort();
}

/** #699: a role title's field and job family, as the catalog placed its jobs (its classifier). */
export type FamilyOf = (title: string) => { field: string; family?: string | undefined };

/** #699: the snapshot files one run reads: a country's field, and which of its families (all when absent). */
export interface PoolPart {
  country: string;
  field: string;
  families?: ReadonlySet<string>;
}

/**
 * #699: the files a person's roles need, in the launched countries and fields: for each role, its
 * countries, and the field and family each of its titles is classified in. A title whose family
 * cannot be known (no family, or a field not launched) reads every launched field's files in the
 * role's countries, never nothing: the filter still judges every job read.
 */
export function poolParts(
  profile: FitInputs['profile'],
  launched: { countries: readonly string[]; fields: readonly string[] },
  familyOf: FamilyOf,
): PoolPart[] {
  // Per country and field: the families, or `undefined` for all of them.
  const wanted = new Map<string, Map<string, Set<string> | undefined>>();
  for (const role of profile.roles) {
    const countries = roleCountries(role, profile).filter((c) => launched.countries.includes(c));
    if (countries.length === 0) continue;
    const places: { field: string; family?: string }[] = [];
    for (const title of [role.title, ...role.altTitles]) {
      const { field, family } = familyOf(title);
      if (family !== undefined && launched.fields.includes(field)) places.push({ field, family });
      else for (const any of launched.fields) places.push({ field: any });
    }
    for (const country of countries) {
      const fields = wanted.get(country) ?? new Map<string, Set<string> | undefined>();
      wanted.set(country, fields);
      for (const { field, family } of places) {
        if (family === undefined) fields.set(field, undefined);
        else if (!fields.has(field)) fields.set(field, new Set([family]));
        else fields.get(field)?.add(family);
      }
    }
  }
  const parts: PoolPart[] = [];
  for (const country of [...wanted.keys()].sort()) {
    const fields = wanted.get(country) as Map<string, Set<string> | undefined>;
    for (const field of launched.fields) {
      if (!fields.has(field)) continue;
      const families = fields.get(field);
      parts.push(families === undefined ? { country, field } : { country, field, families });
    }
  }
  return parts;
}

/**
 * #551 (0035, docs/flows/daily-picks.md): one person's picks for the day. Safe to run again, and
 * at the same moment as another run: the day is saved once, whole. Throws when something could
 * not be read (a catalog file, a table, a setting): nothing is saved, and the message is tried
 * again.
 */
export async function pickForPerson(userId: string, deps: DailyPicksDeps): Promise<PicksReport> {
  const now = deps.now();
  const day = picksDay(now);
  const ended = (outcome: PicksOutcome): PicksReport => ({ outcome, day });

  const setting = await deps.setting();
  if (!setting.enabled) return ended('off');
  const [switches, limits] = await Promise.all([deps.switches(), deps.limits()]);
  const adapters: ReadonlySet<string> = new Set(adaptersOn(switches));
  if (adapters.size === 0 || limits.costMode === 'paused') return ended('off');
  const premium = setting.audience === 'everyone' || (await deps.premium()).has(userId);
  if (!mayGetPicks(setting.audience, premium ? 'premium' : 'free')) return ended('not_eligible');
  if (await deps.isBeingDeleted(userId)) return ended('being_deleted');
  if (isAwayFromPicks(await deps.seenOn(userId), now)) return ended('inactive');
  if (await deps.picks.isDone(userId, day)) return ended('day_done');

  const inputs = withHomeCountry(await deps.inputs(userId));
  if (inputs.profile.roles.length === 0) return ended('no_role');
  if (inputs.searchStatus === 'not_looking') return ended('not_looking');
  const { fields, countries: launched } = switches.launched;
  const countries = countriesWanted(inputs.profile).filter((c) => launched.includes(c));
  if (countries.length === 0 || fields.length === 0) return ended('no_country');
  const pools: PoolJob[][] = [];
  // #699: only the files the person's roles need.
  for (const { country, field, families } of poolParts(
    inputs.profile,
    { countries: launched, fields },
    deps.familyOf,
  )) {
    const jobs = await deps.pool(country, field, families);
    if (jobs) pools.push(jobs);
  }
  if (pools.length === 0) return ended('not_published');
  const pool = pools.flat();
  // Only this day's save adds to them, and it is made once: read once, whatever is tried again.
  const earlier = await deps.picks.pickedBefore(userId);
  const picked = new Set(earlier.flatMap(({ jobs }) => jobs.map(({ jobId }) => jobId)));
  const recent = new EmployersOut();
  for (const { day: past, jobs } of earlier) {
    if (isRecentPicksDay(past, day)) for (const job of jobs) recent.add(job.employers ?? []);
  }
  const ranked = rankPool(pool, inputs.profile, { now, adapters, recent });

  for (let attempt = 1; ; attempt += 1) {
    const { picks, stoppedEarly } = await choose(
      userId,
      ranked,
      pool,
      picked,
      inputs,
      limits,
      now,
      deps,
    );
    const saved = await deps.picks.save(userId, day, picks, {
      stoppedEarly,
      audit: {
        table: deps.auditTable,
        entry: {
          auditId: deps.newId(),
          name: 'picks.saved',
          entity: { type: 'picks', id: day },
          actor: 'system',
          summary: `Daily picks saved to Matches: ${picks.length}`,
          detail: { count: picks.length },
        },
      },
    });
    if (saved === 'day_done') return ended('day_done');
    if (saved === 'saved') {
      // Only the run that saved the day emails it: at most one email a person a day.
      const email =
        picks.length > 0 && deps.email ? await deps.email(userId, picks, day) : undefined;
      return {
        outcome: 'saved',
        day,
        picked: picks.length,
        fitting: ranked.length,
        ...(stoppedEarly ? { stoppedEarly: true as const } : {}),
        ...(email ? { email } : {}),
      };
    }
    if (attempt >= PICK_ATTEMPTS) throw new Error('The person’s jobs kept changing');
  }
}

/** A job's own ID, and that of the one it reposts: having either is having the job (0018). */
const idsOf = (job: PoolJob): string[] => (job.repostOf ? [job.jobId, job.repostOf] : [job.jobId]);

/** The first jobs, in order, that the person may get, each of another employer. */
async function choose(
  userId: string,
  ranked: readonly PoolJob[],
  pool: readonly PoolJob[],
  picked: ReadonlySet<string>,
  inputs: FitInputs,
  limits: CrawlLimitsConfig,
  now: Date,
  deps: DailyPicksDeps,
): Promise<{ picks: PickToSave[]; stoppedEarly: boolean }> {
  const before = new Set(picked);
  const [applications, shown] = await Promise.all([
    deps.applications.list(userId),
    deps.companies.listShown(userId),
  ]);
  // A job the person brought (#385) has an ID of its own: the posting it was matched to is one
  // they already have.
  const brought = [
    ...shown.map(({ companyKey, shown: jobs }) => [companyKey, Object.keys(jobs)] as const),
    ...[...applications].map(([key, { applied }]) => [key, Object.keys(applied)] as const),
  ].flatMap(([key, ids]) => (key.startsWith(BROUGHT_COMPANY_PREFIX) ? ids : []));
  if (brought.length > 0) {
    for (const job of await deps.jobs.getSummaries(userId, [...new Set(brought)])) {
      if (job.catalogRef) before.add(job.catalogRef.jobId);
    }
  }
  const rule = { limit: limits.applyCompanyLimit, days: limits.applyCooldownDays };
  /** Per-person company keys that get no pick. */
  const closed = new Set<string>();
  for (const [key, items] of applications) {
    // No job of its own is asked about: every application counts.
    if (coolingDown([items], '', now, rule)) closed.add(key);
  }
  const out = new EmployersOut();
  for (const key of closed) {
    // A brought job's key is its employer's name (`name:acme-robotics`).
    out.add(
      key.startsWith(BROUGHT_COMPANY_PREFIX)
        ? employerNames(key, key.slice(BROUGHT_COMPANY_PREFIX.length))
        : [`board:${key}`],
    );
  }
  // The same employer's other boards too.
  if (closed.size > 0) {
    for (const job of pool) if (closed.has(job.boardKey)) out.add(job.employers);
  }
  // A company with all its places in Matches taken: a pick would be hidden, or hide another job.
  for (const { companyKey, shown: jobs } of shown) {
    if (Object.keys(jobs).length < inputs.companyLimit) continue;
    closed.add(companyKey);
    out.add([`board:${companyKey}`]);
  }

  const picks: PickToSave[] = [];
  let at = 0;
  let checked = 0;
  while (picks.length < DAILY_PICKS_MAX && at < ranked.length) {
    if (checked >= CHECKED_AT_MOST) return { picks, stoppedEarly: true };
    const some: PoolJob[] = [];
    while (some.length < CHECKED_AT_ONCE && at < ranked.length) {
      const job = ranked[at++] as PoolJob;
      if (!idsOf(job).some((id) => before.has(id)) && !out.has(job.employers)) some.push(job);
    }
    checked += some.length;
    // Saved, hidden or applied to: whatever its stage, the person has the job already.
    const has = await deps.jobs.sightings(userId, [...new Set(some.flatMap(idsOf))]);
    for (const job of some) {
      if (picks.length >= DAILY_PICKS_MAX) break;
      if (idsOf(job).some((id) => has.has(id)) || out.has(job.employers)) continue;
      const pick = await checkedPick(userId, job, inputs, before, closed, deps);
      if (!pick) continue;
      picks.push(pick);
      out.add(job.employers);
      // On Workday's shared host two employers can have one per-person key: one pick for it.
      closed.add(pick.posting.companyKey);
    }
  }
  return { picks, stoppedEarly: false };
}

/**
 * A job about to be picked, read again from the catalog's tables (the files may be minutes old,
 * and lack what a person's job stores): still open, its board still giving out, and still
 * passing the filter as the job Matches will hold.
 */
async function checkedPick(
  userId: string,
  job: PoolJob,
  inputs: FitInputs,
  before: ReadonlySet<string>,
  closed: ReadonlySet<string>,
  deps: DailyPicksDeps,
): Promise<PickToSave | undefined> {
  const [stored, board] = await Promise.all([
    deps.catalogJobs.getJob(job.boardKey, job.jobId),
    deps.catalogBoards.getBoard(job.boardKey),
  ]);
  if (!stored || !board || !GIVES_OUT.has(board.status)) return undefined;
  const [posting] = postingsFromCatalog([stored], board.ref as unknown as BoardRef);
  if (!posting || closed.has(posting.companyKey)) return undefined;
  const filter = filterJob(posting, inputs.profile);
  if (filter.state !== 'candidate') return undefined;
  if (posting.jobId !== job.jobId) {
    // Workday's shared host: the person's own ID for the job is another than the catalog's.
    if (before.has(posting.jobId)) return undefined;
    if ((await deps.jobs.sightings(userId, [posting.jobId])).size > 0) return undefined;
  }
  const company = await deps.companies.get(userId, posting.companyKey);
  if (Object.keys(company.shown).length >= inputs.companyLimit) return undefined;
  // The best of the roles it matched, as the ranking counts it.
  const role = inputs.profile.roles
    .filter(({ roleId }) => filter.roleIds.includes(roleId))
    .sort((a, b) => b.priority - a.priority)[0];
  return {
    posting,
    filter,
    role: role?.title,
    pay: pickPay(posting, inputs.profile),
    employers: job.employers,
    readAt: board.lastCompleteAt,
    company,
  };
}

import { z } from 'zod';

/**
 * Input schemas for the profile, search settings, and target roles (T05b).
 * Item shapes are documented in docs/data-model.md (`users`, `preferences`).
 * Every string and list is bounded, and unknown fields are rejected.
 */

const text = (max: number) => z.string().trim().min(1).max(max);
const list = <T extends z.ZodType>(item: T, max: number) => z.array(item).max(max).default([]);

/** ISO 3166-1 alpha-2, for example "US", "IN", "GB". */
export const countryCode = z.string().regex(/^[A-Z]{2}$/, 'Use a two-letter country code');

const httpsUrl = z.url({ protocol: /^https$/, hostname: z.regexes.domain }).max(500);

function isTimeZone(value: string): boolean {
  try {
    new Intl.DateTimeFormat('en', { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

export const place = z.strictObject({
  city: text(100).optional(),
  region: text(100).optional(),
  country: countryCode,
});

export const money = z.strictObject({
  amount: z.number().nonnegative().max(1e12),
  /** ISO 4217, for example "USD", "INR", "GBP". Never converted in storage. */
  currency: z.string().regex(/^[A-Z]{3}$/, 'Use a three-letter currency code'),
  period: z.enum(['year', 'month', 'hour']),
});

export const SENIORITY = [
  'intern',
  'junior',
  'mid',
  'senior',
  'lead',
  'principal',
  'manager',
  'director',
  'executive',
] as const;

/**
 * #408: where a person is in their search (the set-up's second screen). #549: `not_looking` is
 * chosen on the Profile page only (the set-up asks a person who is looking); it stops the daily
 * top 3 (docs/flows/daily-picks.md) until another answer is saved.
 */
export const SEARCH_STATUSES = [
  'active',
  'open',
  'exploring',
  'student',
  'switching',
  'not_looking',
] as const;
export type SearchStatus = (typeof SEARCH_STATUSES)[number];

/** A profile's skills: at most this many, each at most SKILL_MAX characters. */
export const MAX_SKILLS = 100;
export const SKILL_MAX = 60;

/**
 * #51 PR C: `POST /me/profile/skills`, one skill the user confirmed ("I have this" in the job
 * pane), added to the profile's skills without sending the whole profile.
 */
export const addSkillInput = z.strictObject({ skill: text(SKILL_MAX) });

/** The version the client last read; 0 for a first save. A mismatch is a 409 conflict. */
export const expectedVersion = z.number().int().nonnegative();

export const profileInput = z.strictObject({
  version: expectedVersion,
  firstName: text(100),
  lastName: text(100),
  preferredName: text(100).optional(),
  phone: z
    .strictObject({
      countryCode: z.string().regex(/^\+[1-9]\d{0,3}$/, 'Use a code like +1, +44, or +91'),
      number: z.string().regex(/^[0-9][0-9 ()-]{3,19}$/, 'Use digits, spaces, dashes, or brackets'),
    })
    .optional(),
  location: z
    .strictObject({
      city: text(100).optional(),
      region: text(100).optional(),
      country: countryCode,
      postalCode: text(20).optional(),
    })
    .optional(),
  headline: text(200).optional(),
  summary: text(5000).optional(),
  yearsExperience: z.number().int().min(0).max(70).optional(),
  skills: list(text(SKILL_MAX), MAX_SKILLS),
  languages: list(
    z.strictObject({
      name: text(60),
      level: z.enum(['basic', 'conversational', 'professional', 'native']),
    }),
    20,
  ),
  links: z
    .strictObject({
      linkedin: httpsUrl.optional(),
      github: httpsUrl.optional(),
      portfolio: httpsUrl.optional(),
      website: httpsUrl.optional(),
      other: list(httpsUrl, 10),
    })
    .default({ other: [] }),
  timezone: z.string().max(64).refine(isTimeZone, 'Unknown time zone').optional(),
  /** #408: where the person is in their search, from the set-up. */
  searchStatus: z.enum(SEARCH_STATUSES).optional(),
  /** #408: job-search tips and JobDeputy news by email (optional; off unless chosen). */
  marketingEmails: z.boolean().optional(),
  /**
   * #546: the day's picks (#551) by email, once a day (off unless chosen; Profile → Job
   * preferences). The email's unsubscribe link sets it false without signing in.
   */
  picksEmail: z.boolean().optional(),
  /**
   * #408: the terms of service agreed to, as their effective date (yyyy-mm-dd). The server stamps
   * when (`termsAcceptedAt`) the first time each version is given.
   */
  termsVersion: z.iso.date().optional(),
});

export type ProfileInput = z.infer<typeof profileInput>;

/** #1036: how recently a job was posted, as saved, and the days each goes back. */
export const POSTED_WITHIN_DAYS = { day: 1, three_days: 3, week: 7, month: 30 } as const;
export type PostedWithin = keyof typeof POSTED_WITHIN_DAYS;
export const POSTED_WITHIN = Object.keys(POSTED_WITHIN_DAYS) as [PostedWithin, ...PostedWithin[]];

/** #1036: the most companies a person can leave out. */
export const MAX_EXCLUDED_COMPANIES = 50;

/** Each name once, whatever its case: the first spelling given. */
const eachOnce = (names: string[]): string[] => {
  const seen = new Set<string>();
  return names.filter((name) => {
    const key = name.toLowerCase();
    return !seen.has(key) && seen.add(key);
  });
};

/** #1036: company names, trimmed, each once: a saved setting, and what a search is given. */
export const companyNames = z.array(text(100)).overwrite(eachOnce).max(MAX_EXCLUDED_COMPANIES);

export const searchInput = z.strictObject({
  version: expectedVersion,
  locations: list(place, 20),
  workplace: list(z.enum(['onsite', 'hybrid', 'remote']), 3),
  employmentTypes: list(
    z.enum(['full_time', 'part_time', 'contract', 'internship', 'temporary']),
    5,
  ),
  minSalary: money.optional(),
  seniority: list(z.enum(SENIORITY), SENIORITY.length),
  excludeKeywords: list(text(60), 50),
  /**
   * #615: only employers known to sponsor a work visa: the relevance filter keeps a job only when
   * its text offers sponsorship or its employer has a sponsor record. Absent or false: off.
   */
  sponsorsOnly: z.boolean().optional(),
  /** #1036: companies whose jobs are never shown. Absent: none. */
  excludeCompanies: companyNames.optional(),
  /** #1036: only jobs posted this recently; one that states no date is kept. Absent: any time. */
  postedWithin: z.enum(POSTED_WITHIN).optional(),
  /** #1036: only jobs that state their pay. Absent or false: off. */
  payStatedOnly: z.boolean().optional(),
});
export type SearchInput = z.infer<typeof searchInput>;

/**
 * The search settings with `change` made on what is saved (`saved`, as the route gives it), checked
 * as the route checks a save. A setting left out stays as it is saved; `minSalary: null` and
 * `postedWithin: null` remove theirs.
 */
export function changedSearch(saved: Record<string, unknown>, change: Record<string, unknown>) {
  const keys: readonly string[] = searchInput.keyof().options;
  const { minSalary, postedWithin, ...rest } = Object.fromEntries(
    Object.entries({ ...saved, ...change, version: saved.version }).filter(
      ([key, value]) => keys.includes(key) && value !== undefined,
    ),
  );
  return searchInput.safeParse({
    ...rest,
    ...(minSalary ? { minSalary } : {}),
    ...(postedWithin === null || postedWithin === undefined ? {} : { postedWithin }),
  });
}

export const MAX_ROLES = 10;

const roleFields = {
  title: text(120),
  altTitles: list(text(120), 10),
  seniority: list(z.enum(SENIORITY), SENIORITY.length),
  /** Overrides the search settings' locations for this role. */
  locations: z.array(place).max(20).optional(),
  mustHave: list(text(60), 30),
  exclude: list(text(60), 30),
  priority: z.number().int().min(1).max(100).default(50),
  active: z.boolean().default(true),
};

export const createRoleInput = z.strictObject(roleFields);
export type CreateRoleInput = z.infer<typeof createRoleInput>;

/** A role's title as the roles editor compares it: case aside. */
const sameRole = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/**
 * What saving the titles `chosen` takes, from the roles saved: the roles whose title is no longer
 * chosen, and the chosen titles no role has yet. A role that stays keeps all it has.
 */
export function rolesPlan<R extends { title: string }>(
  saved: readonly R[],
  chosen: readonly string[],
): { remove: R[]; add: string[] } {
  return {
    remove: saved.filter((role) => !chosen.some((title) => sameRole(title, role.title))),
    add: chosen.filter((title) => !saved.some((role) => sameRole(role.title, title))),
  };
}

export const updateRoleInput = z.strictObject({ ...roleFields, version: expectedVersion.min(1) });
export type UpdateRoleInput = z.infer<typeof updateRoleInput>;

/** Role IDs are ULIDs (docs/data-model.md). */
export const roleId = z.string().regex(/^[0-9A-HJKMNP-TV-Z]{26}$/, 'Invalid role ID');

/**
 * #615: every attribute of a saved `SEARCH` or `ROLE#` item: all the MCP server's role may put in
 * `preferences` (infra), so no put of its can carry another item's settings (`AI_SETTINGS`'
 * `defaultSource`, `CRAWL_SETTINGS`' limits).
 */
export const PREFERENCE_ATTRIBUTES: readonly string[] = [
  ...new Set([
    'userId',
    'sk',
    'type',
    'roleId',
    'createdAt',
    'updatedAt',
    'schemaVersion',
    ...searchInput.keyof().options,
    ...updateRoleInput.keyof().options,
  ]),
];

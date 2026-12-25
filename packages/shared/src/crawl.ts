import { z } from 'zod';
import {
  DEFAULT_APPLY_COMPANY_LIMIT,
  DEFAULT_APPLY_COOLDOWN_DAYS,
  MAX_APPLY_COOLDOWN_DAYS,
} from './applications.js';
import { DEFAULT_AUTO_APPLY_MIN_GAP_SECONDS } from './auto-apply.js';
import { SPONSOR_FILTERS } from './catalog-job.js';
import { DEFAULT_CHAT_MESSAGES_PER_DAY, LOW_COST_CHAT_MESSAGES_PER_DAY } from './chat.js';
import { DERIVED_PREFIX, ulidId } from './documents.js';
import { DEFAULT_LIST_COMPANIES, DEFAULT_LISTS_PER_DAY } from './lists.js';

/** T06: crawl requests. Decisions: docs/decisions/0007-crawler.md. */
export const MAX_URL_LENGTH = 2048;

/**
 * Why a crawl failed. Stored on the crawl as `error.code`; the message is shown to the user.
 * Retries are decided by the fetcher, not by the code.
 */
export const CRAWL_ERRORS = {
  invalid_url: 'This is not a web address we can crawl.',
  blocked_address: 'This address points to a private or internal network, which we never crawl.',
  unsafe_redirect: 'The page redirected somewhere we do not follow.',
  too_many_redirects: 'The page redirected too many times.',
  blocked_by_robots: "The site's robots.txt does not allow automated visits to this page.",
  login_required: 'This page needs a login. JobDeputy only crawls public pages.',
  blocked: 'The site refused automated access.',
  not_found: 'The page does not exist (anymore).',
  http_error: 'The site answered with an error.',
  unsupported_content: 'This is not a web page (for example a PDF or an image).',
  too_large: 'The page is too large.',
  needs_browser: 'This page only shows its content with JavaScript, which we cannot run yet.',
  unreadable_feed: "We could not read this job board's listing. Its format may have changed.",
  /** #50: a GitHub repository with no list of roles we can read. */
  not_a_list: 'We could not find a list of open roles in this repository.',
  tls_error: "The site's secure connection is broken (for example an expired certificate).",
  timeout: 'The site took too long to answer.',
  unreachable: 'The site could not be reached.',
  internal: 'Something went wrong on our side.',
  /** #374: a site on the catalog's never-read list (packages/catalog never-read.ts). */
  never_read: 'JobDeputy does not read this site, so it cannot bring in jobs from this link.',
  /** #374: a posting the catalog has not seen, on a board it cannot read now (failing or blocked). */
  not_seen: 'JobDeputy cannot read this job board right now, and it has not seen this job on it.',
  /** #374: a board the catalog does not read (opted out, paused, or its platform switched off). */
  not_read: 'JobDeputy does not read this job board, so it cannot bring in jobs from this link.',
} as const;
export type CrawlErrorCode = keyof typeof CRAWL_ERRORS;

/**
 * Sites that show nothing useful without a login. Refused when submitted, and when a
 * redirect leads there. LinkedIn also forbids automated access (0007).
 */
export const LOGIN_ONLY_DOMAINS = ['linkedin.com', 'lnkd.in'] as const;

/** Names that can only mean this machine or a private network. DNS names are checked again at connect. */
const LOCAL_SUFFIXES = ['localhost', 'local', 'internal', 'home.arpa', 'lan', 'intranet'];

/** Query parameters that only track the click; dropped so the same page is saved once. */
const TRACKING_PARAMS = /^(utm_[a-z_]+|gclid|fbclid|msclkid|mc_cid|mc_eid)$/i;

export type CrawlUrlResult =
  | { ok: true; url: URL; normalizedUrl: string }
  | { ok: false; code: CrawlErrorCode; message: string };

function fail(code: CrawlErrorCode): CrawlUrlResult {
  return { ok: false, code, message: CRAWL_ERRORS[code] };
}

function hostMatches(host: string, domain: string): boolean {
  return host === domain || host.endsWith(`.${domain}`);
}

/**
 * Checks a URL before anything is fetched: at `POST` and for every redirect hop.
 * Pure (no network), so the API and the worker apply exactly the same rules. The
 * address a name resolves to is checked separately, at connect time, by the worker.
 */
export function parseCrawlUrl(raw: string): CrawlUrlResult {
  const input = raw.trim();
  if (input.length === 0 || input.length > MAX_URL_LENGTH) return fail('invalid_url');

  let url: URL;
  try {
    // The WHATWG parser lowercases the host, converts it to punycode, and rewrites odd
    // IPv4 forms (0x7f.1, 2130706433, 127.1) to dotted decimal, so the checks below see them.
    url = new URL(input);
  } catch {
    return fail('invalid_url');
  }

  if (url.protocol !== 'http:' && url.protocol !== 'https:') return fail('invalid_url');
  if (url.username !== '' || url.password !== '') return fail('invalid_url');
  // The parser drops the scheme's default port, so an explicit one here is non-standard,
  // except the other scheme's default (http://host:443 is unusual but harmless).
  if (url.port !== '' && url.port !== '80' && url.port !== '443') return fail('invalid_url');

  const host = url.hostname.replace(/\.$/, '');
  if (host.startsWith('[') || /^\d+\.\d+\.\d+\.\d+$/.test(host)) return fail('blocked_address');
  if (!host.includes('.') || LOCAL_SUFFIXES.some((s) => hostMatches(host, s))) {
    return fail('blocked_address');
  }
  if (
    host.length > 253 ||
    host.split('.').some((label) => label.length === 0 || label.length > 63)
  ) {
    return fail('invalid_url');
  }
  if (LOGIN_ONLY_DOMAINS.some((d) => hostMatches(host, d))) return fail('login_required');

  url.hostname = host;
  url.hash = '';
  for (const key of [...url.searchParams.keys()]) {
    if (TRACKING_PARAMS.test(key)) url.searchParams.delete(key);
  }
  if (url.search === '?') url.search = '';

  return { ok: true, url, normalizedUrl: url.href };
}

/** queued → running → succeeded | failed (0006; `cancelled` is reserved for later). */
export type CrawlStatus = 'queued' | 'running' | 'succeeded' | 'failed';

/** A crawl is `queued` or `running`: a second submit of the same page returns it. */
export const ACTIVE_CRAWL_STATUSES: readonly CrawlStatus[] = ['queued', 'running'];

/**
 * The fetched page. Under `derived/`: we fetched it, the user did not upload it, so it
 * is not malware-scanned, never served to a browser, and goes with account deletion.
 * Expires after 30 days (S3 lifecycle rule on the `retention` tag).
 */
export function crawlKeys(userId: string, crawlId: string) {
  return { page: `${DERIVED_PREFIX}${userId}/crawls/${crawlId}/page` };
}
export const CRAWL_PAGE_RETENTION_TAG = { key: 'retention', value: 'crawl-page' } as const;
export const CRAWL_PAGE_RETENTION_DAYS = 30;

/** `POST /me/crawls`. */
export const createCrawlInput = z.strictObject({
  url: z.string().max(MAX_URL_LENGTH),
  /** T08b2: the model for this crawl's AI work (`platform` or a provider); the API checks it. */
  aiSource: z.string().max(20).optional(),
});

export const crawlId = ulidId;

/** Paging for lists ordered newest first: `?limit=20&cursor=<id of the last item seen>`. */
export const pageQuery = z.strictObject({
  limit: z.coerce.number().int().min(1).max(50).default(20),
  cursor: ulidId.optional(),
});

/**
 * Paging for the person's runs. #580: `held=true` adds the companies the newest list run skipped as
 * held, each checked in the catalog, so the progress polls don't ask for them.
 */
export const crawlsPageQuery = pageQuery.extend({ held: z.literal('true').optional() });

/** T07b: a job's key (a hash, 0008). */
export const jobId = z.string().regex(/^[0-9a-f]{32}$/, 'Not a job ID');

/** Paging for jobs, in key order: `?limit=20&cursor=<jobId of the last job seen>`. */
export const jobsPageQuery = z.strictObject({
  limit: z.coerce.number().int().min(1).max(50).default(20),
  cursor: jobId.optional(),
  /** T08c: `shown` (default) hides jobs the filter or the company limit dropped; `all` lists them too. #1037: `put_aside`, only the jobs the person put aside (the web app's). */
  view: z.enum(['shown', 'all', 'put_aside']).default('shown'),
  /** #399: `sponsors` keeps known sponsors only; `not_wont` hides a job whose text refuses. */
  sponsor: z.enum(SPONSOR_FILTERS).optional(),
});

/** #399: the sponsor filter; #551: `picks=latest` for the newest day's top 3 alone. */
export const matchesQuery = z.strictObject({
  sponsor: z.enum(SPONSOR_FILTERS).optional(),
  picks: z.literal('latest').optional(),
});

/**
 * #49: `GET /me/companies` pages companies by their best job. The cursor is opaque to clients
 * (base64url JSON of the last company's best job, `rankedJobSchema` in company-rank.ts).
 */
export const companiesPageQuery = z.strictObject({
  limit: z.coerce.number().int().min(1).max(10).default(10),
  cursor: z.string().min(1).max(400).optional(),
});

/** Queue message from the crawls Pipe: the crawl's key only. */
export const crawlMessage = z.object({
  userId: z.string().regex(/^[0-9a-f-]{36}$/),
  crawlId: ulidId,
});
export type CrawlMessage = z.infer<typeof crawlMessage>;

/** #51 (0015): free platform tailored résumés a month. */
export const DEFAULT_PLATFORM_TAILORINGS_PER_MONTH = 10;

/** #74 (agreed 2026-11-22): about $5 a month at full use, well under the $20 spend block. */
export const DEFAULT_PREMIUM_LIMITS = {
  dailyDefault: 50,
  dailyMax: 50,
  platformRunsPerWeek: 30,
  platformRunsPerMonth: 100,
  listsPerDay: 10,
  platformTailoringsPerMonth: 100,
  agentCallsPerDay: 3000,
} as const;

/** #241 (0027): an agent's calls, per grant (the safety net is the same for both tiers). */
export const DEFAULT_AGENT_CALLS_PER_MINUTE = 20;
export const DEFAULT_AGENT_CALLS_PER_DAY = 1000;

/**
 * #74: the limits a premium user gets (each one left out takes its built-in premium
 * value). Only these differ between tiers; every other limit is the same for everyone.
 */
const premiumLimits = z.strictObject({
  dailyDefault: z.number().int().min(1).max(1000).default(DEFAULT_PREMIUM_LIMITS.dailyDefault),
  dailyMax: z.number().int().min(1).max(1000).default(DEFAULT_PREMIUM_LIMITS.dailyMax),
  platformRunsPerWeek: z
    .number()
    .int()
    .min(0)
    .max(100)
    .default(DEFAULT_PREMIUM_LIMITS.platformRunsPerWeek),
  platformRunsPerMonth: z
    .number()
    .int()
    .min(0)
    .max(400)
    .default(DEFAULT_PREMIUM_LIMITS.platformRunsPerMonth),
  listsPerDay: z.number().int().min(0).max(10).default(DEFAULT_PREMIUM_LIMITS.listsPerDay),
  platformTailoringsPerMonth: z
    .number()
    .int()
    .min(0)
    .max(1000)
    .default(DEFAULT_PREMIUM_LIMITS.platformTailoringsPerMonth),
  agentCallsPerDay: z
    .number()
    .int()
    .min(1)
    .max(20_000)
    .default(DEFAULT_PREMIUM_LIMITS.agentCallsPerDay),
});
export type PremiumLimits = z.infer<typeof premiumLimits>;

/**
 * #275 (0005): how much the platform may spend. `low-cost` lowers the costly limits to the
 * `lowCost` values for everyone (premium too); `paused` also refuses new costly work (searches,
 * tailoring, cover letters, answer drafts) with 429 `cost-paused`. Reads and stage changes
 * always work. Set by hand (scripts/cost-mode.sh), within the 5-minute cache.
 */
export const COST_MODES = ['normal', 'low-cost', 'paused'] as const;
export type CostMode = (typeof COST_MODES)[number];

/** #275: the limits low-cost mode lowers to (never raises): each the lower of this and the tier's. */
export const lowCostLimits = z.strictObject({
  dailyDefault: z.number().int().min(1).max(1000).default(3),
  dailyMax: z.number().int().min(1).max(1000).default(5),
  platformRunsPerWeek: z.number().int().min(0).max(100).default(0),
  platformRunsPerMonth: z.number().int().min(0).max(400).default(0),
  listsPerDay: z.number().int().min(0).max(10).default(0),
  platformTailoringsPerMonth: z.number().int().min(0).max(1000).default(1),
  relevanceMaxJobs: z.number().int().min(1).max(50).default(20),
  agentCallsPerDay: z.number().int().min(1).max(20_000).default(300),
  chatMessagesPerDay: z.number().int().min(1).max(1000).default(LOW_COST_CHAT_MESSAGES_PER_DAY),
});
export type LowCostLimits = z.infer<typeof lowCostLimits>;
export const DEFAULT_LOW_COST_LIMITS: LowCostLimits = lowCostLimits.parse({});

/**
 * T06c: daily crawl limits (0007). The admin sets a default and a maximum per stage (SSM
 * Parameter Store, JSON like this); a user may choose their own limit up to the maximum.
 */
export const crawlLimitsConfig = z
  .strictObject({
    dailyDefault: z.number().int().min(1).max(1000),
    dailyMax: z.number().int().min(1).max(1000),
    /** Crawls one user may have queued or running at the same time (fix after T06d). */
    maxActive: z.number().int().min(1).max(20).default(1),
    /** T08b3 (0009): free platform AI runs per user (one run = one crawl's AI work). */
    platformRunsPerWeek: z.number().int().min(0).max(100).default(1),
    platformRunsPerMonth: z.number().int().min(0).max(400).default(4),
    /** T08c: jobs shown per company (the rest are `over_limit`); a user may choose up to the max. #49: 3. */
    companyJobsDefault: z.number().int().min(1).max(100).default(3),
    companyJobsMax: z.number().int().min(1).max(100).default(10),
    /** T08c: days before a hidden job (not relevant, over the limit, closed) is deleted. */
    jobExpiryDays: z.number().int().min(1).max(90).default(7),
    /**
     * T08d: candidates the LLM scores per crawl (shown ones first); the rest keep T08c's
     * verdict. At most 50: the fixed worst case of model calls per crawl depends on it.
     */
    relevanceMaxJobs: z.number().int().min(1).max(50).default(50),
    /** T08d: a score below this hides the job (`not_relevant`, reason `llm_low_score`). */
    relevanceMinScore: z.number().int().min(0).max(100).default(30),
    /** #50: list runs a day (each also counts as 1 crawl), and companies crawled per list. */
    listsPerDay: z.number().int().min(0).max(10).default(DEFAULT_LISTS_PER_DAY),
    listCompanies: z.number().int().min(1).max(50).default(DEFAULT_LIST_COMPANIES),
    /** #51 (0015): free platform tailored résumés a month; own-key runs are not capped. */
    platformTailoringsPerMonth: z
      .number()
      .int()
      .min(0)
      .max(1000)
      .default(DEFAULT_PLATFORM_TAILORINGS_PER_MONTH),
    /** #52 PR E (0013): applications to one company in a rolling window, then a cooldown. */
    applyCompanyLimit: z.number().int().min(1).max(100).default(DEFAULT_APPLY_COMPANY_LIMIT),
    applyCooldownDays: z
      .number()
      .int()
      .min(1)
      .max(MAX_APPLY_COOLDOWN_DAYS)
      .default(DEFAULT_APPLY_COOLDOWN_DAYS),
    /** #241 (0027): an agent's tool calls per grant, in a UTC minute and a UTC day. */
    agentCallsPerMinute: z.number().int().min(1).max(120).default(DEFAULT_AGENT_CALLS_PER_MINUTE),
    agentCallsPerDay: z.number().int().min(1).max(20_000).default(DEFAULT_AGENT_CALLS_PER_DAY),
    /** #857 (0036): a person's messages to the in-app chat in a UTC day, the same for every tier. */
    chatMessagesPerDay: z.number().int().min(1).max(1000).default(DEFAULT_CHAT_MESSAGES_PER_DAY),
    /**
     * #248 (0028): the least time between an application packet and its record for the record to
     * count toward auto-apply's clean streak.
     */
    autoApplyMinGapSeconds: z
      .number()
      .int()
      .min(0)
      .max(24 * 3600)
      .default(DEFAULT_AUTO_APPLY_MIN_GAP_SECONDS),
    /** #74: the premium tier's own values (a Cognito group `premium`); the rest as above. */
    premium: premiumLimits.prefault({}),
    /** #275: the cost mode, and what low-cost mode lowers the limits to. */
    costMode: z.enum(COST_MODES).default('normal'),
    lowCost: lowCostLimits.prefault({}),
  })
  .refine((c) => c.dailyDefault <= c.dailyMax, 'dailyDefault must not exceed dailyMax')
  .refine(
    (c) => c.companyJobsDefault <= c.companyJobsMax,
    'companyJobsDefault must not exceed companyJobsMax',
  );
export type CrawlLimitsConfig = z.infer<typeof crawlLimitsConfig>;

/** Used when the admin setting is missing or invalid (and as the initial setting). */
export const DEFAULT_CRAWL_LIMITS: CrawlLimitsConfig = {
  dailyDefault: 20,
  dailyMax: 50,
  maxActive: 1,
  platformRunsPerWeek: 1,
  platformRunsPerMonth: 4,
  companyJobsDefault: 3,
  companyJobsMax: 10,
  jobExpiryDays: 7,
  relevanceMaxJobs: 50,
  relevanceMinScore: 30,
  listsPerDay: DEFAULT_LISTS_PER_DAY,
  listCompanies: DEFAULT_LIST_COMPANIES,
  platformTailoringsPerMonth: DEFAULT_PLATFORM_TAILORINGS_PER_MONTH,
  applyCompanyLimit: DEFAULT_APPLY_COMPANY_LIMIT,
  applyCooldownDays: DEFAULT_APPLY_COOLDOWN_DAYS,
  agentCallsPerMinute: DEFAULT_AGENT_CALLS_PER_MINUTE,
  agentCallsPerDay: DEFAULT_AGENT_CALLS_PER_DAY,
  chatMessagesPerDay: DEFAULT_CHAT_MESSAGES_PER_DAY,
  autoApplyMinGapSeconds: DEFAULT_AUTO_APPLY_MIN_GAP_SECONDS,
  premium: { ...DEFAULT_PREMIUM_LIMITS },
  costMode: 'normal',
  lowCost: { ...DEFAULT_LOW_COST_LIMITS },
};

/**
 * #275: the limits in the config's cost mode. Low-cost and paused take the lower of each
 * value and its `lowCost` one (a default never above its maximum); normal changes nothing.
 * Applying it twice gives the same limits.
 */
export function applyCostMode(config: CrawlLimitsConfig): CrawlLimitsConfig {
  if (config.costMode === 'normal') return config;
  const low = config.lowCost;
  const dailyMax = Math.min(config.dailyMax, low.dailyMax);
  return {
    ...config,
    dailyMax,
    dailyDefault: Math.min(config.dailyDefault, low.dailyDefault, dailyMax),
    platformRunsPerWeek: Math.min(config.platformRunsPerWeek, low.platformRunsPerWeek),
    platformRunsPerMonth: Math.min(config.platformRunsPerMonth, low.platformRunsPerMonth),
    listsPerDay: Math.min(config.listsPerDay, low.listsPerDay),
    platformTailoringsPerMonth: Math.min(
      config.platformTailoringsPerMonth,
      low.platformTailoringsPerMonth,
    ),
    relevanceMaxJobs: Math.min(config.relevanceMaxJobs, low.relevanceMaxJobs),
    agentCallsPerDay: Math.min(config.agentCallsPerDay, low.agentCallsPerDay),
    chatMessagesPerDay: Math.min(config.chatMessagesPerDay, low.chatMessagesPerDay),
  };
}

/** #74: who gets which limits; `premium` comes only from the token's Cognito group. */
export type Tier = 'free' | 'premium';

/**
 * The limits one user gets. Premium takes the higher of each premium and free value, so
 * raising a free limit never leaves premium users below free ones (a free 0 with a premium
 * value makes a feature premium-only; 0 in both turns it off). A premium default above the
 * premium maximum is lowered to it (never refused: that would reset every user's limits).
 */
export function limitsForTier(config: CrawlLimitsConfig, tier: Tier): CrawlLimitsConfig {
  if (tier === 'free') return applyCostMode(config);
  const p = config.premium;
  const best = (key: keyof PremiumLimits, value = p[key]) => Math.max(config[key], value);
  // #275: the cost mode last, so premium's higher values never lift a low-cost one.
  return applyCostMode({
    ...config,
    dailyDefault: best('dailyDefault', Math.min(p.dailyDefault, p.dailyMax)),
    dailyMax: best('dailyMax'),
    platformRunsPerWeek: best('platformRunsPerWeek'),
    platformRunsPerMonth: best('platformRunsPerMonth'),
    listsPerDay: best('listsPerDay'),
    platformTailoringsPerMonth: best('platformTailoringsPerMonth'),
    agentCallsPerDay: best('agentCallsPerDay'),
  });
}

/**
 * `PUT /me/crawl-settings`: `null` goes back to the admin default. `companyJobsLimit`
 * (T08c) left out keeps the user's current choice.
 */
export const updateCrawlSettingsInput = z.strictObject({
  version: z.number().int().min(0),
  dailyLimit: z.number().int().min(1).max(1000).nullable(),
  companyJobsLimit: z.number().int().min(1).max(100).nullable().optional(),
});

/** The limit that applies: the user's own (if any) or the default, never above the maximum. */
export function effectiveDailyLimit(
  config: Pick<CrawlLimitsConfig, 'dailyDefault' | 'dailyMax'>,
  userLimit?: number | null,
): number {
  return Math.min(userLimit ?? config.dailyDefault, config.dailyMax);
}

/** T08c: jobs shown per company: the user's own limit (if any) or the default, never above the maximum. */
export function effectiveCompanyJobsLimit(
  config: Pick<CrawlLimitsConfig, 'companyJobsDefault' | 'companyJobsMax'>,
  userLimit?: number | null,
): number {
  return Math.min(userLimit ?? config.companyJobsDefault, config.companyJobsMax);
}

/** Days reset at 00:00 UTC. */
export const utcDay = (at: Date) => at.toISOString().slice(0, 10);
export const utcMonth = (at: Date) => at.toISOString().slice(0, 7);
export function nextUtcMidnight(at: Date): Date {
  return new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), at.getUTCDate() + 1));
}

export function activeLimitMessage(active: number): string {
  return `You have ${active} crawls in progress, the most at one time. Try again when one finishes.`;
}

export function dailyLimitMessage(used: number, limit: number): string {
  return `You've used ${used} of ${limit} crawls today. Resets at 00:00 UTC.`;
}

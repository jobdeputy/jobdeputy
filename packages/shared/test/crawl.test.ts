import { describe, expect, it } from 'vitest';
import {
  applyCostMode,
  CRAWL_ERRORS,
  type CrawlErrorCode,
  crawlLimitsConfig,
  DEFAULT_CRAWL_LIMITS,
  DEFAULT_PREMIUM_LIMITS,
  dailyLimitMessage,
  effectiveCompanyJobsLimit,
  effectiveDailyLimit,
  jobsPageQuery,
  limitsForTier,
  MAX_URL_LENGTH,
  nextUtcMidnight,
  parseCrawlUrl,
  utcDay,
  utcMonth,
} from '../src/index.js';

function codeOf(raw: string): CrawlErrorCode | 'ok' {
  const result = parseCrawlUrl(raw);
  return result.ok ? 'ok' : result.code;
}

describe('parseCrawlUrl', () => {
  it.each([
    ['https://boards.greenhouse.io/acme', 'https://boards.greenhouse.io/acme'],
    ['  https://example.com  ', 'https://example.com/'],
    ['HTTPS://Example.COM/Careers', 'https://example.com/Careers'],
    ['https://example.com./jobs', 'https://example.com/jobs'],
    ['https://example.com:443/jobs', 'https://example.com/jobs'],
    ['http://example.com:80/jobs', 'http://example.com/jobs'],
    ['https://example.com/jobs#team', 'https://example.com/jobs'],
    [
      'https://example.com/jobs?q=engineer&utm_source=x&gclid=1',
      'https://example.com/jobs?q=engineer',
    ],
    ['https://example.com/jobs?utm_medium=a&fbclid=b', 'https://example.com/jobs'],
    ['https://bücher.example/jobs', 'https://xn--bcher-kva.example/jobs'],
    [
      'https://acme.wd5.myworkdayjobs.com/en-US/careers',
      'https://acme.wd5.myworkdayjobs.com/en-US/careers',
    ],
  ])('accepts and normalizes %s', (raw, normalized) => {
    const result = parseCrawlUrl(raw);
    expect(result.ok && result.normalizedUrl).toBe(normalized);
  });

  it('keeps query parameters that select jobs', () => {
    const result = parseCrawlUrl('https://example.com/search?location=Pune&team=eng');
    expect(result.ok && result.normalizedUrl).toBe(
      'https://example.com/search?location=Pune&team=eng',
    );
  });

  it.each([
    ['empty', ''],
    ['not a URL', 'careers page'],
    ['a relative path', '/jobs'],
    ['file', 'file:///etc/passwd'],
    ['ftp', 'ftp://example.com/'],
    ['javascript', 'javascript:alert(1)'],
    ['data', 'data:text/html,hi'],
    ['gopher (classic SSRF)', 'gopher://example.com:70/'],
    ['credentials', 'https://user:secret@example.com/'],
    ['a username only', 'https://user@example.com/'],
    ['a non-standard port', 'https://example.com:8443/'],
    ['port 22', 'http://example.com:22/'],
    ['an empty label', 'https://a..example.com/'],
    ['a too-long label', `https://${'a'.repeat(64)}.com/`],
    ['too long', `https://example.com/${'a'.repeat(MAX_URL_LENGTH)}`],
  ])('refuses %s as invalid_url', (_, raw) => {
    expect(codeOf(raw)).toBe('invalid_url');
  });

  it.each([
    ['IPv4 loopback', 'http://127.0.0.1/'],
    ['short loopback', 'http://127.1/'],
    ['hex loopback', 'http://0x7f.0.0.1/'],
    ['mixed hex', 'http://0x7f.1/'],
    ['decimal loopback', 'http://2130706433/'],
    ['octal loopback', 'http://0177.0.0.1/'],
    ['cloud metadata', 'http://169.254.169.254/latest/meta-data/'],
    ['a public IP literal (names only)', 'http://8.8.8.8/'],
    ['IPv6 loopback', 'http://[::1]/'],
    ['IPv4-mapped IPv6', 'http://[::ffff:127.0.0.1]/'],
    ['IPv6 metadata', 'http://[fd00:ec2::254]/'],
    ['localhost', 'http://localhost/'],
    ['a localhost subdomain', 'http://app.localhost/'],
    ['a trailing-dot localhost', 'http://localhost./'],
    ['a single-label name', 'http://intranet-wiki/'],
    ['.internal (GCP metadata)', 'http://metadata.google.internal/'],
    ['.local', 'http://printer.local/'],
    ['.home.arpa', 'http://router.home.arpa/'],
  ])('refuses %s as blocked_address', (_, raw) => {
    expect(codeOf(raw)).toBe('blocked_address');
  });

  it.each([
    'https://www.linkedin.com/jobs/search?keywords=engineer',
    'https://linkedin.com/company/acme/jobs',
    'https://in.linkedin.com/jobs',
    'https://lnkd.in/abc',
  ])('refuses login-only site %s', (raw) => {
    expect(codeOf(raw)).toBe('login_required');
  });

  it('does not treat look-alike names as LinkedIn', () => {
    expect(codeOf('https://notlinkedin.com/jobs')).toBe('ok');
    expect(codeOf('https://linkedin.com.example.org/jobs')).toBe('ok');
  });

  it('returns the message shown to the user', () => {
    const result = parseCrawlUrl('http://127.0.0.1/');
    expect(result).toEqual({
      ok: false,
      code: 'blocked_address',
      message: CRAWL_ERRORS.blocked_address,
    });
  });
});

describe('daily limit helpers (T06c)', () => {
  it('applies the user limit, else the default, never above the maximum', () => {
    const config = { dailyDefault: 20, dailyMax: 50 };
    expect(effectiveDailyLimit(config)).toBe(20);
    expect(effectiveDailyLimit(config, null)).toBe(20);
    expect(effectiveDailyLimit(config, 5)).toBe(5);
    expect(effectiveDailyLimit(config, 50)).toBe(50);
    expect(effectiveDailyLimit({ dailyDefault: 20, dailyMax: 30 }, 40)).toBe(30);
  });

  it('keys days and months in UTC and resets at the next UTC midnight', () => {
    // 23:30 in UTC is already the next day in India: the UTC day still counts.
    const late = new Date('2026-12-31T23:30:00.000Z');
    expect(utcDay(late)).toBe('2026-12-31');
    expect(utcMonth(late)).toBe('2026-12');
    expect(nextUtcMidnight(late).toISOString()).toBe('2027-01-01T00:00:00.000Z');
    expect(nextUtcMidnight(new Date('2028-02-28T00:00:00.000Z')).toISOString()).toBe(
      '2028-02-29T00:00:00.000Z',
    );
    expect(nextUtcMidnight(new Date('2026-09-28T00:00:00.000Z')).toISOString()).toBe(
      '2026-09-29T00:00:00.000Z',
    );
  });

  it('validates the admin setting', () => {
    expect(crawlLimitsConfig.safeParse(DEFAULT_CRAWL_LIMITS).success).toBe(true);
    expect(crawlLimitsConfig.safeParse({ dailyDefault: 50, dailyMax: 20 }).success).toBe(false);
    expect(crawlLimitsConfig.safeParse({ dailyDefault: 1.5, dailyMax: 20 }).success).toBe(false);
    // A setting saved before maxActive existed still works, with the default of 1.
    expect(crawlLimitsConfig.parse({ dailyDefault: 20, dailyMax: 50 }).maxActive).toBe(1);
    expect(crawlLimitsConfig.safeParse({ ...DEFAULT_CRAWL_LIMITS, maxActive: 0 }).success).toBe(
      false,
    );
    expect(crawlLimitsConfig.safeParse({ ...DEFAULT_CRAWL_LIMITS, maxActive: 21 }).success).toBe(
      false,
    );
  });

  it('writes the message users see', () => {
    expect(dailyLimitMessage(20, 20)).toBe(
      "You've used 20 of 20 crawls today. Resets at 00:00 UTC.",
    );
  });
});

describe('LLM scoring limits (T08d)', () => {
  it('a setting saved before T08d scores at most 50 jobs and hides below 30', () => {
    expect(crawlLimitsConfig.parse({ dailyDefault: 20, dailyMax: 50 })).toMatchObject({
      relevanceMaxJobs: 50,
      relevanceMinScore: 30,
    });
  });

  it('validates the admin values', () => {
    const with_ = (over: object) =>
      crawlLimitsConfig.safeParse({ ...DEFAULT_CRAWL_LIMITS, ...over }).success;
    expect(with_({ relevanceMaxJobs: 0 })).toBe(false);
    expect(with_({ relevanceMaxJobs: 51 })).toBe(false);
    expect(with_({ relevanceMinScore: -1 })).toBe(false);
    expect(with_({ relevanceMinScore: 101 })).toBe(false);
    expect(with_({ relevanceMaxJobs: 20, relevanceMinScore: 0 })).toBe(true);
  });
});

describe('jobs per company and expiry (T08c)', () => {
  it('a setting without them gets 3 per company (#49), up to 10, and 7 days', () => {
    expect(crawlLimitsConfig.parse({ dailyDefault: 20, dailyMax: 50 })).toMatchObject({
      companyJobsDefault: 3,
      companyJobsMax: 10,
      jobExpiryDays: 7,
    });
  });

  it('validates the admin values', () => {
    const with_ = (over: object) =>
      crawlLimitsConfig.safeParse({ ...DEFAULT_CRAWL_LIMITS, ...over }).success;
    expect(with_({ companyJobsDefault: 11, companyJobsMax: 10 })).toBe(false);
    expect(with_({ companyJobsDefault: 0 })).toBe(false);
    expect(with_({ companyJobsMax: 101 })).toBe(false);
    expect(with_({ jobExpiryDays: 0 })).toBe(false);
    expect(with_({ jobExpiryDays: 91 })).toBe(false);
    expect(with_({ companyJobsDefault: 5, companyJobsMax: 20, jobExpiryDays: 30 })).toBe(true);
  });

  it("uses the user's own limit up to the maximum, else the default", () => {
    const config = { companyJobsDefault: 10, companyJobsMax: 10 };
    expect(effectiveCompanyJobsLimit(config)).toBe(10);
    expect(effectiveCompanyJobsLimit(config, null)).toBe(10);
    expect(effectiveCompanyJobsLimit(config, 3)).toBe(3);
    expect(effectiveCompanyJobsLimit({ companyJobsDefault: 5, companyJobsMax: 8 }, 20)).toBe(8);
  });

  it('lists shown jobs unless all are asked for', () => {
    expect(jobsPageQuery.parse({}).view).toBe('shown');
    expect(jobsPageQuery.parse({ view: 'all' }).view).toBe('all');
    expect(jobsPageQuery.safeParse({ view: 'hidden' }).success).toBe(false);
  });
});

describe('tiers (#74)', () => {
  it('an agent gets 20 calls a minute either way, and 1,000 or 3,000 a day (#241)', () => {
    const config = crawlLimitsConfig.parse({ dailyDefault: 20, dailyMax: 50 });
    expect(config).toMatchObject({ agentCallsPerMinute: 20, agentCallsPerDay: 1000 });
    expect(limitsForTier(config, 'premium')).toMatchObject({
      agentCallsPerMinute: 20,
      agentCallsPerDay: 3000,
    });
    expect(() =>
      crawlLimitsConfig.parse({ dailyDefault: 20, dailyMax: 50, agentCallsPerMinute: 0 }),
    ).toThrow();
  });

  it('a person gets 50 chat messages a day whatever their tier, 10 in low-cost mode (#857)', () => {
    const config = crawlLimitsConfig.parse({ dailyDefault: 20, dailyMax: 50 });
    const lowCost = { ...config, costMode: 'low-cost' as const };
    for (const tier of ['free', 'premium'] as const) {
      expect(limitsForTier(config, tier).chatMessagesPerDay).toBe(50);
      expect(limitsForTier(lowCost, tier).chatMessagesPerDay).toBe(10);
    }
    // Never raised by low-cost mode; and 0 is no setting (paused is how the chat stops).
    expect(applyCostMode({ ...lowCost, chatMessagesPerDay: 4 }).chatMessagesPerDay).toBe(4);
    expect(crawlLimitsConfig.safeParse({ ...config, chatMessagesPerDay: 0 }).success).toBe(false);
  });

  it('a setting without them gets 10 tailorings a month, and the built-in premium values', () => {
    const config = crawlLimitsConfig.parse({ dailyDefault: 20, dailyMax: 50 });
    expect(config).toMatchObject({
      platformTailoringsPerMonth: 10,
      premium: DEFAULT_PREMIUM_LIMITS,
    });
    expect(limitsForTier(config, 'free')).toBe(config);
    expect(limitsForTier(config, 'premium')).toEqual({ ...config, ...DEFAULT_PREMIUM_LIMITS });
  });

  it("takes the admin's premium values; the other limits stay the same", () => {
    const config = crawlLimitsConfig.parse({
      ...DEFAULT_CRAWL_LIMITS,
      premium: { listsPerDay: 5, platformTailoringsPerMonth: 40 },
    });
    expect(limitsForTier(config, 'premium')).toMatchObject({
      ...DEFAULT_PREMIUM_LIMITS,
      listsPerDay: 5,
      platformTailoringsPerMonth: 40,
      companyJobsDefault: config.companyJobsDefault,
      relevanceMaxJobs: config.relevanceMaxJobs,
    });
    expect(limitsForTier(config, 'free')).toMatchObject({ listsPerDay: 2, dailyMax: 50 });
  });

  it('never gives premium less than free', () => {
    const config = crawlLimitsConfig.parse({
      ...DEFAULT_CRAWL_LIMITS,
      dailyDefault: 60,
      dailyMax: 100,
      platformRunsPerWeek: 40,
      platformTailoringsPerMonth: 10,
      premium: { platformTailoringsPerMonth: 0 },
    });
    expect(limitsForTier(config, 'premium')).toMatchObject({
      dailyDefault: 60,
      dailyMax: 100,
      platformRunsPerWeek: 40,
      platformRunsPerMonth: DEFAULT_PREMIUM_LIMITS.platformRunsPerMonth,
      platformTailoringsPerMonth: 10,
    });
  });

  it('makes a feature premium-only with a free 0, and off for everyone with 0 in both', () => {
    const premiumOnly = crawlLimitsConfig.parse({
      ...DEFAULT_CRAWL_LIMITS,
      platformRunsPerWeek: 0,
      listsPerDay: 0,
    });
    expect(limitsForTier(premiumOnly, 'free')).toMatchObject({
      platformRunsPerWeek: 0,
      listsPerDay: 0,
    });
    expect(limitsForTier(premiumOnly, 'premium')).toMatchObject({
      platformRunsPerWeek: DEFAULT_PREMIUM_LIMITS.platformRunsPerWeek,
      listsPerDay: DEFAULT_PREMIUM_LIMITS.listsPerDay,
    });
    const off = crawlLimitsConfig.parse({
      ...DEFAULT_CRAWL_LIMITS,
      platformTailoringsPerMonth: 0,
      premium: { platformTailoringsPerMonth: 0 },
    });
    expect(limitsForTier(off, 'premium').platformTailoringsPerMonth).toBe(0);
  });

  it('lowers a premium default above the premium maximum instead of refusing the setting', () => {
    const config = crawlLimitsConfig.parse({
      ...DEFAULT_CRAWL_LIMITS,
      dailyDefault: 5,
      premium: { dailyMax: 30 },
    });
    expect(limitsForTier(config, 'premium')).toMatchObject({ dailyDefault: 30, dailyMax: 50 });
  });

  it('validates the premium values like the free ones', () => {
    const with_ = (over: object) =>
      crawlLimitsConfig.safeParse({ ...DEFAULT_CRAWL_LIMITS, ...over }).success;
    expect(with_({ platformTailoringsPerMonth: -1 })).toBe(false);
    expect(with_({ platformTailoringsPerMonth: 1001 })).toBe(false);
    expect(with_({ premium: { listsPerDay: 11 } })).toBe(false);
    expect(with_({ premium: { platformRunsPerWeek: 101 } })).toBe(false);
    // Only the tier limits may differ.
    expect(with_({ premium: { companyJobsMax: 20 } })).toBe(false);
    expect(with_({ premium: { dailyMax: 30 } })).toBe(true);
  });
});

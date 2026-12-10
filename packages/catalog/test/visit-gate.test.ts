import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import {
  CATALOG_ADAPTER_IDS,
  CATALOG_OFF,
  type CatalogSwitches,
  catalogSwitches,
} from '@jobdeputy/shared';
import { describe, expect, it, vi } from 'vitest';
import { ForeignHostError, hostChecked, NeverReadError } from '../src/adapter.js';
import { isNeverRead, NEVER_READ } from '../src/never-read.js';
import { ADAPTERS, adapterById } from '../src/registry.js';
import { MAX_ROBOTS_BYTES } from '../src/robots.js';
import {
  adapterGapMs,
  isLaunched,
  MAX_CACHED_RULES,
  type RobotsCache,
  RobotsUnreachable,
  robotsVerdict,
  visitBlockedBy,
} from '../src/visit-gate.js';

const ON: CatalogSwitches = catalogSwitches.parse({
  enabled: true,
  adapters: { greenhouse: { enabled: true }, lever: { enabled: true, minGapMs: 5000 } },
  maxBoards: 500,
  launched: { fields: ['it'], countries: ['US', 'IN'] },
});
const greenhouse = { id: 'greenhouse' };

describe('the checks before a visit (#370)', () => {
  it('lets a visit read only with the catalog, the cost mode and the adapter all on', () => {
    expect(visitBlockedBy(ON, 'normal', greenhouse, 'boards-api.greenhouse.io', false)).toBe(
      undefined,
    );
    expect(visitBlockedBy(ON, 'low-cost', greenhouse, 'boards-api.greenhouse.io', false)).toBe(
      undefined,
    );
  });

  it('names the first thing that stops it, in order', () => {
    const host = 'boards-api.greenhouse.io';
    expect(visitBlockedBy(CATALOG_OFF, 'paused', greenhouse, host, true)).toBe('catalog_off');
    expect(visitBlockedBy(ON, 'paused', greenhouse, host, true)).toBe('cost_paused');
    expect(visitBlockedBy(ON, 'normal', { id: 'ashby' }, host, false)).toBe('adapter_off');
    const off = { ...ON, adapters: { greenhouse: { enabled: false } } };
    expect(visitBlockedBy(off, 'normal', greenhouse, host, false)).toBe('adapter_off');
    expect(visitBlockedBy(ON, 'normal', greenhouse, host, true)).toBe('adapter_tripped');
    expect(visitBlockedBy(ON, 'normal', greenhouse, 'www.linkedin.com', false)).toBe('never_read');
  });

  it("only lengthens an adapter's reviewed gap", () => {
    const lever = adapterById('lever');
    const gh = adapterById('greenhouse');
    if (!lever || !gh) throw new Error('missing adapter');
    expect(adapterGapMs(ON, lever)).toBe(Math.max(lever.policy.minGapMs, 5000));
    expect(adapterGapMs(ON, gh)).toBe(gh.policy.minGapMs);
    const faster = catalogSwitches.parse({ adapters: { greenhouse: { minGapMs: 0 } } });
    expect(adapterGapMs(faster, gh)).toBe(gh.policy.minGapMs);
  });

  it('launches a job only in a launched field and a launched country', () => {
    expect(isLaunched(ON, 'it', ['US'])).toBe(true);
    expect(isLaunched(ON, 'it', ['GB', 'IN'])).toBe(true);
    expect(isLaunched(ON, 'it', ['GB'])).toBe(false);
    expect(isLaunched(ON, 'unclassified', ['US'])).toBe(false);
    expect(isLaunched(ON, 'it', [])).toBe(false);
    expect(isLaunched(CATALOG_OFF, 'it', ['US'])).toBe(false);
  });
});

describe('the never-read list (#370)', () => {
  it('matches a listed domain and its subdomains, in any case, and nothing that only looks alike', () => {
    for (const host of [
      'linkedin.com',
      'www.LinkedIn.com',
      'in.indeed.com',
      'uk.indeed.com.',
      'www.indeed.com..',
      'api.smartrecruiters.com',
      'recruiting.ultipro.com',
      'www.civilservicejobs.service.gov.uk',
      'jp.indeed.com',
      'www.indeed.jp',
      'www.glassdoor.com.br',
      'monster.es',
      'www.ziprecruiter.co.za',
      'lnkd.in',
      'www.foundit.ae',
    ]) {
      expect(isNeverRead(host), host).toBe(true);
    }
    for (const host of [
      'notlinkedin.com',
      'linkedin.com.example.test',
      'jobs.smartrecruiters.com',
      'boards-api.greenhouse.io',
      'acme.wd1.myworkdayjobs.com',
      'indeed.example.test',
      'monster.energy',
      'notindeed.com',
      'monster.ibm.com',
      'monster.io',
      'jobs.foundit.ai',
      'naukri.co',
      'indeed.acme.com',
      'foundit.app',
      'linkedin.dev.io',
    ]) {
      expect(isNeverRead(host), host).toBe(false);
    }
  });

  it('is never a host an adapter reads', () => {
    for (const adapter of ADAPTERS) {
      for (const domain of NEVER_READ.flatMap((e) => e.domains)) {
        for (const host of [domain, `www.${domain}`, `api.${domain}`]) {
          expect(
            adapter.hosts.some((p) => p.test(host)),
            `${adapter.id} ${host}`,
          ).toBe(false);
        }
      }
    }
  });

  it('is refused before any request, even when an adapter declares the host', async () => {
    const fetch = vi.fn();
    const checked = hostChecked({ id: 'bad', hosts: [/^www\.linkedin\.com$/] }, fetch);
    await expect(checked('https://www.linkedin.com/jobs')).rejects.toThrow(NeverReadError);
    // A policy, not a bug: still a ForeignHostError for callers that only know that one.
    await expect(checked('https://www.linkedin.com/jobs')).rejects.toThrow(ForeignHostError);
    expect(fetch).not.toHaveBeenCalled();
  });
});

function memoryCache(start: Record<string, string> = {}) {
  const items = new Map(Object.entries(start));
  const cache: RobotsCache = {
    get: vi.fn(async (host: string) => items.get(host)),
    put: vi.fn(async (host: string, rules: string) => {
      items.set(host, rules);
    }),
  };
  return { cache, items };
}
const JOBS = new URL('https://Boards.example.test/jobs/1');

describe('the robots.txt verdict (#370)', () => {
  it('obeys cached rules without a request', async () => {
    const { cache } = memoryCache({ 'boards.example.test': 'D /jobs' });
    const fetchRobots = vi.fn();
    await expect(robotsVerdict(JOBS, cache, fetchRobots)).resolves.toBe('disallowed');
    expect(fetchRobots).not.toHaveBeenCalled();
    const { cache: empty } = memoryCache({ 'boards.example.test': '' });
    await expect(robotsVerdict(JOBS, empty, fetchRobots)).resolves.toBe('allowed');
  });

  it('reads robots.txt on a miss, caches the rules that apply to us, and obeys them', async () => {
    const { cache, items } = memoryCache();
    const fetchRobots = vi.fn(async () => ({
      status: 200,
      text: 'User-agent: other\nDisallow: /\n\nUser-agent: *\nDisallow: /jobs',
    }));
    await expect(robotsVerdict(JOBS, cache, fetchRobots)).resolves.toBe('disallowed');
    expect(fetchRobots).toHaveBeenCalledWith('https://boards.example.test/robots.txt');
    expect(items.get('boards.example.test')).toBe('D /jobs');
  });

  it('caches "no rules" for a 4xx other than 429, and for redirects it could not follow', async () => {
    for (const status of [301, 302, 308, 401, 403, 404, 410]) {
      const { cache, items } = memoryCache();
      const verdict = await robotsVerdict(JOBS, cache, async () => ({ status, text: 'x' }));
      expect(verdict).toBe('allowed');
      expect(items.get('boards.example.test')).toBe('');
    }
  });

  it('answers not now for a 429, a 5xx, or no answer, and caches nothing', async () => {
    for (const answer of [
      async () => ({ status: 429, text: '' }),
      async () => ({ status: 500, text: '' }),
      async () => ({ status: 503, text: '' }),
      async () => {
        throw new RobotsUnreachable('ECONNRESET');
      },
    ]) {
      const { cache } = memoryCache();
      await expect(robotsVerdict(JOBS, cache, answer)).resolves.toBe('not_now');
      expect(cache.put).not.toHaveBeenCalled();
    }
  });

  it('fails the visit on any other error: a refused host or a bug is no "not now"', async () => {
    for (const error of [new ForeignHostError('no'), new TypeError('bug'), new Error('blocked')]) {
      const { cache } = memoryCache();
      await expect(
        robotsVerdict(JOBS, cache, async () => {
          throw error;
        }),
      ).rejects.toBe(error);
      expect(cache.put).not.toHaveBeenCalled();
    }
  });

  it('obeys rules too long to cache without caching them', async () => {
    const { cache } = memoryCache();
    const lines = Array.from({ length: 9_000 }, (_, i) => `Disallow: /p${i}/${'x'.repeat(10)}`);
    const text = `User-agent: *\nDisallow: /jobs\n${lines.join('\n')}`;
    expect(text.length).toBeGreaterThan(MAX_CACHED_RULES);
    await expect(robotsVerdict(JOBS, cache, async () => ({ status: 200, text }))).resolves.toBe(
      'disallowed',
    );
    expect(cache.put).not.toHaveBeenCalled();
  });

  it('skips a cache that throws at once, without a promise', async () => {
    const cache: RobotsCache = {
      get: () => {
        throw new Error('no client');
      },
      put: () => {
        throw new Error('no client');
      },
    };
    const verdict = await robotsVerdict(JOBS, cache, async () => ({ status: 200, text: '' }));
    expect(verdict).toBe('allowed');
  });

  it('reads robots.txt itself when the cache fails, and a failed cache write changes nothing', async () => {
    const cache: RobotsCache = {
      get: async () => {
        throw new Error('throttled');
      },
      put: async () => {
        throw new Error('throttled');
      },
    };
    const verdict = await robotsVerdict(JOBS, cache, async () => ({ status: 200, text: '' }));
    expect(verdict).toBe('allowed');
  });
});

describe('the robots.txt size limit (#370)', () => {
  // A file of exactly `size` bytes: the rules, a comment to pad it, then `tail`.
  const sized = (rules: string, tail: string, size: number) =>
    `${rules}# ${'x'.repeat(size - rules.length - tail.length - 3)}\n${tail}`;
  const STAR = 'User-agent: *\nDisallow: /jobs\n';
  const OURS = 'User-agent: JobDeputyBot\nDisallow: /jobs\n\n';

  it('reads nothing on a site whose robots.txt is over the limit, and caches that', async () => {
    for (const answer of [
      { status: 200, text: sized(STAR, 'Allow: /jobs/public-feed', MAX_ROBOTS_BYTES + 10) },
      { status: 200, text: `${OURS}User-agent: googlebot\n`, truncated: true },
    ]) {
      const { cache, items } = memoryCache();
      const page = new URL('https://boards.example.test/about');
      await expect(robotsVerdict(page, cache, async () => answer)).resolves.toBe('disallowed');
      expect(items.get('boards.example.test')).toBe('D /');
    }
  });

  it('reads a file of exactly the limit as it is', async () => {
    const text = sized(OURS, 'Disallow: /x', MAX_ROBOTS_BYTES);
    const { cache, items } = memoryCache();
    const about = new URL('https://boards.example.test/about');
    await expect(robotsVerdict(about, cache, async () => ({ status: 200, text }))).resolves.toBe(
      'allowed',
    );
    // A comment never ends a group: `Disallow: /x` is ours too.
    expect(items.get('boards.example.test')).toBe('D /jobs\nD /x');
  });

  it('never measures a file the caller read whole, whatever its characters re-encode to', async () => {
    const text = `${OURS}# ${'\uFFFD'.repeat(200_000)}`;
    const { cache, items } = memoryCache();
    const about = new URL('https://boards.example.test/about');
    const answer = { status: 200, text, truncated: false };
    await expect(robotsVerdict(about, cache, async () => answer)).resolves.toBe('allowed');
    expect(items.get('boards.example.test')).toBe('D /jobs');
  });

  it('reads a damaged cache entry as a miss', async () => {
    const { cache, items } = memoryCache({ 'boards.example.test': 'D /private\nD' });
    const fetchRobots = vi.fn(async () => ({
      status: 200,
      text: 'User-agent: *\nDisallow: /jobs',
    }));
    await expect(robotsVerdict(JOBS, cache, fetchRobots)).resolves.toBe('disallowed');
    expect(fetchRobots).toHaveBeenCalled();
    expect(items.get('boards.example.test')).toBe('D /jobs');
  });
});

describe('the switch script (#370)', () => {
  it('and so does the switches schema', () => {
    expect([...CATALOG_ADAPTER_IDS].sort()).toEqual(ADAPTERS.map((a) => a.id).sort());
  });

  it('knows exactly the adapters in the registry', () => {
    const script = readFileSync(
      new URL('../../../scripts/catalog-switch.sh', import.meta.url),
      'utf8',
    );
    const listed = /adapters="([a-z0-9 -]+)"/.exec(script)?.[1]?.split(' ');
    expect(listed?.sort()).toEqual(ADAPTERS.map((a) => a.id).sort());
    // #392: every adapter newer than the first five needs --every-stack-has-it to be written.
    const first = ['greenhouse', 'lever', 'ashby', 'workable', 'workday'];
    const newer = /new_adapters="([a-z0-9 -]+)"/.exec(script)?.[1]?.split(' ');
    expect(newer?.sort()).toEqual(
      ADAPTERS.map((a) => a.id)
        .filter((id) => !first.includes(id))
        .sort(),
    );
  });

  it('refuses to write the sitemap switch, on or off, before any call (#391)', () => {
    const script = new URL('../../../scripts/catalog-switch.sh', import.meta.url).pathname;
    for (const state of ['on', 'off']) {
      const result = spawnSync('bash', [script, 'jobdeputy-dev-iad', 'adapter', 'sitemap', state], {
        encoding: 'utf8',
        // No aws at all: the refusal comes first.
        env: { ...process.env, PATH: '/usr/bin:/bin' },
      });
      expect(result.status).toBe(1);
      expect(result.stdout).toContain('Refusing sitemap');
      expect(result.stdout).toContain('a rollback past it');
    }
  });

  it("checks exactly the switches' top-level fields (#374)", () => {
    const script = readFileSync(
      new URL('../../../scripts/catalog-switch.sh', import.meta.url),
      'utf8',
    );
    const list = /\(keys - \[([^\]]+)\]\) == \[\]/.exec(script)?.[1];
    const fields = [...(list ?? '').matchAll(/"(\w+)"/g)].map((m) => m[1]);
    expect(fields.sort()).toEqual(Object.keys(catalogSwitches.shape).sort());
  });
});

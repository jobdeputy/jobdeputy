import { CATALOG_OFF, type CatalogSwitches } from '@jobdeputy/shared';
import { MockAgent } from 'undici';
import { afterEach, describe, expect, it } from 'vitest';
import { catalogFetcher } from '../src/catalog-visit-worker.js';
import { heldHostCheck } from '../src/crawl-worker.js';
import { createFetcher, type FetchError, RefusedHostError } from '../src/fetch/fetcher.js';

/**
 * The real fetcher, on a mock network that answers only the hosts a test names (no request
 * leaves the machine): a hop to a host that is held (#498, Workday until #503) or that another
 * adapter owns (#572) is refused before it is requested.
 */
const SITE = 'https://jobs.example.com';
const WORKDAY = 'https://acme.wd5.myworkdayjobs.com';
const HTML = { 'content-type': 'text/html; charset=utf-8' };
const PAGE = '<html><body><h1>Open roles</h1></body></html>';

const agents: MockAgent[] = [];
afterEach(async () => {
  await Promise.all(agents.splice(0).map((a) => a.close()));
});

/** A mock network; `requested` lists every request that went out, by host. */
function network() {
  const agent = new MockAgent();
  agents.push(agent);
  agent.disableNetConnect();
  const requested: string[] = [];
  const beforeRequest = async (url: URL) => {
    requested.push(url.hostname);
  };
  return { agent, requested, beforeRequest };
}

async function failureOf(promise: Promise<unknown>): Promise<unknown> {
  return promise.then(
    () => undefined,
    (e: unknown) => e,
  );
}

describe('a catalog visit never requests a host another adapter owns (#572)', () => {
  const TARGETS = [
    `${WORKDAY}/External`,
    'https://wd3.myworkdaysite.com/recruiting/acme/External',
    'https://boards.greenhouse.io/acme',
    'https://jobs.lever.co/acme',
  ];

  it.each(TARGETS)('refuses a redirect from an ordinary site to %s', async (target) => {
    const { agent, requested, beforeRequest } = network();
    agent
      .get(SITE)
      .intercept({ path: '/careers' })
      .reply(302, '', { headers: { location: target } });
    const fetcher = catalogFetcher(
      { adapter: 'sitemap', beforeRequest, allows: async () => {} },
      { dispatcher: agent },
    );
    expect(await failureOf(fetcher.fetch(`${SITE}/careers`))).toBeInstanceOf(RefusedHostError);
    expect(requested).toEqual(['jobs.example.com']);
  });

  it('refuses a robots.txt redirected to a Workday host, with no request there', async () => {
    const { agent, requested, beforeRequest } = network();
    agent
      .get(SITE)
      .intercept({ path: '/robots.txt' })
      .reply(301, '', { headers: { location: `${WORKDAY}/robots.txt` } });
    const fetcher = catalogFetcher(
      { adapter: 'sitemap', beforeRequest, allows: async () => {} },
      { dispatcher: agent },
    );
    expect(await failureOf(fetcher.fetchRobots(`${SITE}/robots.txt`))).toBeInstanceOf(
      RefusedHostError,
    );
    expect(requested).toEqual(['jobs.example.com']);
  });

  it('refuses a platform adapter’s redirect to another platform’s host', async () => {
    const { agent, requested, beforeRequest } = network();
    agent
      .get('https://boards-api.greenhouse.io')
      .intercept({ path: '/v1/boards/acme/jobs' })
      .reply(302, '', { headers: { location: `${WORKDAY}/External` } });
    const fetcher = catalogFetcher(
      { adapter: 'greenhouse', beforeRequest, allows: async () => {} },
      { dispatcher: agent },
    );
    const failure = await failureOf(
      fetcher.fetch('https://boards-api.greenhouse.io/v1/boards/acme/jobs'),
    );
    expect(failure).toBeInstanceOf(RefusedHostError);
    expect(requested).toEqual(['boards-api.greenhouse.io']);
  });

  it('follows a redirect within the reading adapter’s own hosts', async () => {
    const { agent, requested, beforeRequest } = network();
    const workday = agent.get(WORKDAY);
    workday
      .intercept({ path: '/External' })
      .reply(302, '', { headers: { location: `${WORKDAY}/en-US/External` } });
    workday.intercept({ path: '/en-US/External' }).reply(200, PAGE, { headers: HTML });
    const fetcher = catalogFetcher(
      { adapter: 'workday', beforeRequest, allows: async () => {} },
      { dispatcher: agent },
    );
    await expect(fetcher.fetch(`${WORKDAY}/External`)).resolves.toMatchObject({
      url: `${WORKDAY}/en-US/External`,
    });
    expect(requested).toEqual(['acme.wd5.myworkdayjobs.com', 'acme.wd5.myworkdayjobs.com']);
  });

  it('still follows a redirect between ordinary hosts', async () => {
    const { agent, requested, beforeRequest } = network();
    agent
      .get(SITE)
      .intercept({ path: '/careers' })
      .reply(302, '', { headers: { location: 'https://careers.example.org/jobs' } });
    agent
      .get('https://careers.example.org')
      .intercept({ path: '/jobs' })
      .reply(200, PAGE, { headers: HTML });
    const fetcher = catalogFetcher(
      { adapter: 'sitemap', beforeRequest, allows: async () => {} },
      { dispatcher: agent },
    );
    await expect(fetcher.fetch(`${SITE}/careers`)).resolves.toMatchObject({
      url: 'https://careers.example.org/jobs',
    });
    expect(requested).toEqual(['jobs.example.com', 'careers.example.org']);
  });
});

describe('a person’s crawl holds Workday until its adapter is on (#498, #503)', () => {
  const ON: CatalogSwitches = {
    ...CATALOG_OFF,
    enabled: true,
    adapters: { workday: { enabled: true } },
  };

  /** The crawl's fetcher, as the crawl worker makes it: the hold asked before every hop. */
  function crawlFetcher(switches: (() => Promise<CatalogSwitches>) | undefined) {
    const net = network();
    const hold = heldHostCheck(switches ? { switches } : undefined);
    const site = net.agent.get(SITE);
    site.intercept({ path: '/robots.txt' }).reply(404, '');
    site
      .intercept({ path: '/careers' })
      .reply(302, '', { headers: { location: `${WORKDAY}/External` } });
    const workday = net.agent.get(WORKDAY);
    workday.intercept({ path: '/robots.txt' }).reply(404, '');
    workday.intercept({ path: '/External' }).reply(200, PAGE, { headers: HTML });
    const fetcher = createFetcher({
      dispatcher: net.agent,
      beforeRequest: net.beforeRequest,
      beforeHop: (url) => hold(url.hostname),
    });
    return { ...net, fetcher };
  }

  it.each([
    ['off', async () => ({ ...ON, adapters: {} })],
    [
      'unreadable',
      async (): Promise<CatalogSwitches> => {
        throw new Error('SSM is not answering');
      },
    ],
    ['missing', undefined],
  ] as const)(
    'refuses the redirect hop to Workday before it goes out (switches %s)',
    async (_why, switches) => {
      const { fetcher, requested } = crawlFetcher(switches);
      const failure = await failureOf(fetcher.fetch(`${SITE}/careers`));
      expect(failure).toBeInstanceOf(RefusedHostError);
      expect((failure as FetchError).code).toBe('unsafe_redirect');
      // The site's robots.txt and page only: nothing to Workday, its robots.txt included.
      expect(requested).toEqual(['jobs.example.com', 'jobs.example.com']);
    },
  );

  it('follows it once the Workday adapter is on', async () => {
    const { fetcher, requested } = crawlFetcher(async () => ON);
    await expect(fetcher.fetch(`${SITE}/careers`)).resolves.toMatchObject({
      url: `${WORKDAY}/External`,
    });
    expect(requested).toContain('acme.wd5.myworkdayjobs.com');
  });
});

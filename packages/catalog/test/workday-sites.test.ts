import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  type BoardCandidate,
  candidateOf,
  robotsRules,
  WORKDAY_SITES_LIMITS,
  workdayLookalikes,
  workdaySeedHosts,
  workdaySitesFromRobots,
  workdaySitesOrder,
  workdayTenantHost,
} from '../src/index.js';

describe('the order a run asks the hosts in (#388, review round 2)', () => {
  const NOW = new Date('2026-12-10T00:00:00.000Z');
  const ago = (days: number) => new Date(NOW.getTime() - days * 86_400_000).toISOString();
  const h = (t: string, dc: string) => `${t}.${dc}.myworkdayjobs.com`;

  it('never read first, data centres taking turns; then the longest unread; none read within 7 days', () => {
    const hosts = [
      h('a1', 'wd5'),
      h('a2', 'wd5'),
      h('b1', 'wd1'),
      h('c', 'wd5'),
      h('d', 'wd1'),
      h('e', 'wd3'),
    ];
    const checked = new Map([
      [h('c', 'wd5'), { checkedAt: ago(8) }],
      [h('d', 'wd1'), { checkedAt: ago(20) }],
      [h('e', 'wd3'), { checkedAt: ago(2) }],
    ]);
    expect(workdaySitesOrder(hosts, checked, NOW)).toEqual({
      due: [h('a1', 'wd5'), h('b1', 'wd1'), h('a2', 'wd5'), h('d', 'wd1'), h('c', 'wd5')],
      recent: [h('e', 'wd3')],
    });
  });

  it('a date it cannot read counts as the oldest', () => {
    const hosts = [h('x', 'wd5'), h('y', 'wd5')];
    const checked = new Map([
      [h('x', 'wd5'), { checkedAt: ago(9) }],
      [h('y', 'wd5'), { checkedAt: 'not a date' }],
    ]);
    expect(workdaySitesOrder(hosts, checked, NOW).due).toEqual([h('y', 'wd5'), h('x', 'wd5')]);
  });

  it('round 3: among hosts never read, those never tried come first, then the ones refused longest ago', () => {
    const hosts = [h('r1', 'wd5'), h('r2', 'wd5'), h('n', 'wd5'), h('old', 'wd5')];
    const memory = new Map([
      [h('r1', 'wd5'), { refusedAt: ago(1) }],
      [h('r2', 'wd5'), { refusedAt: ago(3) }],
      // Read 10 days ago and refused since: due again, among the hosts read.
      [h('old', 'wd5'), { checkedAt: ago(10), refusedAt: ago(1) }],
    ]);
    expect(workdaySitesOrder(hosts, memory, NOW)).toEqual({
      due: [h('n', 'wd5'), h('r2', 'wd5'), h('r1', 'wd5'), h('old', 'wd5')],
      recent: [],
    });
  });
});

/**
 * #388: a Workday company's other public sites, from the `Sitemap:` lines of its own
 * robots.txt. The fixture is a real tenant's robots.txt in shape, trimmed by hand, with every
 * name replaced (`acme`).
 */
const HOST = 'acme.wd12.myworkdayjobs.com';
const ROBOTS = readFileSync(new URL('./fixtures/workday-robots.txt', import.meta.url), 'utf8');
const sites = (text: string, max?: number) =>
  workdaySitesFromRobots(HOST, text, robotsRules(text), max);
const keys = (found: { sites: BoardCandidate[] }) => found.sites.map((s) => s.boardKey);
const board = (url: string) => candidateOf(url) as BoardCandidate;

describe('the sites a Workday robots.txt names (#388)', () => {
  it('reads one site per Sitemap line, as the import’s candidates on the same host', () => {
    const found = sites(ROBOTS);
    expect(keys(found)).toEqual([
      'workday:acme.wd12.myworkdayjobs.com/external_career_site',
      'workday:acme.wd12.myworkdayjobs.com/acme_newgradroles',
      'workday:acme.wd12.myworkdayjobs.com/acme_internships',
      'workday:acme.wd12.myworkdayjobs.com/acme_research',
      'workday:acme.wd12.myworkdayjobs.com/subsidiary',
    ]);
    expect(found.sitemaps).toBe(5);
    expect(Object.values(found.dropped).every((n) => n === 0)).toBe(true);
    // The same candidate as the board's own address in a list: one path to the catalog.
    expect(found.sites[0]).toEqual(board(`https://${HOST}/External_Career_Site`));
    for (const site of found.sites) {
      expect(site.adapter).toBe('workday');
      expect(site.lane).toBe(HOST);
      expect(site.ref).toMatchObject({ ats: 'workday', host: HOST, tenant: 'acme' });
    }
  });

  it('takes a site after a locale, and the file name in any case', () => {
    const found = sites(
      [
        `Sitemap: https://${HOST}/en-US/Careers/siteMap.xml`,
        `sitemap:https://${HOST}/Other/sitemap.XML`,
      ].join('\n'),
    );
    expect(keys(found)).toEqual([
      'workday:acme.wd12.myworkdayjobs.com/careers',
      'workday:acme.wd12.myworkdayjobs.com/other',
    ]);
  });

  it('takes only this very host: another tenant, a look-alike host, http, a port or a login are not this company’s', () => {
    const found = sites(
      [
        'Sitemap: https://other.wd12.myworkdayjobs.com/External/siteMap.xml',
        `Sitemap: https://${HOST}.evil.example/External/siteMap.xml`,
        `Sitemap: https://evil.example/${HOST}/External/siteMap.xml`,
        `Sitemap: https://x${HOST}/External/siteMap.xml`,
        `Sitemap: http://${HOST}/External/siteMap.xml`,
        `Sitemap: https://${HOST}:8443/External/siteMap.xml`,
        `Sitemap: https://user:pw@${HOST}/External/siteMap.xml`,
      ].join('\n'),
    );
    expect(found.sites).toEqual([]);
    expect(found.dropped.other_host).toBe(7);
  });

  it('takes nothing that is not a site’s sitemap', () => {
    const found = sites(
      [
        `Sitemap: https://${HOST}/siteMap.xml`,
        `Sitemap: https://${HOST}/External/jobs.xml`,
        `Sitemap: https://${HOST}/External/more/siteMap.xml`,
        `Sitemap: https://${HOST}/External/siteMap.xml?page=2`,
        `Sitemap: https://${HOST}/wday/siteMap.xml`,
        `Sitemap: https://${HOST}/bad%ZZ/siteMap.xml`,
        `Sitemap: https://${HOST}/has space/siteMap.xml`,
        'Sitemap: not a url',
        `Disallow: https://${HOST}/Ignored/siteMap.xml`,
      ].join('\n'),
    );
    expect(found.sites).toEqual([]);
    expect(found.dropped.not_a_site).toBe(6);
    // The `Disallow:` line is no sitemap, and a value with a space is no `Sitemap:` line at all.
    expect(found.sitemaps).toBe(6);
  });

  it('counts a site named twice once', () => {
    const found = sites(
      [
        `Sitemap: https://${HOST}/External/siteMap.xml`,
        `Sitemap: https://${HOST}/en-US/external/siteMap.xml`,
      ].join('\n'),
    );
    expect(keys(found)).toEqual(['workday:acme.wd12.myworkdayjobs.com/external']);
    expect(found.dropped.duplicate).toBe(1);
  });

  it('obeys robots.txt: a site whose page or list it disallows to us is not taken', () => {
    const text = [
      `Sitemap: https://${HOST}/External/siteMap.xml`,
      `Sitemap: https://${HOST}/Private/siteMap.xml`,
      `Sitemap: https://${HOST}/NoList/siteMap.xml`,
      'User-agent: *',
      'Disallow: /Private/',
      'Disallow: /wday/cxs/acme/NoList/',
    ].join('\n');
    const found = sites(text);
    expect(keys(found)).toEqual(['workday:acme.wd12.myworkdayjobs.com/external']);
    expect(found.dropped.robots).toBe(2);
  });

  it('takes no site when robots.txt shuts us out, however many it lists', () => {
    const shut = `${ROBOTS}\nUser-agent: JobDeputyBot\nDisallow: /\n`;
    const found = sites(shut);
    expect(found.sites).toEqual([]);
    expect(found.dropped.robots).toBe(5);
  });

  it('brings at most the host’s cap, and reads at most the first lines', () => {
    const many = Array.from(
      { length: 80 },
      (_, i) => `Sitemap: https://${HOST}/Site${i}/siteMap.xml`,
    ).join('\n');
    const found = sites(many);
    expect(found.sites).toHaveLength(WORKDAY_SITES_LIMITS.sitesPerHost);
    expect(found.sitemaps).toBe(WORKDAY_SITES_LIMITS.sitemapLines);
    expect(found.dropped.over_cap).toBe(
      WORKDAY_SITES_LIMITS.sitemapLines - WORKDAY_SITES_LIMITS.sitesPerHost,
    );
    expect(sites(many, 2).sites).toHaveLength(2);
  });

  it('gives the same answer every time (a run can be repeated)', () => {
    expect(sites(ROBOTS)).toEqual(sites(ROBOTS));
  });
});

describe('which Workday hosts may be read for their sites (#388)', () => {
  const A = 'acme.wd5.myworkdayjobs.com';
  const B = 'beta.wd1.myworkdayjobs.com';
  const C = 'corp.wd3.myworkdayjobs.com';

  it('names the tenant host of a Workday key, and none for the shared host or another platform', () => {
    expect(workdayTenantHost(`workday:${A}/external`)).toBe(A);
    expect(workdayTenantHost('workday:wd5.myworkdaysite.com/acme/external')).toBeUndefined();
    expect(workdayTenantHost('greenhouse:acme')).toBeUndefined();
    expect(workdayTenantHost('workday:evil.example/external')).toBeUndefined();
  });

  it('reads the hosts of the list’s and the catalog’s new and ok Workday boards, once each, sorted', () => {
    const seeds = workdaySeedHosts(
      [
        board(`https://${C}/External`),
        board(`https://${C}/Other`),
        board('https://job-boards.greenhouse.io/acme'),
        // The shared host names no company by its host.
        board('https://wd5.myworkdaysite.com/recruiting/acme/External'),
      ],
      [
        { boardKey: `workday:${B}/external`, status: 'ok' },
        { boardKey: `workday:${A}/careers`, status: 'new' },
        { boardKey: 'greenhouse:acme', status: 'ok' },
        { boardKey: 'LANE#acme.wd5.myworkdayjobs.com' },
      ],
    );
    expect(seeds.hosts).toEqual([A, B, C]);
    expect(seeds.skipped).toEqual({ host_held: 0, never_read: 0 });
  });

  it.each(['opted_out', 'paused', 'removed', 'blocked', 'failing'])(
    'reads nothing on a host where the catalog holds a %s board, whatever the list says',
    (status) => {
      const seeds = workdaySeedHosts(
        [board(`https://${A}/External`)],
        [
          { boardKey: `workday:${A}/careers`, status: 'ok' },
          // An opt-out written for a board the catalog did not hold: no lane, its key only.
          { boardKey: `workday:${A}/other`, status },
        ],
      );
      expect(seeds.hosts).toEqual([]);
      expect(seeds.skipped.host_held).toBe(1);
    },
  );

  it('a held board elsewhere does not close another host', () => {
    const seeds = workdaySeedHosts(
      [board(`https://${A}/External`)],
      [{ boardKey: `workday:${B}/external`, status: 'opted_out' }],
    );
    expect(seeds.hosts).toEqual([A]);
  });
});

describe('review round 1 (#388)', () => {
  const many = (n: number) =>
    Array.from({ length: n }, (_, i) => `Sitemap: https://${HOST}/Site${i}/siteMap.xml`).join('\n');
  const key = (i: number) => `workday:${HOST}/site${i}`;

  it('a site the catalog holds is its own drop, outside the host’s cap: the next run finds the rest', () => {
    const text = many(15);
    const first = workdaySitesFromRobots(HOST, text, robotsRules(text));
    expect(first.sites).toHaveLength(10);
    const held = new Set(keys(first));
    const second = workdaySitesFromRobots(HOST, text, robotsRules(text), undefined, (k) =>
      held.has(k),
    );
    expect(keys(second)).toEqual([10, 11, 12, 13, 14].map(key));
    expect(second.dropped.held).toBe(10);
    expect(second.dropped.over_cap).toBe(0);
  });

  it('reads a Sitemap line with a trailing comment, as the robots.txt parser reads every line', () => {
    const text = [
      `Sitemap: https://${HOST}/External/siteMap.xml # the main site`,
      `Sitemap: https://${HOST}/Other/siteMap.xml#no space`,
    ].join('\n');
    expect(keys(sites(text))).toEqual([`workday:${HOST}/external`, `workday:${HOST}/other`]);
  });

  it('an opt-out on Workday’s shared host closes the tenant’s own host, on every data centre', () => {
    const seeds = workdaySeedHosts(
      [
        board('https://acme.wd5.myworkdayjobs.com/External'),
        board('https://acme.wd1.myworkdayjobs.com/Careers'),
        board('https://beta.wd5.myworkdayjobs.com/External'),
      ],
      [{ boardKey: 'workday:wd5.myworkdaysite.com/acme/external', status: 'opted_out' }],
    );
    expect(seeds.hosts).toEqual(['beta.wd5.myworkdayjobs.com']);
    expect(seeds.skipped.host_held).toBe(2);
  });

  it('a held board in another status closes the same tenant on another data centre', () => {
    const seeds = workdaySeedHosts(
      [board('https://acme.wd1.myworkdayjobs.com/External')],
      [{ boardKey: 'workday:acme.wd5.myworkdayjobs.com/external', status: 'paused' }],
    );
    expect(seeds.hosts).toEqual([]);
  });

  it('names the unreadable rows that look like Workday keys (an opt-out typed in mixed case)', () => {
    expect(
      workdayLookalikes([
        'Workday:acme.wd5.myworkdayjobs.com/External',
        'workday:ACME.wd5.myworkdayjobs.com/external',
        ' workday:acme.wd5.myworkdayjobs.com/x',
        'greenhouse:Acme',
        'something.MyWorkdayJobs.com',
      ]),
    ).toEqual([
      'Workday:acme.wd5.myworkdayjobs.com/External',
      'workday:ACME.wd5.myworkdayjobs.com/external',
      ' workday:acme.wd5.myworkdayjobs.com/x',
      'something.MyWorkdayJobs.com',
    ]);
  });
});

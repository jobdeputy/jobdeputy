import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  BRIDGE_SITES,
  WORKDAY_BRIDGE,
  WORKDAY_TENANT_HOST,
  workdayBoardOf,
} from '@jobdeputy/shared/bridges';
import { ABROAD_SITES, EMPLOYER_SITES } from '@jobdeputy/shared/employer-sites';
import { describe, expect, it } from 'vitest';
import { boardFromUrl, WORKDAY_HOST } from '../src/boards.js';
import { isNeverRead } from '../src/never-read.js';
import { ADAPTERS } from '../src/registry.js';
import { linkTarget, PASTE_HELD_ADAPTERS } from '../src/resolve.js';

/**
 * #498: a bridged site is one JobDeputy may not read. Its link is built for the person's browser
 * only: no server or worker code requests it. These checks keep it so.
 */
const REPO = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');

/** Source files under a folder (tests, builds and dependencies left out). */
function sources(dir: string): string[] {
  return readdirSync(join(REPO, dir), { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (['node_modules', 'test', 'dist', 'cdk.out', 'e2e', 'eval'].includes(entry.name)) {
        return [];
      }
      return sources(path);
    }
    return /\.(tsx?|txt|json)$/.test(entry.name) && !entry.name.endsWith('.d.ts') ? [path] : [];
  });
}

const read = (path: string) => readFileSync(join(REPO, path), 'utf8');

/** Code that runs on our servers, or tells them what to read. */
const SERVER = [
  'apps/api/src',
  'apps/worker/src',
  'apps/worker/scripts',
  'packages/catalog/src',
  'packages/catalog/scripts',
  'packages/db/src',
  'packages/llm/src',
  'infra/lib',
  'infra/bin',
];
const serverSources = () => SERVER.flatMap((dir) => sources(dir));

/** Where the bridges may be imported: the web app, and the MCP server's answers. */
const MAY_IMPORT = (path: string) =>
  path.startsWith('apps/web/src/') ||
  path === 'apps/api/src/mcp.ts' ||
  // #634: which large employers may be linked to (it asks the catalog's own table, no site).
  path === 'apps/api/src/employer-links.ts' ||
  // Its lists: the type only.
  path === 'packages/shared/src/workday-employers.ts' ||
  path === 'packages/shared/src/employer-sites.ts' ||
  // #558: which of them each country gets (the type only; no list of its own).
  path === 'packages/shared/src/employer-countries.ts';

const BRIDGE_IMPORT =
  /from\s+['"](?:@jobdeputy\/shared\/bridges|[./]+(?:shared\/src\/)?bridges\.js)['"]/;

/** The bridges whose sites' terms forbid reading them (Amazon's). */
const NEVER_READ = BRIDGE_SITES.filter((site) => site.gate === 'never_read');
/** The bridges waiting on a catalog adapter's permission (Workday's employer links, #503). */
const GATED = [...BRIDGE_SITES, WORKDAY_BRIDGE].flatMap((bridge) =>
  typeof bridge.gate === 'string'
    ? []
    : [
        {
          id: bridge.id,
          adapter: bridge.gate.adapter,
          hosts: 'hosts' in bridge ? bridge.hosts : [bridge.host],
        },
      ],
);

describe('never-read bridge hosts are never fetched by our servers (#498)', () => {
  // Each never-read site's host and its unshown fallback's (amazon.jobs).
  const hosts = NEVER_READ.flatMap((site) => [
    site.host,
    ...(site.fallback ? [site.fallback.host] : []),
  ]);
  /** The host and the site's own domain under it (`amazon.jobs` for `www.amazon.jobs`). */
  const names = hosts.flatMap((host) => [host, host.replace(/^www\./, '')]);

  it('has never-read bridges to check (Amazon)', () => {
    expect(NEVER_READ.map((site) => site.id)).toEqual(['amazon']);
  });

  it('names no never-read bridge host in server or worker code (the never-read list aside)', () => {
    // The never-read list names them to refuse them, before any request.
    const REFUSES = 'packages/catalog/src/never-read.ts';
    const hits = serverSources().filter(
      (path) => path !== REFUSES && names.some((name) => read(path).includes(name)),
    );
    expect(hits).toEqual([]);
  });

  it('puts every never-read bridge host and fallback host on the never-read list (#498)', () => {
    // So no path reads them: a person's pasted link, find_jobs, a redirect, any adapter.
    for (const host of names) expect(isNeverRead(host), host).toBe(true);
    // Their subdomains too, and the bare domains.
    expect(isNeverRead('www.atoz.amazon')).toBe(true);
    expect(isNeverRead('amazon.jobs')).toBe(true);
  });

  it('lets no adapter reach a never-read bridge host', () => {
    // The sitemap adapter takes any host but the never-read ones (an employer's own site), so
    // it refuses the bridge hosts through the never-read list.
    for (const adapter of ADAPTERS) {
      for (const host of names) {
        expect(
          adapter.hosts.some((pattern) => pattern.test(host)),
          `${adapter.id} ${host}`,
        ).toBe(false);
      }
    }
  });
});

describe('link-only bridge hosts are never named in server or worker code (#636)', () => {
  const hosts = BRIDGE_SITES.filter((site) => site.gate === 'link_only').map((site) => site.host);

  it('has them to check', () => {
    expect(hosts).toContain('jobs.apple.com');
    expect(hosts).toHaveLength(7);
  });

  it.each(hosts.filter((host) => host !== 'www.google.com'))('%s', (host) => {
    expect(serverSources().filter((path) => read(path).includes(host))).toEqual([]);
  });

  it('www.google.com: its careers pages', () => {
    expect(
      serverSources().filter((path) => read(path).includes('google.com/about/careers')),
    ).toEqual([]);
  });

  it('are owned by no adapter of a hiring platform', () => {
    // The sitemap reader takes any employer's own site, but only one the maintainer reviewed.
    for (const adapter of ADAPTERS.filter((a) => a.id !== 'sitemap')) {
      for (const host of hosts) {
        expect(
          adapter.hosts.some((pattern) => pattern.test(host)),
          `${adapter.id} ${host}`,
        ).toBe(false);
      }
    }
  });
});

describe('large employers’ own sites are never named in server or worker code (#653, #558)', () => {
  // #558: and their addresses for other countries, such as the UK's.
  const urls = [...EMPLOYER_SITES, ...ABROAD_SITES].flatMap((employer) => [
    ...('url' in employer ? [employer.url] : []),
    ...Object.values(employer.abroad ?? {}).map((site) => site.url),
  ]);
  const hosts = [...new Set(urls.map((url) => new URL(url).host))];

  it.each(hosts)('%s', (host) => {
    expect(serverSources().filter((path) => read(path).includes(host))).toEqual([]);
  });
});

describe('bridges waiting on an adapter (#498 part 2: Workday, #503)', () => {
  it('has gated bridges to check (Workday)', () => {
    expect(GATED.map((bridge) => bridge.id)).toEqual(['workday']);
  });

  it('gates each on an adapter that exists and owns every host the bridge links to', () => {
    for (const bridge of GATED) {
      const adapter = ADAPTERS.find((a) => a.id === bridge.adapter);
      expect(adapter, bridge.id).toBeDefined();
      for (const host of [...bridge.hosts, 'nvidia.wd5.myworkdayjobs.com']) {
        expect(
          adapter?.hosts.some((pattern) => pattern.test(host)),
          `${bridge.adapter} ${host}`,
        ).toBe(true);
        // Not never-read: the adapter reads it once its permission comes through.
        expect(isNeverRead(host), host).toBe(false);
      }
    }
  });

  it('holds a pasted link on each gated adapter while it is off (the same switch)', () => {
    for (const bridge of GATED) expect(PASTE_HELD_ADAPTERS).toContain(bridge.adapter);
    for (const link of [
      'https://nvidia.wd5.myworkdayjobs.com/NVIDIAExternalCareerSite',
      'https://wd3.myworkdaysite.com/recruiting/acme/External/job/Remote/Engineer_R1',
    ]) {
      const target = linkTarget(new URL(link));
      expect(target !== undefined && target !== 'never_read' && target.adapter.id).toBe('workday');
    }
  });

  it('reads a Workday link as the catalog does (host, tenant, site; the site’s case kept)', () => {
    expect(WORKDAY_TENANT_HOST.source).toBe(WORKDAY_HOST.source);
    for (const link of [
      'https://nvidia.wd5.myworkdayjobs.com/NVIDIAExternalCareerSite',
      'https://nvidia.wd5.myworkdayjobs.com/en-US/NVIDIAExternalCareerSite/job/US-CA-Santa-Clara/Engineer_JR1',
      'https://Acme.WD1.myworkdayjobs.com/External/job/x',
      'https://wd3.myworkdaysite.com/recruiting/acme/External',
      'https://wd3.myworkdaysite.com/fr-FR/recruiting/Acme/Careers/job/Paris/Dev_R2',
      'https://acme.wd5.myworkdayjobs.com/wday/cxs/acme/External/jobs',
      'https://acme.wd5.myworkdayjobs.com/',
      'https://wd3.myworkdaysite.com/recruiting/acme',
      'https://boards.greenhouse.io/acme',
    ]) {
      const ours = workdayBoardOf(link);
      const board = boardFromUrl(new URL(link));
      const theirs =
        board?.ats === 'workday'
          ? { host: board.host, tenant: board.tenant, site: board.site }
          : undefined;
      expect(ours, link).toEqual(theirs);
    }
  });

  /**
   * The server and worker files that name a Workday host today, all to read or route Workday
   * through its adapter (never a bridge's search). A new one fails here: a bridge host is named
   * on purpose, never by accident.
   */
  const NAMES_WORKDAY = [
    'apps/worker/scripts/catalog-seed-dev.txt',
    'apps/worker/src/catalog-probe.ts',
    'apps/worker/src/lists/pick-companies.ts',
    'packages/catalog/src/boards.ts',
    'packages/catalog/src/brought.ts',
    'packages/catalog/src/job.ts',
    // #571: the hosts the sitemap adapter leaves to their own adapter.
    'packages/catalog/src/owned-hosts.ts',
    'packages/catalog/src/workday-sites.ts',
  ];

  it('names a Workday host only in the files that do so today', () => {
    const hits = serverSources().filter((path) =>
      ['myworkdayjobs', 'myworkdaysite'].some((name) => read(path).includes(name)),
    );
    expect(hits.filter((path) => !NAMES_WORKDAY.includes(path))).toEqual([]);
    // And the check finds them (it is not vacuous).
    expect(hits).toContain('packages/catalog/src/boards.ts');
  });
});

describe('the bridges module (#498)', () => {
  it('is imported only in the web app and the MCP server', () => {
    const importers = ['apps', 'packages', 'infra/lib', 'infra/bin']
      .flatMap((dir) => sources(dir))
      .filter((path) => /\.tsx?$/.test(path) && BRIDGE_IMPORT.test(read(path)));
    expect(importers.filter((path) => !MAY_IMPORT(path))).toEqual([]);
    // And they are imported there (the check above is not vacuous).
    expect(importers).toContain('apps/api/src/mcp.ts');
    expect(importers.some((path) => path.startsWith('apps/web/src/'))).toBe(true);
  });

  it('is kept out of the shared package’s main entry (only its own path)', () => {
    expect(read('packages/shared/src/index.ts')).not.toMatch(
      /bridges|workday-employers|employer-sites/,
    );
  });

  it('gives the large employers’ lists to the API only, never to the web app’s bundle (#634)', () => {
    const importers = ['apps', 'packages']
      .flatMap((dir) => sources(dir))
      .filter(
        (path) =>
          /\.tsx?$/.test(path) &&
          /from\s+['"][^'"]*(?:workday-employers|employer-sites)/.test(read(path)),
      );
    expect(importers).toEqual(['apps/api/src/employer-links.ts']);
  });
});

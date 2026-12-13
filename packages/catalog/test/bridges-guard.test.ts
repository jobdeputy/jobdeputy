import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BRIDGE_SITES } from '@jobdeputy/shared/bridges';
import { describe, expect, it } from 'vitest';
import { isNeverRead } from '../src/never-read.js';
import { ADAPTERS } from '../src/registry.js';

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

/** Where the bridges may be imported: the web app, and the MCP server's answers. */
const MAY_IMPORT = (path: string) =>
  path.startsWith('apps/web/src/') || path === 'apps/api/src/mcp.ts';

const BRIDGE_IMPORT =
  /from\s+['"](?:@jobdeputy\/shared\/bridges|[./]+(?:shared\/src\/)?bridges\.js)['"]/;

describe('bridge hosts are never fetched by our servers (#498)', () => {
  // Each site's host and its unshown fallback's (amazon.jobs).
  const hosts = BRIDGE_SITES.flatMap((site) => [
    site.host,
    ...(site.fallback ? [site.fallback.host] : []),
  ]);
  /** The host and the site's own domain under it (`amazon.jobs` for `www.amazon.jobs`). */
  const names = hosts.flatMap((host) => [host, host.replace(/^www\./, '')]);

  it('names no bridge host in server or worker code (the never-read list aside)', () => {
    // The never-read list names them to refuse them, before any request.
    const REFUSES = 'packages/catalog/src/never-read.ts';
    const hits = SERVER.flatMap((dir) => sources(dir)).filter(
      (path) => path !== REFUSES && names.some((name) => read(path).includes(name)),
    );
    expect(hits).toEqual([]);
  });

  it('imports the bridges only in the web app and the MCP server', () => {
    const importers = ['apps', 'packages', 'infra/lib', 'infra/bin']
      .flatMap((dir) => sources(dir))
      .filter((path) => /\.tsx?$/.test(path) && BRIDGE_IMPORT.test(read(path)));
    expect(importers.filter((path) => !MAY_IMPORT(path))).toEqual([]);
    // And they are imported there (the check above is not vacuous).
    expect(importers).toContain('apps/api/src/mcp.ts');
    expect(importers.some((path) => path.startsWith('apps/web/src/'))).toBe(true);
  });

  it('keeps the bridges out of the shared package’s main entry (only its own path)', () => {
    expect(read('packages/shared/src/index.ts')).not.toMatch(/bridges/);
  });

  it('puts every bridge host and fallback host on the never-read list (#498)', () => {
    // So no path reads them: a person's pasted link, find_jobs, a redirect, any adapter.
    for (const host of names) expect(isNeverRead(host), host).toBe(true);
    // Their subdomains too, and the bare domains.
    expect(isNeverRead('www.atoz.amazon')).toBe(true);
    expect(isNeverRead('amazon.jobs')).toBe(true);
  });

  it('lets no adapter reach a bridge host', () => {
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

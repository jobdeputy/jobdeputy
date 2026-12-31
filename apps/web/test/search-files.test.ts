import { WEB_SIGN_IN_CALLBACK_PATH } from '@jobdeputy/shared/auth';
import { APP_ONLY_PATHS } from '@jobdeputy/shared/web-paths';
import { describe, expect, it } from 'vitest';
import { robotsTxt, searchFiles, sitemapXml } from '../search-files.ts';
import { CONSENT_PAGE_PATH, PAGES } from '../src/components/app-shell.tsx';
import { PUBLIC_PATHS } from '../src/components/public/public-paths.ts';

const disallowed = (path: string) => APP_ONLY_PATHS.some((prefix) => path.startsWith(prefix));

describe('robots.txt (#604)', () => {
  it('keeps crawlers out of every page of the signed-in app', () => {
    const appPaths = [
      ...PAGES.map((page) => page.path),
      CONSENT_PAGE_PATH,
      WEB_SIGN_IN_CALLBACK_PATH,
    ];
    expect(appPaths.filter((path) => !disallowed(path))).toEqual([]);
    // #1245: the Dashboard's address before, too.
    expect(disallowed('/today')).toBe(true);
    for (const path of APP_ONLY_PATHS) expect(robotsTxt()).toContain(`\nDisallow: ${path}\n`);
  });

  it('leaves open the landing, every public page, and the files they need to render', () => {
    const open = ['/', ...PUBLIC_PATHS, '/assets/app.js', '/config.json', '/sitemap.xml'];
    expect(open.filter(disallowed)).toEqual([]);
    expect(robotsTxt()).not.toMatch(/^Disallow: \/$/m);
  });

  it('starts with the rule for every crawler and names the sitemap', () => {
    expect(robotsTxt()).toMatch(/^User-agent: \*\n/);
    expect(robotsTxt()).toContain('\nSitemap: https://jobdeputy.com/sitemap.xml\n');
  });
});

describe('sitemap.xml (#604)', () => {
  it('lists the landing and every public page once, at prod’s address', () => {
    const xml = new DOMParser().parseFromString(sitemapXml(), 'text/xml');
    const listed = [...xml.querySelectorAll('url > loc')].map((loc) => loc.textContent);
    expect(listed).toEqual(['/', ...PUBLIC_PATHS].map((path) => `https://jobdeputy.com${path}`));
    expect(new Set(listed).size).toBe(listed.length);
  });
});

describe('searchFiles', () => {
  it('writes both files at the root of the build', () => {
    const files: Record<string, unknown> = {};
    const generate = searchFiles().generateBundle as unknown as (this: object) => void;
    generate.call({
      emitFile: (file: { fileName: string; source: string }) => {
        files[file.fileName] = file.source;
      },
    });
    expect(files).toEqual({ 'robots.txt': robotsTxt(), 'sitemap.xml': sitemapXml() });
  });
});

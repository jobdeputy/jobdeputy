import { APP_ONLY_PATHS } from '@jobdeputy/shared/web-paths';
import type { Plugin } from 'vite';
import { PUBLIC_PATHS, SITE_ORIGIN } from './src/components/public/public-paths.ts';

/** Prod's robots.txt. Any other site's is replaced at deploy (infra/lib/web-stack.ts). */
export function robotsTxt(): string {
  return [
    'User-agent: *',
    ...APP_ONLY_PATHS.map((path) => `Disallow: ${path}`),
    '',
    `Sitemap: ${SITE_ORIGIN}/sitemap.xml`,
    '',
  ].join('\n');
}

/** The landing page and every public page. */
export function sitemapXml(): string {
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    ...['/', ...PUBLIC_PATHS].map((path) => `  <url><loc>${SITE_ORIGIN}${path}</loc></url>`),
    '</urlset>',
    '',
  ].join('\n');
}

/** #604: writes robots.txt and sitemap.xml beside index.html in every build. */
export function searchFiles(): Plugin {
  return {
    name: 'jobdeputy-search-files',
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: 'robots.txt', source: robotsTxt() });
      this.emitFile({ type: 'asset', fileName: 'sitemap.xml', source: sitemapXml() });
    },
  };
}

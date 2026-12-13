import type { SourceAdapter } from './adapter.js';
import { ashby, greenhouse, lever, workable, workday } from './adapters.js';
import { gem } from './gem.js';
import { keka } from './keka.js';
import { oracle } from './oracle.js';
import { personio } from './personio.js';
import { pinpoint } from './pinpoint.js';
import { rippling } from './rippling.js';
import { teamtailor } from './teamtailor.js';
import { zohoRecruit } from './zohorecruit.js';

/**
 * Hosts a platform's own adapter owns, so the sitemap adapter (which may read any public host)
 * never reads them: a `sitemap:` board there would read the platform while its own adapter is
 * switched off, or waits on a permission request (Workday, #503). One rule for every way a
 * sitemap board is named: its row (`sitemapRef`), its hosts (`SiteHost`) and a link's key
 * (`sitemapHostKey`). See docs/flows/catalog.md, "Sitemap, then job pages".
 */

/**
 * The hosts our adapters read, by registrable domain: their links' hosts too (`boards.greenhouse.io`,
 * `jobs.lever.co`), which no adapter calls. Also what a brought job's site is counted under
 * (`MISSING_SITES`, brought.ts).
 */
export const ADAPTER_SITES = [
  'greenhouse.io',
  'lever.co',
  'ashbyhq.com',
  'workable.com',
  'myworkdayjobs.com',
  'myworkdaysite.com',
  'gem.com',
  'rippling.com',
] as const;

/**
 * Every platform adapter but the sitemap one: the registry's, and those built but not registered
 * (they wait on a review or a permission request, so nothing else may read their hosts either).
 * A test checks that every registered adapter is here.
 */
export const OWNING_ADAPTERS: readonly Pick<SourceAdapter, 'id' | 'hosts'>[] = [
  greenhouse,
  lever,
  ashby,
  workable,
  workday,
  gem,
  teamtailor,
  pinpoint,
  zohoRecruit,
  rippling,
  personio,
  keka,
  oracle,
];

/** Whether a platform's own adapter owns this host: one of its hosts, or under its domain. */
export function ownedByOtherAdapter(host: string): boolean {
  const name = host.toLowerCase().replace(/\.$/, '');
  return (
    ADAPTER_SITES.some((domain) => name === domain || name.endsWith(`.${domain}`)) ||
    OWNING_ADAPTERS.some((adapter) => adapter.hosts.some((pattern) => pattern.test(name)))
  );
}

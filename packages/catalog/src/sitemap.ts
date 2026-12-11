import { FeedFormatError } from './feeds.js';
import { element, refuseDtd, startOf, withoutComments } from './xml.js';

/**
 * #391: reading a sitemap (sitemaps.org), the list of pages a site asks search engines to read.
 * The sitemap adapter reads a board's job pages from it.
 *
 * A sitemap is a stranger's XML, so it is read as text, by a scan that knows only the few
 * elements the protocol has, never by an XML parser: nothing in it is expanded or fetched (no
 * DTD, no entity of its own, no external entity, no XInclude), and every limit holds before
 * anything is scanned. A file that is not a sitemap fails as a whole (`FeedFormatError`), as a
 * feed that changed its format does: half of a list must never close the other half's jobs.
 */

export const SITEMAP_LIMITS = Object.freeze({
  /**
   * One sitemap file's text, checked before it is scanned. The protocol allows 50 MB; the
   * visit's fetcher stops at 25 MB after decompression (a gzip bomb ends there).
   */
  maxChars: 10 * 1024 * 1024,
  /** Entries in one file: the protocol's own limit. More is not a sitemap. */
  maxEntries: 50_000,
  /** One `<url>` or `<sitemap>` element: a page's address and date need little room. */
  maxEntryChars: 8 * 1024,
  /** An address longer than this is dropped (the crawl's own URL limit). */
  maxLocChars: 2048,
});

export interface SitemapEntry {
  /** The `<loc>` as written, its five XML escapes and character references decoded. */
  loc: string;
  /** `<lastmod>` in milliseconds, when it is a W3C date we can read. */
  lastmod?: number;
}

export interface Sitemap {
  /** An index lists other sitemaps; a `urlset` lists pages. */
  kind: 'index' | 'urlset';
  entries: SitemapEntry[];
  /** Entries dropped: no `<loc>`, too long, or an entity we do not expand. */
  dropped: number;
}

/** A W3C date (`2026-12-01`, `2026-12-01T09:30:00+00:00`) in milliseconds; anything else none. */
export function sitemapDate(text: string | undefined): number | undefined {
  if (text === undefined || text.length > 40) return undefined;
  if (!/^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2}(\.\d{1,9})?)?(Z|[+-]\d{2}:\d{2}))?$/.test(text)) {
    return undefined;
  }
  const ms = Date.parse(text);
  return Number.isNaN(ms) ? undefined : ms;
}

/** A closing tag of the protocol's structure, which a sitemap's data may never hold. */
const STRUCTURE_CLOSE = /<\/(?:url|urlset|sitemap|sitemapindex)[\s>]/;

/**
 * One sitemap file, from its text. Throws `FeedFormatError` for anything that is not a whole
 * sitemap: too long, compressed bytes read as text, a comment or a CDATA section that never
 * closes, a CDATA section holding the structure's closing tags, a DTD or an entity declaration, no
 * `<urlset>` or `<sitemapindex>`, a root that is never closed (a file cut short), or more
 * entries than the protocol allows.
 */
export function parseSitemap(file: string): Sitemap {
  if (file.length > SITEMAP_LIMITS.maxChars) {
    throw new FeedFormatError(`A sitemap over ${SITEMAP_LIMITS.maxChars} characters`);
  }
  // gzip's magic number, decoded as text: a `.gz` file served as XML. Not read (see the adapter).
  if (file.startsWith('\u001f\u008b') || file.startsWith('\u001f�')) {
    throw new FeedFormatError('A compressed sitemap read as text');
  }
  const text = withoutComments(file, STRUCTURE_CLOSE, 'A sitemap');
  // No DTD and no entity of its own: the protocol needs neither, and they are how XML is made
  // to expand without end or to read another file.
  refuseDtd(text, 'A sitemap');
  const index = startOf(text, 'sitemapindex', 0);
  const urlset = startOf(text, 'urlset', 0);
  if (index === -1 && urlset === -1) throw new FeedFormatError('Not a sitemap');
  const kind = urlset === -1 || (index !== -1 && index < urlset) ? 'index' : 'urlset';
  const root = kind === 'index' ? 'sitemapindex' : 'urlset';
  const item = kind === 'index' ? 'sitemap' : 'url';
  const rootAt = kind === 'index' ? index : urlset;
  const end = text.indexOf(`</${root}`, rootAt);
  if (end === -1) throw new FeedFormatError('A sitemap cut short');

  const entries: SitemapEntry[] = [];
  let dropped = 0;
  let count = 0;
  let at = startOf(text, item, rootAt + root.length + 1);
  while (at !== -1 && at < end) {
    count += 1;
    if (count > SITEMAP_LIMITS.maxEntries) {
      throw new FeedFormatError(`A sitemap of more than ${SITEMAP_LIMITS.maxEntries} entries`);
    }
    const close = text.indexOf(`</${item}>`, at);
    const stop = close === -1 || close > end ? end : close;
    const block = text.slice(at, stop);
    if (block.length <= SITEMAP_LIMITS.maxEntryChars) {
      const loc = element(block, 'loc');
      if (loc !== undefined && loc !== '' && loc.length <= SITEMAP_LIMITS.maxLocChars) {
        const lastmod = sitemapDate(element(block, 'lastmod'));
        entries.push({ loc, ...(lastmod !== undefined ? { lastmod } : {}) });
      } else {
        dropped += 1;
      }
    } else {
      dropped += 1;
    }
    at = startOf(text, item, stop + 1);
  }
  return { kind, entries, dropped };
}

/** The `Sitemap:` lines of a robots.txt, in order, as written (absolute addresses). */
export function robotsSitemaps(robotsTxt: string, max: number): string[] {
  const found: string[] = [];
  for (const line of robotsTxt.split(/\r?\n|\r/)) {
    const match = /^\s*sitemap\s*:\s*(\S{1,2048})\s*$/i.exec(line);
    if (match?.[1] !== undefined) found.push(match[1]);
    if (found.length >= max) break;
  }
  return found;
}

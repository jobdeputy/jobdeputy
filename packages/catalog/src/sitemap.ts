import { FeedFormatError } from './feeds.js';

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

const XML_ESCAPES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
};

/**
 * The five escapes XML predefines and numeric character references. Any other `&name;` would
 * need a DTD to mean something: the text is refused (`undefined`), never expanded. A bare `&`
 * (a query string written without escaping it) is left as it is.
 */
function xmlText(raw: string): string | undefined {
  let failed = false;
  const text = raw.replace(/&(#x[0-9a-f]{1,6}|#[0-9]{1,7}|[a-z]{1,32});/gi, (_m, ref: string) => {
    if (ref[0] === '#') {
      const hex = ref[1] === 'x' || ref[1] === 'X';
      const code = Number.parseInt(ref.slice(hex ? 2 : 1), hex ? 16 : 10);
      if (code < 0x20 || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)) {
        failed = true;
        return '';
      }
      return String.fromCodePoint(code);
    }
    const known = XML_ESCAPES[ref];
    if (known === undefined) failed = true;
    return known ?? '';
  });
  return failed ? undefined : text;
}

/** The text of the first `<name>` element in `block`, CDATA included; undefined when absent. */
function element(block: string, name: string): string | undefined {
  const open = new RegExp(`<${name}(?:\\s[^<>]{0,200})?>`).exec(block);
  if (open === null) return undefined;
  const from = open.index + open[0].length;
  const to = block.indexOf(`</${name}`, from);
  if (to === -1) return undefined;
  const inner = block.slice(from, to).trim();
  const cdata = /^<!\[CDATA\[([\s\S]*)\]\]>$/.exec(inner);
  return cdata ? cdata[1]?.trim() : xmlText(inner)?.trim();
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

/** Where the element `name` starts at or after `from`: `<name` followed by a space, `>` or `/`. */
function startOf(text: string, name: string, from: number): number {
  let at = text.indexOf(`<${name}`, from);
  while (at !== -1) {
    if (/[\s>/]/.test(text[at + name.length + 1] ?? '')) return at;
    at = text.indexOf(`<${name}`, at + 1);
  }
  return -1;
}

/** A closing tag of the protocol's structure, which a sitemap's data may never hold. */
const STRUCTURE_CLOSE = /<\/(?:url|urlset|sitemap|sitemapindex)[\s>]/;

/**
 * The text without its comments, in one pass: a `<url>` written inside a comment is not an
 * entry, and a `</urlset>` inside one does not end the list. A comment that never closes, or
 * a CDATA section that never closes or that holds a closing tag of the structure (which the
 * scan would read as the structure's own), refuses the file. A comment's opening inside a
 * CDATA section is data, and is kept as it is.
 */
function withoutComments(text: string): string {
  const parts: string[] = [];
  let from = 0;
  let comment = text.indexOf('<!--');
  let cdata = text.indexOf('<![CDATA[');
  while (comment !== -1 || cdata !== -1) {
    if (cdata !== -1 && (comment === -1 || cdata < comment)) {
      const close = text.indexOf(']]>', cdata + 9);
      if (close === -1) throw new FeedFormatError('A sitemap with a CDATA section cut short');
      if (STRUCTURE_CLOSE.test(text.slice(cdata + 9, close))) {
        throw new FeedFormatError('A sitemap with its structure inside a CDATA section');
      }
      const after = close + 3;
      if (comment !== -1 && comment < after) comment = text.indexOf('<!--', after);
      cdata = text.indexOf('<![CDATA[', after);
      continue;
    }
    const close = text.indexOf('-->', comment + 4);
    if (close === -1) throw new FeedFormatError('A sitemap with a comment cut short');
    parts.push(text.slice(from, comment));
    from = close + 3;
    if (cdata !== -1 && cdata < from) cdata = text.indexOf('<![CDATA[', from);
    comment = text.indexOf('<!--', from);
  }
  parts.push(text.slice(from));
  return parts.join('');
}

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
  const text = withoutComments(file);
  // No DTD and no entity of its own: the protocol needs neither, and they are how XML is made
  // to expand without end or to read another file.
  if (/<!(DOCTYPE|ENTITY|ELEMENT|ATTLIST)/i.test(text)) {
    throw new FeedFormatError('A sitemap with a DTD');
  }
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

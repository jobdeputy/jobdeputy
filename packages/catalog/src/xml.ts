import { FeedFormatError } from './feeds.js';

/**
 * A stranger's XML, read as text by a scan that knows only the few elements a reader asks for,
 * never by an XML parser: nothing in it is expanded or fetched (no DTD, no entity of its own, no
 * external entity, no XInclude). #391's sitemap reader (`sitemap.ts`) was the first user; #395's
 * Teamtailor RSS and Personio XML feeds use the same scan. Not exported from the package.
 */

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
export function xmlText(raw: string): string | undefined {
  let failed = false;
  const text = raw.replace(/&(#x[0-9a-f]{1,6}|#[0-9]{1,7}|[a-z]{1,32});/gi, (_m, ref: string) => {
    if (ref[0] === '#') {
      const hex = ref[1] === 'x' || ref[1] === 'X';
      const code = Number.parseInt(ref.slice(hex ? 2 : 1), hex ? 16 : 10);
      // Tab, line feed and carriage return are XML characters; other control codes are not.
      const allowed = code === 0x9 || code === 0xa || code === 0xd || code >= 0x20;
      if (!allowed || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)) {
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
export function element(block: string, name: string): string | undefined {
  const open = new RegExp(`<${name}(?:\\s[^<>]{0,200})?>`).exec(block);
  if (open === null) return undefined;
  const from = open.index + open[0].length;
  const to = block.indexOf(`</${name}`, from);
  if (to === -1) return undefined;
  const inner = block.slice(from, to).trim();
  const cdata = /^<!\[CDATA\[([\s\S]*)\]\]>$/.exec(inner);
  return cdata ? cdata[1]?.trim() : xmlText(inner)?.trim();
}

/** Where the element `name` starts at or after `from`: `<name` followed by a space, `>` or `/`. */
export function startOf(text: string, name: string, from: number): number {
  let at = text.indexOf(`<${name}`, from);
  while (at !== -1) {
    if (/[\s>/]/.test(text[at + name.length + 1] ?? '')) return at;
    at = text.indexOf(`<${name}`, at + 1);
  }
  return -1;
}

/**
 * Every `<name>…</name>` block of `text`, in order (the element's own tags included). A block
 * that never closes runs to the end of the text, so the reader sees it and can refuse it.
 */
export function blocks(text: string, name: string): string[] {
  const found: string[] = [];
  let at = startOf(text, name, 0);
  while (at !== -1) {
    const close = text.indexOf(`</${name}>`, at);
    const stop = close === -1 ? text.length : close + name.length + 3;
    found.push(text.slice(at, stop));
    at = startOf(text, name, stop);
  }
  return found;
}

const CDATA = /<!\[CDATA\[([\s\S]*?)\]\]>/g;

/**
 * #395: the `<name>` blocks of a list whose every entry must be whole: an entry that never
 * closes, or that holds the start of another (the next one began before this one ended), refuses
 * the file (`what` names it), as any other malformed answer does. The boundaries are found on the
 * text with every CDATA section's content blanked (same length, so the offsets hold): a
 * description written as CDATA may hold `<item>` or `</item>` as text.
 */
export function wholeBlocks(text: string, name: string, what: string): string[] {
  const blank = text.replace(
    CDATA,
    (_whole, inner: string) => `<![CDATA[${' '.repeat(inner.length)}]]>`,
  );
  const found: string[] = [];
  let at = startOf(blank, name, 0);
  while (at !== -1) {
    const close = blank.indexOf(`</${name}>`, at);
    const next = startOf(blank, name, at + 1);
    if (close === -1 || (next !== -1 && next < close)) {
      throw new FeedFormatError(`${what} with a <${name}> that never closes`);
    }
    const stop = close + name.length + 3;
    found.push(text.slice(at, stop));
    at = startOf(blank, name, stop);
  }
  return found;
}

/**
 * #395: `text` with every CDATA section that holds a `<` emptied (`<![CDATA[]]>`), for reading
 * the fields that are not a description: a description's CDATA may hold a `<link>` or a
 * `<createdAt>`, and the first element of a name must be the entry's own. A section without `<`
 * cannot hide an element, so a title or a link written as CDATA (common in RSS) is kept as it
 * is. Call it on text whose CDATA sections are known to close (`withoutComments` refused any
 * other).
 */
export function withoutCdata(text: string): string {
  return text.replace(CDATA, (whole, inner: string) =>
    inner.includes('<') ? '<![CDATA[]]>' : whole,
  );
}

/** `text` without its `<name>…</name>` blocks: a parent's fields, apart from its children's. */
export function withoutBlocks(text: string, name: string): string {
  let out = text;
  for (const block of blocks(text, name)) out = out.replace(block, '');
  return out;
}

/**
 * The text without its comments, in one pass: an element written inside a comment is not data,
 * and a closing tag inside one does not end the list. A comment that never closes, or a CDATA
 * section that never closes or that holds a closing tag of the structure (`structureClose`, which
 * the scan would read as the structure's own), refuses the file (`what` names it in the error).
 * A comment's opening inside a CDATA section is data, and is kept as it is.
 */
export function withoutComments(text: string, structureClose: RegExp, what: string): string {
  const parts: string[] = [];
  let from = 0;
  let comment = text.indexOf('<!--');
  let cdata = text.indexOf('<![CDATA[');
  while (comment !== -1 || cdata !== -1) {
    if (cdata !== -1 && (comment === -1 || cdata < comment)) {
      const close = text.indexOf(']]>', cdata + 9);
      if (close === -1) throw new FeedFormatError(`${what} with a CDATA section cut short`);
      if (structureClose.test(text.slice(cdata + 9, close))) {
        throw new FeedFormatError(`${what} with its structure inside a CDATA section`);
      }
      const after = close + 3;
      if (comment !== -1 && comment < after) comment = text.indexOf('<!--', after);
      cdata = text.indexOf('<![CDATA[', after);
      continue;
    }
    const close = text.indexOf('-->', comment + 4);
    if (close === -1) throw new FeedFormatError(`${what} with a comment cut short`);
    parts.push(text.slice(from, comment));
    from = close + 3;
    if (cdata !== -1 && cdata < from) cdata = text.indexOf('<![CDATA[', from);
    comment = text.indexOf('<!--', from);
  }
  parts.push(text.slice(from));
  return parts.join('');
}

/** No DTD and no entity of its own: no feed needs them, and they are how XML is made to expand. */
export function refuseDtd(text: string, what: string): void {
  if (/<!(DOCTYPE|ENTITY|ELEMENT|ATTLIST)/i.test(text)) {
    throw new FeedFormatError(`${what} with a DTD`);
  }
}

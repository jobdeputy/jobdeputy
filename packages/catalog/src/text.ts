import { cutAtWord } from '@jobdeputy/shared';

/**
 * Text helpers for job data (T07a). Everything read from a site is untrusted: HTML is
 * turned into plain text here and never stored or served as HTML. Linear scans only,
 * so a hostile page cannot make them slow.
 */

const NAMED: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  ndash: '–',
  mdash: '—',
  hellip: '…',
  lsquo: '‘',
  rsquo: '’',
  ldquo: '“',
  rdquo: '”',
  bull: '•',
  middot: '·',
  copy: '©',
  reg: '®',
  trade: '™',
  euro: '€',
  pound: '£',
  yen: '¥',
  rupee: '₹',
  // Marks a page can spell out to hide an address or a number from a plain search (#517).
  commat: '@',
  period: '.',
  comma: ',',
  colon: ':',
  semi: ';',
  lpar: '(',
  rpar: ')',
  lsqb: '[',
  rsqb: ']',
  lbrack: '[',
  rbrack: ']',
  lcub: '{',
  rcub: '}',
  lbrace: '{',
  rbrace: '}',
  plus: '+',
  minus: '−',
  hyphen: '‐',
  dash: '‐',
  sol: '/',
  bsol: '\\',
  lowbar: '_',
  num: '#',
  percnt: '%',
  dollar: '$',
  ast: '*',
  midast: '*',
  equals: '=',
  excl: '!',
  quest: '?',
  verbar: '|',
  vert: '|',
  grave: '`',
  tab: '\t',
  newline: '\n',
  nonbreakingspace: String.fromCharCode(0xa0),
  ensp: String.fromCharCode(0x2002),
  emsp: String.fromCharCode(0x2003),
  numsp: String.fromCharCode(0x2007),
  puncsp: String.fromCharCode(0x2008),
  thinsp: String.fromCharCode(0x2009),
  hairsp: String.fromCharCode(0x200a),
  emsp13: String.fromCharCode(0x2004),
  emsp14: String.fromCharCode(0x2005),
  thinspace: String.fromCharCode(0x2009),
  verythinspace: String.fromCharCode(0x200a),
  mediumspace: String.fromCharCode(0x205f),
  thickspace: String.fromCharCode(0x205f, 0x200a),
  // Characters that show nothing: decoded, so the scrubber drops them as it drops typed ones.
  shy: String.fromCharCode(0xad),
  zerowidthspace: String.fromCharCode(0x200b),
  negativeverythinspace: String.fromCharCode(0x200b),
  negativethinspace: String.fromCharCode(0x200b),
  negativemediumspace: String.fromCharCode(0x200b),
  negativethickspace: String.fromCharCode(0x200b),
  zwnj: String.fromCharCode(0x200c),
  zwj: String.fromCharCode(0x200d),
  nobreak: String.fromCharCode(0x2060),
  applyfunction: String.fromCharCode(0x2061),
  af: String.fromCharCode(0x2061),
  invisibletimes: String.fromCharCode(0x2062),
  it: String.fromCharCode(0x2062),
  invisiblecomma: String.fromCharCode(0x2063),
  ic: String.fromCharCode(0x2063),
  lrm: String.fromCharCode(0x200e),
  rlm: String.fromCharCode(0x200f),
};

/** Names HTML still reads without their semicolon (`&nbsp415`), of those that matter here. */
const LEGACY = new Set(['nbsp', 'shy', 'amp', 'lt', 'gt', 'quot', 'copy', 'reg']);

/** The longest old name a name starts with (`shydoe` starts with `shy`). */
function oldNameAt(key: string): string | undefined {
  let found: string | undefined;
  for (const old of LEGACY) {
    if (key.startsWith(old) && old.length > (found?.length ?? 0)) found = old;
  }
  return found;
}

/** How browsers read `&#128;` to `&#159;`: as the Windows code page's characters. */
const WINDOWS_1252: Record<number, string> = {
  128: '€',
  130: '‚',
  131: 'ƒ',
  132: '„',
  133: '…',
  134: '†',
  135: '‡',
  136: 'ˆ',
  137: '‰',
  138: 'Š',
  139: '‹',
  140: 'Œ',
  142: 'Ž',
  145: '‘',
  146: '’',
  147: '“',
  148: '”',
  149: '•',
  150: '–',
  151: '—',
  152: '˜',
  153: '™',
  154: 'š',
  155: '›',
  156: 'œ',
  158: 'ž',
  159: 'Ÿ',
};

function codePoint(value: number): string {
  const valid =
    Number.isInteger(value) &&
    value > 0 &&
    value <= 0x10ffff &&
    !(value >= 0xd800 && value <= 0xdfff);
  return valid ? (WINDOWS_1252[value] ?? String.fromCodePoint(value)) : '�';
}

/**
 * Decodes HTML character references once (`&amp;lt;` becomes `&lt;`, not `<`), as a browser
 * shows them: numbers with or without the semicolon and with any leading zeros, and a few old
 * names without it. In a page's text such a name may run into letters or digits (`&shydoe`,
 * `&nbsp415`: the longest old name at the start is read); in an attribute, as HTML reads it,
 * never before `=`, a letter or a digit, so a link's `&copy=2` and `&reg2=1` stay. A name
 * ending in a digit (`&emsp13;`) needs its semicolon.
 */
export function decodeEntities(text: string, inText = false): string {
  return text.replace(
    /&(?:#(x[0-9a-f]+|[0-9]+);?|([a-z][a-z0-9]{1,31})(;?))/gi,
    (
      match,
      number: string | undefined,
      name: string | undefined,
      semicolon: string,
      at: number,
    ) => {
      if (number !== undefined) {
        const hex = number[0] === 'x' || number[0] === 'X';
        const digits = number.slice(hex ? 1 : 0).replace(/^0+(?=.)/, '');
        // Past seven digits no number is a character; parseInt would only lose precision.
        if (digits.length > 7) return '�';
        return codePoint(Number.parseInt(digits, hex ? 16 : 10));
      }
      const key = (name as string).toLowerCase();
      if (semicolon === ';' && Object.hasOwn(NAMED, key)) return NAMED[key] as string;
      if (inText) {
        const old = oldNameAt(key);
        return old === undefined
          ? match
          : `${NAMED[old]}${(name as string).slice(old.length)}${semicolon}`;
      }
      const next = text.charAt(at + match.length);
      return semicolon === '' && LEGACY.has(key) && !/^[=0-9a-z]/i.test(next)
        ? (NAMED[key] as string)
        : match;
    },
  );
}

/** Elements whose content is never text a reader sees. */
const HIDDEN = /^<(script|style|noscript|template|svg|head|iframe|object)\b/;
/** Elements that separate paragraphs, and those that only start a new line. */
const PARAGRAPH =
  /^<\/?(p|div|ul|ol|h[1-6]|table|section|article|header|footer|blockquote|pre|hr)\b/;
const LINE = /^<(br|tr|dd|dt)\b/;
/** Formatting inside a line: removed without a space, so `<b>up</b>.` reads `up.`. */
const INLINE = /^<\/?(a|b|i|u|em|strong|span|small|mark|sub|sup|code|abbr|font)\b/;

/** Lowercases ASCII only, so every index still points at the same character. */
function asciiLower(text: string): string {
  return text.replace(/[A-Z]+/g, (m) => m.toLowerCase());
}

/**
 * Plain text from HTML, keeping paragraphs and list items as lines. Unclosed comments
 * or hidden elements end the text rather than being searched for again.
 */
export function htmlToText(html: string): string {
  const lower = asciiLower(html);
  const parts: string[] = [];
  let i = 0;
  while (i < html.length) {
    const open = html.indexOf('<', i);
    if (open === -1) {
      parts.push(html.slice(i));
      break;
    }
    parts.push(html.slice(i, open));
    if (lower.startsWith('<!--', open)) {
      const close = html.indexOf('-->', open + 4);
      if (close === -1) break;
      i = close + 3;
      continue;
    }
    const head = lower.slice(open, open + 12);
    const hidden = HIDDEN.exec(head);
    let close = open;
    if (hidden !== null) {
      close = lower.indexOf(`</${hidden[1]}`, open);
      if (close === -1) break;
    }
    const end = html.indexOf('>', close);
    if (end === -1) break;
    if (/^<li\b/.test(head)) parts.push('\n- ');
    else if (PARAGRAPH.test(head)) parts.push('\n\n');
    else if (LINE.test(head)) parts.push('\n');
    else if (!INLINE.test(head) && !head.startsWith('</li')) parts.push(' ');
    i = end + 1;
  }
  return tidy(decodeEntities(parts.join(''), true));
}

/** Collapses spaces within lines and blank lines between them. */
export function tidy(text: string): string {
  return (
    text
      .replace(/\r\n?/g, '\n')
      .split('\n')
      .map((line) => line.replace(/[\s ]+/g, ' ').trim())
      // An empty list item leaves a lone "-".
      .filter((line) => line !== '-')
      .join('\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim()
  );
}

/** One line of text: no tags, no line breaks, at most `max` characters. */
export function oneLine(value: unknown, max: number): string | undefined {
  if (typeof value !== 'string' && typeof value !== 'number') return undefined;
  const text = decodeEntities(String(value), true)
    .replace(/<[^>]{0,500}>/g, ' ')
    .replace(/[\s ]+/g, ' ')
    .trim();
  if (text.length === 0) return undefined;
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
}

/** Cuts long text at a line or word break, never mid-character. */
export function truncate(text: string, max: number): { text: string; truncated: boolean } {
  if (text.length <= max) return { text, truncated: false };
  return { text: `${cutAtWord(text, max)}…`, truncated: true };
}

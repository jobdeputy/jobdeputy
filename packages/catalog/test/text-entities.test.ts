import { describe, expect, it } from 'vitest';
import { scrubPersonalData } from '../src/scrub.js';
import { decodeEntities, htmlToText } from '../src/text.js';

/** A description's text as the catalog stores it: HTML to text, then the scrubber. */
const stored = (html: string) => scrubPersonalData(htmlToText(html));

describe('htmlToText decodes the entities that can hide contact data (#517 item 18)', () => {
  it.each([
    ['&commat;', '<p>Write to jane.doe&commat;example.com today.</p>'],
    ['&period; and &commat;', '<p>Write to jane&period;doe&commat;example&period;com today.</p>'],
    ['&#64 without a semicolon', '<p>Write to jane.doe&#64example.com today.</p>'],
    ['&#x40 without a semicolon', '<p>Write to jane.doe&#x40mail.example.com today.</p>'],
    [
      '&#X0000040; with an upper-case X and many leading zeros',
      '<p>Write to jane.doe&#X0000040;example.com today.</p>',
    ],
    [
      '&#00000064; with many leading zeros',
      '<p>Write to jane.doe&#00000064;example.com today.</p>',
    ],
    ['&shy; inside the address', '<p>Write to jane&shy;.doe@example.com today.</p>'],
    [
      '&ZeroWidthSpace; and &zwj;',
      '<p>Write to jane&ZeroWidthSpace;.doe&zwj;@example.com today.</p>',
    ],
  ])('an email hidden with %s', (_shape, html) => {
    const out = stored(html);
    expect(out).not.toMatch(/jane|doe|example/i);
    expect(out).toContain('Write to');
  });

  it.each([
    ['&lpar; &rpar; and &hyphen;', '<p>Phone: &lpar;415&rpar; 555&hyphen;0100</p>'],
    ['&dash;', '<p>Phone: 415&dash;555&dash;0100</p>'],
    ['&plus;', '<p>Phone: &plus;44 20 7946 0958</p>'],
    [
      '&NonBreakingSpace;',
      '<p>Phone:&NonBreakingSpace;415&NonBreakingSpace;555&NonBreakingSpace;0100</p>',
    ],
    ['&nbsp without a semicolon', '<p>Phone:&nbsp415&nbsp555&nbsp0100</p>'],
    ['&InvisibleTimes;', '<p>Phone: 415&InvisibleTimes;555&InvisibleTimes;0100</p>'],
    ['&#43 without a semicolon', '<p>Phone: &#43 44 20 7946 0958</p>'],
    ['&#150; (a dash in the old Windows code page)', '<p>Phone: 415&#150;555&#150;0100</p>'],
  ])('a phone hidden with %s', (_shape, html) => {
    const out = stored(html);
    expect(out).not.toMatch(/415|555|7946|0100|0958/);
    expect(out).not.toContain('&');
  });

  it('decodes once: an escaped entity stays literal text', () => {
    expect(decodeEntities('&amp;commat; &amp;#64; &amp;shy;')).toBe('&commat; &#64; &shy;');
  });

  it("keeps a link's query: a bare name before = or a letter is no entity", () => {
    expect(decodeEntities('https://example.com/?a=1&copy=2&regid=3&reg2=1&amp;x=4')).toBe(
      'https://example.com/?a=1&copy=2&regid=3&reg2=1&x=4',
    );
  });

  it('leaves unknown names and empty references alone', () => {
    expect(decodeEntities('&bogus; &# &#x; &;')).toBe('&bogus; &# &#x; &;');
  });

  it('is quick on long runs of ampersands, hashes and digits', () => {
    const n = 200_000;
    for (const text of [
      '&'.repeat(n),
      `&#${'0'.repeat(n)}`,
      `&#x${'f'.repeat(n)}`,
      `&${'a'.repeat(n)}`,
    ]) {
      const started = performance.now();
      decodeEntities(text);
      expect(performance.now() - started).toBeLessThan(1500);
    }
  });
});

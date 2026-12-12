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
    // An object's own words are no entity's names.
    expect(decodeEntities('&constructor; &valueOf; &toString;', true)).toBe(
      '&constructor; &valueOf; &toString;',
    );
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

  it('reads an old name that runs into letters in the text, as browsers do', () => {
    expect(decodeEntities('a&shydoe b&ampx c&nbspfoo; d&copyright', true)).toBe(
      `a${String.fromCharCode(0xad)}doe b&x c foo; d©right`,
    );
    const out = stored('<p>Write to jane&shydoe@example.com today.</p>');
    expect(out).not.toMatch(/jane|doe|example/i);
    expect(out).toContain('Write to');
  });

  it.each([
    ['&ThinSpace;', '<p>Phone: 415&ThinSpace;555&ThinSpace;0100</p>'],
    ['&VeryThinSpace;', '<p>Phone: 415&VeryThinSpace;555&VeryThinSpace;0100</p>'],
    ['&MediumSpace;', '<p>Phone: 415&MediumSpace;555&MediumSpace;0100</p>'],
    ['&ThickSpace;', '<p>Phone: 415&ThickSpace;555&ThickSpace;0100</p>'],
    ['&emsp13;', '<p>Phone: 415&emsp13;555&emsp13;0100</p>'],
    ['&emsp14;', '<p>Phone: 415&emsp14;555&emsp14;0100</p>'],
    ['&lrm;', '<p>Phone: 415&lrm;555&lrm;0100</p>'],
    ['&rlm;', '<p>Phone: 415&rlm;555&rlm;0100</p>'],
  ])('a phone split with %s', (_shape, html) => {
    const out = stored(html);
    expect(out).not.toMatch(/415|555|0100/);
    expect(out).not.toContain('&');
  });

  it('reads a name ending in digits only with its semicolon', () => {
    expect(decodeEntities('&emsp13; &emsp13 &emsp14x', true)).toBe(
      `${String.fromCharCode(0x2004)} &emsp13 &emsp14x`,
    );
  });

  it.each(
    [
      0x2000, 0x2001, 0x2002, 0x2003, 0x2004, 0x2005, 0x2006, 0x2008, 0x2009, 0x200a, 0x205f,
      0x3000,
    ].map((code) => [code.toString(16).toUpperCase(), code] as const),
  )('a phone split by the space U+%s typed as it is', (_hex, code) => {
    const space = String.fromCharCode(code);
    expect(scrubPersonalData(`Phone: 415${space}555${space}0100`)).not.toMatch(/415|555|0100/);
  });

  it.each(
    [
      0x034f, 0x180e, 0x200e, 0x200f, 0x202a, 0x202b, 0x202c, 0x202d, 0x202e, 0x2066, 0x2067,
      0x2068, 0x2069,
    ].map((code) => [code.toString(16).toUpperCase().padStart(4, '0'), code] as const),
  )('an email split by the invisible character U+%s typed as it is', (_hex, code) => {
    const mark = String.fromCharCode(code);
    const out = scrubPersonalData(`Write to jane.doe${mark}@example${mark}.com today.`);
    expect(out).not.toMatch(/jane|doe|example/i);
  });

  it.each([
    ['<p>Write to:<br>jane.doe<br>@example.com</p>'],
    ['<p>Write to jane.doe@<br>example.com today.</p>'],
  ])('an email broken over two lines: %s', (html) => {
    expect(stored(html)).not.toMatch(/jane|doe|example/i);
  });

  it.each([
    ['Follow us on Instagram\n@acme.co for updates', ['Follow us on Instagram', 'for updates']],
    ['We love Python\n@scale.ai is our partner', ['We love Python', 'is our partner']],
    ['Tech: React\n@vercel.app', ['Tech: React']],
    ['Line one ends.\n@acme.com', ['Line one ends.']],
    ['Item 3\n@home.office', ['Item 3']],
  ])('a line of words over an @ line keeps its words: %j', (text, kept) => {
    const out = scrubPersonalData(text);
    for (const words of kept) expect(out).toContain(words);
  });

  it.each([
    'https://job-boards.greenhouse.io/acme/jobs/4012345?gh_jid=4012345&gh_src=linkedin',
    'https://jobs.lever.co/acme/0f1e2d3c-4b5a-6978-8a9b-0c1d2e3f4a5b/apply?lever-source=careers&lever-origin=applied',
    'https://acme.wd5.myworkdayjobs.com/en-US/External/job/Austin-TX/Software-Engineer_R12345?locale=en-US&source=careers',
    'https://career5.successfactors.eu/career?company=acmeP&career_ns=job_listing&career_job_req_id=12345&reg=1&copy=2&ltr=en',
    'https://jobs.example.com/search?q=engineer&amp=1&nbsp=2&shy=3&lt=4&quot=5&gt0=6',
    'https://jobs.example.com/role?id=7&#apply',
  ])('a job link comes out unchanged: %s', (url) => {
    expect(decodeEntities(url)).toBe(url);
  });
});

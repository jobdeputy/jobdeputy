import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { type FeedPlace, readJobPlaces } from '../src/classify/packs/countries.js';
import {
  type AdapterContext,
  type AdapterFetch,
  ForeignHostError,
  jobPageId,
  NeverReadError,
  NotReviewedError,
  OffHostSitemapError,
  parseSitemap,
  SITEMAP_PLATFORMS,
  type SitemapBoard,
  sitemap,
  sitemapAdapter,
  sitemapRef,
} from '../src/index.js';
import { successFactorsPosting } from '../src/successfactors.js';

/**
 * #396: SAP SuccessFactors career sites (Career Site Builder), read by the sitemap adapter as the
 * platform `successfactors`. The fixtures keep the shapes of a real Career Site Builder site read
 * on 2026-12-10 (a sitemap in Google's old namespace with a stylesheet line, and a job page whose
 * `JobPosting` is microdata), written for the tests under the name `acme`.
 */

const NOW = new Date('2026-12-10T12:00:00Z');
const fixture = (name: string) =>
  readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');
const page = fixture('successfactors-job.html');

const HOST = 'careers.acme.example';
const JOB_1 = `https://${HOST}/job/Lausanne-Platform-Engineer/1453730233/`;
const JOB_2 = `https://${HOST}/job/S%C3%A3o-Paulo-Data-Analyst-SP-01310-000/1402917133/`;
const REVIEW = { reviewedOn: '2026-12-10', termsUrl: `https://${HOST}/content/Terms/` };
const board: SitemapBoard = {
  ats: 'sitemap',
  host: HOST,
  platform: 'successfactors',
  sitemap: '/sitemap.xml',
  ...REVIEW,
};

/** The platform's review recorded, for the tests: the registry's table has none. */
const reviewed = sitemapAdapter(
  { successfactors: { byBoard: true, platformToo: true, reviewedOn: '2026-12-10' } },
  { rereadMs: Number.POSITIVE_INFINITY },
);

function serve(answers: Record<string, string | Error>) {
  return vi.fn<AdapterFetch>(async (url) => {
    const answer = answers[url];
    if (answer === undefined) throw new Error(`Unexpected request: ${url}`);
    if (answer instanceof Error) throw answer;
    return { url, text: answer };
  });
}
const gone = () =>
  Object.assign(new Error('HTTP 404'), { code: 'not_found', http: { status: 404 } });
const ctx = (fetch: AdapterFetch): AdapterContext => ({ fetch, now: NOW });

/** The posting as the reader gives it; fails the test when the page gives none. */
function read(html: string) {
  const raw = successFactorsPosting(html, NOW);
  if (raw === undefined || raw === 'expired') throw new Error(`No posting: ${raw}`);
  return raw;
}

describe('SuccessFactors in the sitemap adapter: the review gate', () => {
  it('is reviewed board by board, and needs the platform’s own review, which is not recorded', async () => {
    expect(SITEMAP_PLATFORMS.successfactors).toEqual({ byBoard: true, platformToo: true });
    // The registry's adapter reads no SuccessFactors board, even one whose row is reviewed.
    expect(sitemap.reviewed?.(board)).toBe(false);
    const fetch = serve({});
    await expect(sitemap.listJobs(board, {}, ctx(fetch))).rejects.toThrow(NotReviewedError);
    expect(fetch).not.toHaveBeenCalled();
    // With the platform's review recorded, the board's own row is still needed.
    expect(reviewed.reviewed?.(board)).toBe(true);
    const { termsUrl: _t, ...noTerms } = board;
    const { reviewedOn: _r, ...noDate } = board;
    expect(reviewed.reviewed?.(noTerms)).toBe(false);
    expect(reviewed.reviewed?.(noDate)).toBe(false);
    // A table without the platform reviews none of its boards.
    expect(sitemapAdapter({}).reviewed?.(board)).toBe(false);
  });

  it('takes a board row on the employer’s own host, with its review', () => {
    expect(sitemapRef(board)).toEqual(board);
    expect(sitemapRef({ ...board, host: 'localhost' })).toBeUndefined();
    expect(
      sitemapRef({ ...board, sitemap: 'https://elsewhere.example/sitemap.xml' }),
    ).toBeUndefined();
  });

  it('knows a job page by its address: `/job/<title>/<number>/`', () => {
    expect(jobPageId(board, '/job/Lausanne-Platform-Engineer/1453730233/')).toBe('1453730233');
    expect(jobPageId(board, '/job/S%C3%A3o-Paulo-Data-Analyst/1402917133')).toBe('1402917133');
    for (const path of [
      '/job/Lausanne-Platform-Engineer/',
      '/job/Lausanne-Platform-Engineer/1453730233/apply/',
      '/content/About-Us/',
      '/go/Engineering/1234567/',
      '/job/x/12345678901234/',
    ]) {
      expect(jobPageId(board, path)).toBeUndefined();
    }
  });

  it('reads the sitemap Career Site Builder writes (Google’s old namespace, a stylesheet line)', () => {
    const { kind, entries, dropped } = parseSitemap(fixture('successfactors-sitemap.xml'));
    expect(kind).toBe('urlset');
    expect(dropped).toBe(0);
    expect(entries.map((e) => e.loc)).toEqual([JOB_1, JOB_2]);
  });
});

describe('SuccessFactors in the sitemap adapter: a visit', () => {
  it('reads robots.txt, the sitemap, then each job page on the board’s own host', async () => {
    const fetch = serve({
      [`https://${HOST}/robots.txt`]: 'User-agent: *\nDisallow: /talentcommunity/\n',
      [`https://${HOST}/sitemap.xml`]: fixture('successfactors-sitemap.xml'),
      [JOB_1]: page,
      [JOB_2]: gone(),
    });
    const result = await reviewed.listJobs(board, {}, ctx(fetch));
    if ('unchanged' in result) throw new Error('A first read is never unchanged');
    for (const [url] of fetch.mock.calls) expect(new URL(url).hostname).toBe(HOST);
    expect(result.jobs).toHaveLength(1);
    expect(result.jobs[0]).toMatchObject({
      ats: 'sitemap',
      externalId: '1453730233',
      jobUrl: JOB_1,
      title: 'Platform Engineer',
      companyName: 'Acme Operations SA',
      locations: [{ text: 'Lausanne, CH', city: 'Lausanne', country: 'CH' }],
      postedAt: '2026-12-02T02:00:00.000Z',
      method: 'schema_org',
    });
    expect(result.jobs[0]?.description).toContain('You will run the build platform.');
  });

  it('fails the row, not the format, when every page is on another host', async () => {
    const moved = fixture('successfactors-sitemap.xml').replaceAll(HOST, 'jobs.acme-new.example');
    const fetch = serve({
      [`https://${HOST}/robots.txt`]: '',
      [`https://${HOST}/sitemap.xml`]: moved,
    });
    // A row to fix (`failed`, `invalid_board`, logged), not counted toward the adapter's trip.
    const error = await reviewed.listJobs(board, {}, ctx(fetch)).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(OffHostSitemapError);
    expect(error).toBeInstanceOf(ForeignHostError);
    expect(error).not.toBeInstanceOf(NeverReadError);
    expect((error as Error).message).toContain('jobs.acme-new.example');
    expect(fetch.mock.calls.map(([url]) => url)).toEqual([
      `https://${HOST}/robots.txt`,
      `https://${HOST}/sitemap.xml`,
    ]);
    // Some pages on the board's host: the others are left out, as before.
    const mixed = fixture('successfactors-sitemap.xml').replace(
      `${HOST}/job/Lausanne`,
      'jobs.acme-new.example/job/Lausanne',
    );
    const some = serve({
      [`https://${HOST}/robots.txt`]: '',
      [`https://${HOST}/sitemap.xml`]: mixed,
      [JOB_2]: page,
    });
    const result = await reviewed.listJobs(board, {}, ctx(some));
    if ('unchanged' in result) throw new Error('A first read is never unchanged');
    expect(result.jobs.map((j) => j.externalId)).toEqual(['1402917133']);
  });

  it('skips a page past the size limit without reading it', async () => {
    const fetch = serve({
      [`https://${HOST}/robots.txt`]: '',
      [`https://${HOST}/sitemap.xml`]: fixture('successfactors-sitemap.xml'),
      [JOB_1]: page + ' '.repeat(5 * 1024 * 1024),
      [JOB_2]: gone(),
    });
    const result = await reviewed.listJobs(board, {}, ctx(fetch));
    if ('unchanged' in result) throw new Error('A first read is never unchanged');
    expect(result.jobs).toEqual([]);
    expect(result.skipped).toBe(1);
  });

  it('reads a JSON-LD posting first, when a site has one', async () => {
    const jsonLd = `<html><head><script type="application/ld+json">${JSON.stringify({
      '@context': 'https://schema.org',
      '@type': 'JobPosting',
      title: 'Data Analyst',
      datePosted: '2026-12-01',
      jobLocation: {
        '@type': 'Place',
        address: { addressLocality: 'São Paulo', addressCountry: 'BR' },
      },
    })}</script></head><body></body></html>`;
    const fetch = serve({
      [`https://${HOST}/robots.txt`]: '',
      [`https://${HOST}/sitemap.xml`]: fixture('successfactors-sitemap.xml'),
      [JOB_1]: gone(),
      [JOB_2]: jsonLd,
    });
    const result = await reviewed.listJobs(board, {}, ctx(fetch));
    if ('unchanged' in result) throw new Error('A first read is never unchanged');
    expect(result.jobs.map((j) => [j.externalId, j.title])).toEqual([
      ['1402917133', 'Data Analyst'],
    ]);
  });
});

describe("Career Site Builder's job page (microdata)", () => {
  it('reads the posting’s own title, not one in a script, a comment or the description', () => {
    const raw = read(page);
    expect(raw.title).toBe('Platform Engineer');
    // The first description; the page writes it again for small screens.
    expect(raw.descriptionHtml).toContain('You will run the build platform.');
    expect(raw.descriptionHtml).not.toContain('for small screens');
  });

  it('keeps no person the page names outside the description', () => {
    // Review round 1: a nested item (a contact Person) is not the posting; its `title` is its own.
    const contact = page.replace(
      '<meta itemprop="datePosted"',
      '<span itemprop="applicationContact" itemscope itemtype="http://schema.org/Person"><span itemprop="title">Jane Example, Recruiter</span><meta itemprop="email" content="jane.example@example.com"></span><meta itemprop="datePosted"',
    );
    // Before the posting's own title, too: the first of a property would otherwise be the Person's.
    const first = page.replace(
      '<div class="jobDisplay">',
      '<div itemprop="applicationContact" itemscope><div itemprop="title">Jane Example, Recruiter</div></div><div class="jobDisplay">',
    );
    // Review round 2: nor is a Person inside the employer (its `employee`); its `name` is its own.
    const employee = page.replace(
      '<meta itemprop="hiringOrganization" content="Acme Operations SA">',
      '<span itemprop="hiringOrganization" itemscope itemtype="http://schema.org/Organization"><span itemprop="employee" itemscope itemtype="http://schema.org/Person"><span itemprop="name">Jane Example</span></span><meta itemprop="name" content="Acme Operations SA"></span>',
    );
    for (const html of [page, contact, first, employee]) {
      const raw = read(html);
      expect(raw.title).toBe('Platform Engineer');
      expect(raw.companyName).toBe('Acme Operations SA');
      const { descriptionHtml: _, ...fields } = raw;
      const stored = JSON.stringify(fields);
      for (const person of ['Jane Example', 'jane.example@example.com', '+41 21 000 00 00']) {
        expect(stored).not.toContain(person);
      }
    }
  });

  it('keeps the posting when its description’s own HTML is broken (review round 1)', () => {
    const description = '<span class="jobdescription"><p><strong>Location:</strong>';
    const stray = page.replace(description, `${description}</div>`);
    const unclosed = page.replace(description, `${description}<div>`);
    for (const html of [stray, unclosed]) {
      const raw = read(html);
      expect(raw.title).toBe('Platform Engineer');
      expect(raw.companyName).toBe('Acme Operations SA');
      expect(raw.locations).toEqual([
        { text: 'Lausanne, CH', city: 'Lausanne', region: undefined, country: 'CH' },
      ]);
      expect(raw.descriptionHtml).toContain('You will run the build platform.');
    }
  });

  it('reads a hostile page of long tags in under 25 times a plain page’s time (review rounds 1, 2)', () => {
    // No wall-clock bound (a shared runner is many times slower): ratios to a plain page of the
    // same size. The runs take turns (plain, hostile, items, plain, …), so a burst of load slows
    // every kind alike, and each kind keeps its best of five. Pages of 5 MiB (the adapter's
    // limit), so a bound of 25 times the plain page's time (25 ms at least) still fails the old
    // code: its lookahead from every `<` took 1.86 s on the hostile page against 14 ms for the
    // plain one (625 ms allowed); at 1 MiB it took 366 ms and would pass. The old check of every
    // item found so far ran for minutes on the page of items (over the 60 s timeout).
    const SIZE = 5 * 1024 * 1024;
    const sized = (unit: string) =>
      page.replace(
        '<div class="jobDisplay">',
        `<div class="jobDisplay">${unit.repeat(Math.floor(SIZE / unit.length) - 10)}`,
      );
    const pages = {
      plain: sized(`<p>${' x'.repeat(990)}</p>`),
      hostile: sized(`<${'a'.repeat(30)}${' x'.repeat(980)}`),
      // Many small items (the old check of every item found so far grew with the square).
      items: sized('<i itemscope></i>'),
    };
    expect(pages.hostile.length).toBeLessThanOrEqual(SIZE + page.length);
    const best = { plain: Infinity, hostile: Infinity, items: Infinity };
    for (let run = 0; run < 5; run += 1) {
      for (const kind of ['plain', 'hostile', 'items'] as const) {
        const started = performance.now();
        successFactorsPosting(pages[kind], NOW);
        best[kind] = Math.min(best[kind], performance.now() - started);
      }
    }
    const plainTime = Math.max(best.plain, 25);
    expect(best.hostile).toBeLessThan(25 * plainTime);
    expect(best.items).toBeLessThan(25 * plainTime);
    // Thousands of items are not a job page.
    expect(successFactorsPosting(pages.items, NOW)).toBeUndefined();
  }, 60_000);

  it('takes comments, scripts and styles out whatever their case', () => {
    const upper = page
      .replace(
        '<script type="text/javascript">window.jobTitle',
        '<SCRIPT type="text/javascript">window.jobTitle',
      )
      .replace("</div>';</script>", "</div>';</SCRIPT>");
    expect(read(upper).title).toBe('Platform Engineer');
  });

  it('reads a place as Career Site Builder writes it, and never a street address', () => {
    const at = (value: string) => page.replace('content="Lausanne, CH"', `content="${value}"`);
    expect(read(at('Pune, Maharashtra, IN')).locations).toEqual([
      { text: 'Pune, Maharashtra, IN', city: 'Pune', region: 'Maharashtra', country: 'IN' },
    ]);
    for (const street of [
      '1 Example Street, Lausanne, CH',
      'Avenue Example 12, 1000 Lausanne',
      'Lausanne',
      // Review round 1: a street's name, not a city.
      'Bahnhofstrasse, CH',
      'Example Road, GB',
      'Rue Example, FR',
    ]) {
      expect(read(at(street)).locations, street).toEqual([]);
    }
    // Review rounds 1 and 2: a code that is also a US state's or a Canadian province's. When the
    // country packs know the place ("San Jose, CA" is the US; "Bengaluru, IN" is India), it is
    // kept as text only, for them to read in classification.
    for (const known of ['Bengaluru, IN', 'Pune, IN', 'San Jose, CA', 'Chicago, IL']) {
      expect(read(at(known)).locations, known).toEqual([{ text: known }]);
    }
    // When they do not, a code that is a country stays one...
    for (const [text, city, country] of [
      ['Berlin, DE', 'Berlin', 'DE'],
      ['Amsterdam, NL', 'Amsterdam', 'NL'],
      ['Bogota, CO', 'Bogota', 'CO'],
      ['Jakarta, ID', 'Jakarta', 'ID'],
      ['Valletta, MT', 'Valletta', 'MT'],
      ['Lima, PE', 'Lima', 'PE'],
      ['Buenos Aires, AR', 'Buenos Aires', 'AR'],
      ['Casablanca, MA', 'Casablanca', 'MA'],
      ['Tunis, TN', 'Tunis', 'TN'],
      ['Panama City, PA', 'Panama City', 'PA'],
    ] as const) {
      expect(read(at(text)).locations, text).toEqual([{ text, city, country }]);
    }
    // ...and one that is no country is its province's (the packs know no Canadian place).
    expect(read(at('Toronto, ON')).locations).toEqual([
      { text: 'Toronto, ON', city: 'Toronto', region: 'ON', country: 'CA' },
    ]);
    // (A US state that is no country is the packs' to read, whatever the city.)
    expect(read(at('Smallville, TX')).locations).toEqual([{ text: 'Smallville, TX' }]);
    // An unambiguous code keeps its country.
    expect(read(at('London, GB')).locations).toEqual([
      { text: 'London, GB', city: 'London', country: 'GB' },
    ]);
    expect(read(at('San Jose, CA, US')).locations).toEqual([
      { text: 'San Jose, CA, US', city: 'San Jose', region: 'CA', country: 'US' },
    ]);
    // "Remote" is no city.
    expect(read(at('Remote, GB')).locations).toEqual([{ text: 'Remote, GB', country: 'GB' }]);
    // A posting that names its locality and country is read from those.
    const parts = page.replace(
      '<meta itemprop="streetAddress" content="Lausanne, CH">',
      '<meta itemprop="streetAddress" content="1 Example Street"><meta itemprop="addressLocality" content="Lausanne"><meta itemprop="addressCountry" content="CH">',
    );
    expect(read(parts).locations).toEqual([{ city: 'Lausanne', region: undefined, country: 'CH' }]);
  });

  it('leaves an ambiguous code to the country packs, which read the text (review round 1)', () => {
    const at = (value: string) => page.replace('content="Lausanne, CH"', `content="${value}"`);
    const countries = (value: string) =>
      readJobPlaces((read(at(value)).locations ?? []) as FeedPlace[]).countries;
    // What classification makes of the text-only places (#378's packs, unchanged here).
    expect(countries('Bengaluru, IN')).toEqual(['IN']);
    expect(countries('Pune, IN')).toEqual(['IN']);
    expect(countries('San Jose, CA')).toEqual(['US']);
    expect(countries('Chicago, IL')).toEqual(['US']);
    expect(countries('London, GB')).toEqual(['GB']);
    // Review round 2: the packs know no German, Dutch or Canadian place; the reader's code stands.
    expect(countries('Berlin, DE')).toEqual(['DE']);
    expect(countries('Amsterdam, NL')).toEqual(['NL']);
    expect(countries('Toronto, ON')).toEqual(['CA']);
    // Panama City, Florida is "FL"; "PA" after it is Panama (there is no Panama City in
    // Pennsylvania), and the packs know neither.
    expect(countries('Panama City, PA')).toEqual(['PA']);
  });

  it('says remote only when the posting does, and gives no pay', () => {
    expect(read(page).workplace).toBeUndefined();
    const remote = page.replace(
      '<meta itemprop="datePosted"',
      '<meta itemprop="jobLocationType" content="TELECOMMUTE"><meta itemprop="datePosted"',
    );
    expect(read(remote).workplace).toBe('remote');
    const paid = page.replace(
      '<meta itemprop="datePosted"',
      '<span itemprop="baseSalary" itemscope><meta itemprop="currency" content="CHF"><meta itemprop="value" content="2000"></span><meta itemprop="datePosted"',
    );
    expect(read(paid).salary).toBeUndefined();
    const typed = page.replace(
      '<meta itemprop="datePosted"',
      '<meta itemprop="employmentType" content="INTERN"><meta itemprop="datePosted"',
    );
    expect(read(typed).employmentType).toBe('internship');
  });

  it('reads no posting from a page with none, several, or an element that never closes', () => {
    expect(
      successFactorsPosting('<html><body><h1>Careers</h1></body></html>', NOW),
    ).toBeUndefined();
    const twice = page.replace(
      '</body>',
      `${/<div class="jobDisplayShell"[\s\S]*?<\/div>/.exec(page)?.[0]}</body>`,
    );
    expect(successFactorsPosting(twice, NOW)).toBeUndefined();
    // The posting's element, or its description, cut short.
    expect(
      successFactorsPosting(page.slice(0, page.indexOf('<div id="footer">') - 7), NOW),
    ).toBeUndefined();
    const open = page.replace(
      '<span class="jobdescription"><p>The same text',
      '<span class="jobdescription"><span><p>The same text',
    );
    expect(successFactorsPosting(open, NOW)).toBeUndefined();
    // A comment or a script that never closes.
    expect(successFactorsPosting(page.replace('-->', ''), NOW)).toBeUndefined();
  });

  it('gives `expired` for a posting whose own `validThrough` has passed', () => {
    const until = (date: string) =>
      page.replace(
        '<meta itemprop="datePosted"',
        `<meta itemprop="validThrough" content="${date}"><meta itemprop="datePosted"`,
      );
    expect(successFactorsPosting(until('2026-12-01'), NOW)).toBe('expired');
    expect(read(until('2027-01-31')).title).toBe('Platform Engineer');
  });
});

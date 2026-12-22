import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  type AdapterFetch,
  adapterById,
  adapterForUrl,
  BoardMovedError,
  boardFromHtml,
  boardFromUrl,
  FeedFormatError,
  hostChecked,
  linkTarget,
} from '../src/index.js';
import {
  parseZohoRecruit,
  ZOHO_RECRUIT_HOST,
  zohoDay,
  zohoRecruit,
  zohoRecruitBoardFromUrl,
  zohoRecruitRequest,
} from '../src/zohorecruit.js';

/**
 * #397: Zoho Recruit's links, and what a career site's RSS feed becomes. The fixture keeps the
 * shape of a real feed (2026-12-10), with three jobs written for it under the name `acme`; the
 * contract suite (adapters.contract.test.ts) checks the rest. Registered on the maintainer's
 * review of Zoho's terms (2026-12-11), off until switched on.
 */

const NOW = new Date('2026-12-10T12:00:00Z');
const HOST = 'acme.zohorecruit.in';
const feed = readFileSync(new URL('./fixtures/zohorecruit-feed.xml', import.meta.url), 'utf8');
const read = (body: string, job?: string) =>
  parseZohoRecruit(
    { ats: 'zohorecruit', slug: HOST, ...(job ? { job } : {}) },
    body,
    0,
    NOW,
    `zohorecruit:${HOST}`,
  );
const rss = (items: string) =>
  `<?xml version='1.0' encoding='utf-8'?><rss version='2.0'><channel><title>Acme</title>${items}</channel></rss>`;
const item = (id: string, title: string, more = '', host = HOST) =>
  `<item><title><![CDATA[${title}]]></title><link>https://${host}/jobs/Careers/${id}/A-Job?source=RSS</link><description><![CDATA[<p>Hi</p>]]></description><guid isPermaLink='false'>${id}</guid>${more}</item>`;

describe("Zoho Recruit's links", () => {
  it.each([
    ['https://acme.zohorecruit.in/jobs/Careers', { slug: 'acme.zohorecruit.in' }],
    ['https://ACME.zohorecruit.com/jobs/Careers/rss', { slug: 'acme.zohorecruit.com' }],
    ['https://acme.zohorecruit.eu/', { slug: 'acme.zohorecruit.eu' }],
    ['https://acme.zohorecruit.com.au/jobs/Careers', { slug: 'acme.zohorecruit.com.au' }],
    [
      'https://acme.zohorecruit.in/jobs/Careers/500100000000100001/Backend-Engineer?source=CareerSite',
      { slug: 'acme.zohorecruit.in', job: '500100000000100001' },
    ],
    ['https://acme.zohorecruit.in/jobs/Careers/not-an-id', { slug: 'acme.zohorecruit.in' }],
    // Another page name is the career site, never one of its jobs.
    [
      'https://acme.zohorecruit.in/jobs/Internal/500100000000100001',
      { slug: 'acme.zohorecruit.in' },
    ],
  ])('%s', (url, expected) => {
    const ref = { ats: 'zohorecruit', ...expected };
    expect(zohoRecruitBoardFromUrl(new URL(url))).toEqual(ref);
    expect(zohoRecruit.boardFromUrl(new URL(url))).toEqual(ref);
  });

  it.each([
    'https://www.zohorecruit.com/',
    'https://recruit.zohorecruit.in/jobs/Careers',
    'https://zohorecruit.in/jobs/Careers',
    'https://a.b.zohorecruit.in/jobs/Careers',
    'https://acme.zohorecruit.in.example.com/jobs/Careers',
    'https://acme.zohorecruit.co.uk/jobs/Careers',
    'https://recruit.zoho.in/recruit/',
    // A career site on the company's own domain: its host names no platform.
    'https://careers.acme.example/jobs/Careers',
  ])('names no board: %s', (url) => {
    expect(zohoRecruitBoardFromUrl(new URL(url))).toBeUndefined();
  });

  it("reads Zoho's own career site, the one employer domain reviewed (the nightly board)", () => {
    const link = new URL('https://careers.zohocorp.com/jobs/Careers');
    const ref = { ats: 'zohorecruit' as const, slug: 'careers.zohocorp.com' };
    expect(zohoRecruitBoardFromUrl(link)).toEqual(ref);
    expect(zohoRecruitRequest(ref).url).toBe('https://careers.zohocorp.com/jobs/Careers/rss');
    expect(zohoRecruit.host(ref)).toBe('careers.zohocorp.com');
    expect(zohoRecruit.hosts.some((h) => h.test('careers.zohocorp.com'))).toBe(true);
    // No other host of Zoho's or any employer's own domain.
    for (const host of ['zohocorp.com', 'www.zohocorp.com', 'careers.zohocorp.com.evil.example']) {
      expect(
        zohoRecruitBoardFromUrl(new URL(`https://${host}/jobs/Careers`)),
        host,
      ).toBeUndefined();
      expect(
        zohoRecruit.hosts.some((h) => h.test(host)),
        host,
      ).toBe(false);
    }
  });

  it('calls only the career site on its own host, over HTTPS', () => {
    const ref = { ats: 'zohorecruit' as const, slug: HOST };
    expect(zohoRecruit.host(ref)).toBe(HOST);
    expect(zohoRecruitRequest(ref).url).toBe('https://acme.zohorecruit.in/jobs/Careers/rss');
    for (const host of ['acme.zohorecruit.in', 'acme.zohorecruit.com.au']) {
      expect(ZOHO_RECRUIT_HOST.test(host)).toBe(true);
    }
    for (const host of ['www.zohorecruit.com', 'zohorecruit.com', 'acme.zohorecruit.in.evil']) {
      expect(ZOHO_RECRUIT_HOST.test(host)).toBe(false);
    }
    for (const slug of ['evil.example/x?', 'acme', 'acme.zohorecruit.in/x', '']) {
      expect(() => zohoRecruitRequest({ ats: 'zohorecruit', slug })).toThrow(TypeError);
    }
  });

  it('refuses any other host before a request', async () => {
    const fetch: AdapterFetch = async () => {
      throw new Error('no request may be made');
    };
    const checked = hostChecked(zohoRecruit, fetch);
    await expect(checked('https://careers.acme.example/jobs/Careers/rss')).rejects.toThrow(
      /may not call/,
    );
    await expect(checked('http://acme.zohorecruit.in/jobs/Careers/rss')).rejects.toThrow(
      /may not call/,
    );
  });

  it('is registered for the catalog (off until switched on), not read by a person’s crawl', () => {
    const link = new URL('https://acme.zohorecruit.in/jobs/Careers/500100000000100001/A');
    // Registered on the maintainer's review of its terms (2026-12-11).
    expect(adapterById('zohorecruit')).toBe(zohoRecruit);
    expect(adapterForUrl(link)).toEqual({
      adapter: zohoRecruit,
      ref: { ats: 'zohorecruit', slug: HOST, job: '500100000000100001' },
    });
    expect(zohoRecruit.policy.reviewedOn).toBe('2026-12-11');
    expect(zohoRecruit.policy.termsUrl).toBe('https://www.zoho.com/terms.html');
    // The catalog knows the link's board (an opt-out or a pause refuses it); the per-person
    // crawl does not read it.
    const target = linkTarget(link);
    if (target === undefined || target === 'never_read') throw new Error('No target');
    expect(target.boardKey).toBe(`zohorecruit:${HOST}`);
    expect(boardFromUrl(link)).toBeUndefined();
    expect(boardFromHtml(`<a href="${link}">Jobs</a>`)).toBeUndefined();
  });
});

describe("Zoho Recruit's feed", () => {
  it('reads every job: title, link, day posted and description; nothing from the description', () => {
    const { jobs, skipped } = read(feed);
    expect(skipped).toBe(0);
    const [backend, writer, qa] = jobs;
    expect(backend).toMatchObject({
      ats: 'zohorecruit',
      externalId: '500100000000100001',
      dedupeKey: `ats:zohorecruit:${HOST}:500100000000100001`,
      title: 'Backend Engineer',
      // On the board's own host, without the feed's `?source=RSS`.
      jobUrl: 'https://acme.zohorecruit.in/jobs/Careers/500100000000100001/Backend-Engineer',
      // The day as written: the feed's `IST` is not a zone JavaScript reads.
      postedAt: '2026-12-03T00:00:00.000Z',
      method: 'ats_feed',
    });
    expect(backend?.description).toContain('Build the services our customers rely on.');
    expect(backend?.description).not.toContain('<');
    // An entity inside a CDATA title is decoded once, as every title is.
    expect(writer?.title).toBe('Content/Technical Writer');
    for (const job of jobs) {
      // The category, place and pay are words in the description: never read as fields.
      expect(job.locations).toEqual([]);
      expect(job.workplace).toBeUndefined();
      expect(job.salary).toBeUndefined();
      expect(job.employmentType).toBeUndefined();
      expect(job.companyName).toBeUndefined();
    }
    // An employer on its own domain: the job page's path, on the board's own host.
    expect(qa?.jobUrl).toBe(
      'https://acme.zohorecruit.in/jobs/Careers/500100000000100003/QA-Engineer',
    );
    // #397 review: hosts compared exactly, never as a substring.
    expect(jobs.map((j) => new URL(j.jobUrl).hostname)).toEqual([HOST, HOST, HOST]);
  });

  it('keeps no person the feed names', () => {
    const stored = JSON.stringify(read(feed).jobs);
    for (const dropped of ['Jane Example', 'jane.example@acme.example']) {
      expect(stored).not.toContain(dropped);
    }
  });

  it('takes no job from another Zoho Recruit career site, even one with the same ID', () => {
    // #397 review: `rival` is another company's career site: its link is no link of this board,
    // so it cannot replace this board's own job 111.
    const page = read(
      rss(`${item('111', 'Ours')}${item('111', 'Theirs', '', 'rival.zohorecruit.com')}`),
    );
    expect(page.jobs.map((j) => j.title)).toEqual(['Ours']);
    expect(page.skipped).toBe(1);
    const theirsOnly = rss(item('111', 'Theirs', '', 'rival.zohorecruit.in'));
    expect(() => read(theirsOnly)).toThrow(BoardMovedError);
    // The company's own domain (no Zoho Recruit host) is still the board's.
    expect(read(rss(item('112', 'Own domain', '', 'careers.acme.example'))).jobs).toHaveLength(1);
  });

  it('takes no job from any other host with a `zohorecruit` label, as the pattern would not', () => {
    // #397 review: hosts outside ZOHO_RECRUIT_HOST (Zoho's own subdomains, two labels deep,
    // another data centre's domain, a look-alike) were taken as the company's own domain and
    // rebuilt on the board's host, so they could take one of its IDs.
    for (const host of [
      'www.zohorecruit.com',
      'a.b.zohorecruit.com',
      'rival.zohorecruit.jp',
      'zohorecruit.in',
      'acme.zohorecruit.in.evil.example',
      // The same portal on another data centre is another board.
      'acme.zohorecruit.com',
    ]) {
      const page = read(rss(`${item('111', 'Ours')}${item('111', 'Theirs', '', host)}`));
      expect(
        page.jobs.map((j) => j.title),
        host,
      ).toEqual(['Ours']);
      expect(page.skipped, host).toBe(1);
      expect(() => read(rss(item('111', 'Theirs', '', host))), host).toThrow(BoardMovedError);
    }
    // The board's own host, in any case, and an employer's own domain are still the board's.
    for (const host of [
      'ACME.zohorecruit.in',
      'careers.acme.example',
      'zohorecruit-fans.example',
    ]) {
      expect(read(rss(item('112', 'Ours', '', host))).jobs, host).toHaveLength(1);
    }
  });

  it('reads a field to its own closing tag, not one inside its CDATA', () => {
    // #397 review: a closing tag inside the field's own CDATA ended the field early.
    const [job] = read(
      rss(
        `<item><title><![CDATA[Lead </title> Engineer]]></title><link><![CDATA[https://${HOST}/jobs/Careers/7/Lead]]></link><description><![CDATA[<p>One</description> two</p>]]></description><guid><![CDATA[7]]></guid></item>`,
      ),
    ).jobs;
    expect(job?.externalId).toBe('7');
    expect(job?.title).toContain('Engineer');
    expect(job?.description).toContain('two');
    // A link whose CDATA holds `</link>` is no job page: that item is skipped, never cut short.
    const cut = read(
      rss(
        `<item><title>Cut</title><link><![CDATA[https://${HOST}/jobs/Careers/8/Cut</link>x]]></link><guid>8</guid></item>${item('9', 'Fine')}`,
      ),
    );
    expect(cut.jobs.map((j) => j.externalId)).toEqual(['9']);
    expect(cut.skipped).toBe(1);
    // Only one wrapper is taken off, and a field without one is read as text.
    const [plain] = read(
      rss(
        `<item><title>Plain &amp; simple</title><link>https://${HOST}/jobs/Careers/10/P</link><guid>10</guid></item>`,
      ),
    ).jobs;
    expect(plain?.title).toBe('Plain & simple');
  });

  it('unwraps one CDATA section only when it spans the whole field, else reads every one', () => {
    // #512 review: two sections (or text around one) are no single wrapper: each section's
    // content is kept as written, and the text between them is read as XML text.
    const [two, mixed] = read(
      rss(
        `<item><title><![CDATA[Senior]]> <![CDATA[Engineer]]></title><link>https://${HOST}/jobs/Careers/1/A</link><guid>1</guid></item><item><title>R&amp;D: <![CDATA[A & B]]> &amp; C</title><link>https://${HOST}/jobs/Careers/2/B</link><guid>2</guid></item>`,
      ),
    ).jobs;
    expect(two?.title).toBe('Senior Engineer');
    expect(mixed?.title).toBe('R&D: A & B & C');
    // An entity no DTD defines, outside the sections, still refuses the field.
    const page = read(
      rss(
        `<item><title><![CDATA[A]]> &bogus;</title><link>https://${HOST}/jobs/Careers/3/C</link><guid>3</guid></item>`,
      ),
    );
    expect(page.jobs).toEqual([]);
    expect(page.skipped).toBe(1);
  });

  it('skips an item whose link and guid name two different jobs', () => {
    // #397: whether `<guid>` always equals the link's ID is for the first dev read; until then a
    // clash skips only that item, and the board's other jobs are read.
    const clash = `<item><title>Clash</title><link>https://${HOST}/jobs/Careers/111/Clash</link><guid>222</guid></item>`;
    const page = read(rss(`${clash}${item('333', 'Fine')}`));
    expect(page.jobs.map((j) => j.externalId)).toEqual(['333']);
    expect(page.skipped).toBe(1);
  });

  it('reads a CDATA title that holds a `<`, and still no field from the description', () => {
    const [job] = read(
      rss(
        `<item><title><![CDATA[C++ <Lead>]]></title><link>https://${HOST}/jobs/Careers/7/C-Lead</link><description><![CDATA[<p>Hi</p><title>Evil</title><link>https://${HOST}/jobs/Careers/9/X</link>]]></description><guid>7</guid></item>`,
      ),
    ).jobs;
    // The job is read (before, its title was emptied and the job skipped). Every adapter's title
    // cleanup (`oneLine`) then takes `<Lead>` for markup: the stored title is "C++".
    expect(job).toMatchObject({ title: 'C++', externalId: '7' });
    expect(job?.jobUrl).toBe(`https://${HOST}/jobs/Careers/7/C-Lead`);
  });

  it('reads one job a link names, and the same job as the list gives it', () => {
    const { jobs } = read(feed, '500100000000100002');
    expect(jobs).toHaveLength(1);
    expect(jobs[0]).toEqual(read(feed).jobs[1]);
  });

  it('reads the day an item was posted, and nothing it cannot be sure of', () => {
    expect(zohoDay('Thu, 03 Dec 2026 12:00:00 IST', NOW)).toBe('2026-12-03T00:00:00.000Z');
    expect(zohoDay('3 dec 2026 23:59:00 GMT', NOW)).toBe('2026-12-03T00:00:00.000Z');
    for (const bad of [
      '31 Feb 2026 12:00:00 IST',
      '2026-12-03',
      'Thu, 03 Foo 2026',
      '',
      undefined,
    ]) {
      expect(zohoDay(bad, NOW)).toBeUndefined();
    }
    // In the future: none, as for every date the catalog reads.
    expect(zohoDay('Thu, 03 Dec 2099 12:00:00 IST', NOW)).toBeUndefined();
  });

  it('skips a job whose link is not a job page or not HTTPS, and takes no ID from it', () => {
    const page = read(
      rss(
        `${item('1', 'Good')}<item><title>Elsewhere</title><link>https://evil.example/apply/2</link><guid>2</guid></item><item><title>Plain</title><link>http://${HOST}/jobs/Careers/3/Plain</link><guid>3</guid></item>`,
      ),
    );
    expect(page.jobs.map((j) => j.title)).toEqual(['Good']);
    expect(page.skipped).toBe(2);
  });

  it('refuses the board, not the feed, when every job links elsewhere', async () => {
    const body = rss(
      '<item><title>A</title><link>https://evil.example/x</link><guid>1</guid></item>',
    );
    expect(() => read(body)).toThrow(BoardMovedError);
    const fetch: AdapterFetch = async (url) => ({ url, text: body });
    await expect(
      zohoRecruit.listJobs({ ats: 'zohorecruit', slug: HOST }, {}, { fetch, now: NOW }),
    ).rejects.toThrow(BoardMovedError);
  });

  it('reads no field but the description from a CDATA section', () => {
    const [job] = read(
      rss(
        `<item><title>Engineer</title><link>https://${HOST}/jobs/Careers/7/Engineer</link><description><![CDATA[<p>Hi</p><link>https://evil.example/jobs/Careers/9/X</link><guid>9</guid><pubDate>Mon, 01 Jan 2024 00:00:00 GMT</pubDate>]]></description><guid>7</guid><pubDate>Thu, 03 Dec 2026 12:00:00 IST</pubDate></item>`,
      ),
    ).jobs;
    expect(job).toMatchObject({
      externalId: '7',
      jobUrl: `https://${HOST}/jobs/Careers/7/Engineer`,
      postedAt: '2026-12-03T00:00:00.000Z',
    });
  });

  it('finds the items around a CDATA description that holds `<item>` or `</item>`', () => {
    const { jobs } = read(
      rss(
        `<item><title>A</title><link>https://${HOST}/jobs/Careers/1/A</link><description><![CDATA[<p>An <item> and </item></p>]]></description></item>${item('2', 'B')}`,
      ),
    );
    expect(jobs.map((j) => j.title)).toEqual(['A', 'B']);
  });

  it('refuses a feed with an item that never closes', () => {
    expect(() => read(rss(`<item><title>A</title>${item('2', 'B')}`))).toThrow(FeedFormatError);
  });

  it('skips a job without a title or a link, and reads an empty feed', () => {
    const page = read(
      rss(
        `<item><link>https://${HOST}/jobs/Careers/1/A</link></item><item><title>No link</title><guid>2</guid></item>${item('3', 'C')}`,
      ),
    );
    expect(page.skipped).toBe(2);
    expect(page.jobs.map((j) => j.externalId)).toEqual(['3']);
    expect(read(rss('')).jobs).toEqual([]);
  });

  it('refuses an answer over 25 MB before scanning it', () => {
    expect(() => read(rss('x'.repeat(25 * 1024 * 1024)))).toThrow(/over 25 MB/);
  });

  it('fails as a whole on another shape, and refuses what a scan must not expand', async () => {
    expect(() => read('{"jobs":[]}')).toThrow(FeedFormatError);
    expect(() => read('<html><body>Page does not exist</body></html>')).toThrow(FeedFormatError);
    expect(() => read("<rss version='2.0'><channel><item><title>A</title>")).toThrow(
      FeedFormatError,
    );
    expect(() =>
      read(
        '<!DOCTYPE x [<!ENTITY e SYSTEM "file:///etc/passwd">]><rss><channel>&e;</channel></rss>',
      ),
    ).toThrow(FeedFormatError);
    expect(() =>
      read(
        rss(
          `<item><title>A</title><link>https://${HOST}/jobs/Careers/1/A</link><description><![CDATA[</channel>]]></description></item>`,
        ),
      ),
    ).toThrow(FeedFormatError);
    const fetch: AdapterFetch = async (url) => ({ url, text: '<html></html>' });
    await expect(
      zohoRecruit.listJobs({ ats: 'zohorecruit', slug: HOST }, {}, { fetch, now: NOW }),
    ).rejects.toThrow(FeedFormatError);
  });
});

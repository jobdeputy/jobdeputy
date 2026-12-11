import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  type AdapterFetch,
  adapterForUrl,
  boardFromHtml,
  boardFromUrl,
  FeedFormatError,
  linkTarget,
} from '../src/index.js';
import {
  PERSONIO_HOST,
  parsePersonio,
  personio,
  personioBoardFromUrl,
  personioRequest,
} from '../src/personio.js';

/**
 * #395: Personio's links, and what a career page's XML feed becomes. The fixture keeps the shape
 * of a real feed (2026-12-10), with three positions written for it under the name `acme`; the
 * contract suite (adapters.contract.test.ts) checks the rest. Built, not registered: nothing that
 * runs reaches it until the maintainer has reviewed Personio's terms.
 */

const NOW = new Date('2026-12-10T12:00:00Z');
const feed = readFileSync(new URL('./fixtures/personio-feed.xml', import.meta.url), 'utf8');
const read = (body: string, job?: string) =>
  parsePersonio(
    { ats: 'personio', slug: 'acme', ...(job ? { job } : {}) },
    body,
    0,
    NOW,
    'personio:acme',
  );
const xml = (positions: string) =>
  `<?xml version="1.0" encoding="UTF-8"?><workzag-jobs>${positions}</workzag-jobs>`;

describe("Personio's links", () => {
  it.each([
    ['https://acme.jobs.personio.de/', { ats: 'personio', slug: 'acme' }],
    ['https://acme.jobs.personio.de/xml?language=en', { ats: 'personio', slug: 'acme' }],
    ['https://ACME.jobs.personio.com/?language=de', { ats: 'personio', slug: 'acme' }],
    [
      'https://acme.jobs.personio.de/job/2919711',
      { ats: 'personio', slug: 'acme', job: '2919711' },
    ],
    [
      'https://acme.jobs.personio.com/job/2919711?display=en#apply',
      { ats: 'personio', slug: 'acme', job: '2919711' },
    ],
    ['https://acme.jobs.personio.de/job/not-an-id', { ats: 'personio', slug: 'acme' }],
  ])('%s', (url, expected) => {
    expect(personioBoardFromUrl(new URL(url))).toEqual(expected);
    expect(personio.boardFromUrl(new URL(url))).toEqual(expected);
  });

  it.each([
    'https://www.personio.de/',
    'https://jobs.personio.de/',
    'https://acme.personio.de/',
    'https://a.b.jobs.personio.de/',
    'https://acme.jobs.personio.de.example.com/',
    'https://developer.personio.de/docs/integration-of-open-positions',
  ])('names no board: %s', (url) => {
    expect(personioBoardFromUrl(new URL(url))).toBeUndefined();
  });

  it('calls only the career page on its `.de` host, over HTTPS', () => {
    expect(personio.host({ ats: 'personio', slug: 'acme' })).toBe('acme.jobs.personio.de');
    expect(PERSONIO_HOST.test('acme.jobs.personio.de')).toBe(true);
    // A `.com` link is the same page; its requests go to the documented `.de` address.
    expect(PERSONIO_HOST.test('acme.jobs.personio.com')).toBe(false);
    expect(personioRequest({ ats: 'personio', slug: 'acme' }).url).toBe(
      'https://acme.jobs.personio.de/xml?language=en',
    );
    for (const slug of ['evil.example/x?', 'a.b', '']) {
      expect(() => personioRequest({ ats: 'personio', slug })).toThrow(TypeError);
    }
  });

  it('is reached by nothing that runs: not the registry, not a person’s crawl', () => {
    const link = new URL('https://acme.jobs.personio.de/job/2919711');
    expect(adapterForUrl(link)).toBeUndefined();
    expect(linkTarget(link)).toBeUndefined();
    expect(boardFromUrl(link)).toBeUndefined();
    expect(boardFromHtml(`<a href="${link}">Jobs</a>`)).toBeUndefined();
  });
});

describe("Personio's feed", () => {
  it('reads every position: title, offices, type, description, link and date', () => {
    const { jobs, skipped } = read(feed);
    expect(skipped).toBe(0);
    const [full, part, student] = jobs;
    expect(full).toMatchObject({
      ats: 'personio',
      externalId: '2919711',
      dedupeKey: 'ats:personio:acme:2919711',
      companyName: 'Acme GmbH',
      // The position's own name, not a section's.
      title: 'Senior Software Engineer (d/f/m)',
      locations: [{ text: 'Berlin' }, { text: 'Munich' }],
      employmentType: 'full_time',
      // Built from the ID on the documented host, whatever address the feed links.
      jobUrl: 'https://acme.jobs.personio.de/job/2919711',
      postedAt: '2026-12-03T10:48:56.000Z',
      method: 'ats_feed',
    });
    expect(full?.description).toContain('Build the product with us');
    expect(full?.description).toContain('Distributed systems');
    expect(full?.description).not.toContain('<');
    // Permanent and part-time is part time; a working student is an internship.
    expect(part).toMatchObject({ employmentType: 'part_time', locations: [{ text: 'Dublin' }] });
    expect(student).toMatchObject({ employmentType: 'internship' });
    // Without a combined description, the sections under their headings.
    expect(part?.description).toContain('The role');
    expect(part?.description).toContain('Help our customers succeed.');
    // The feed has no pay and no workplace.
    for (const job of jobs) {
      expect(job.salary).toBeUndefined();
      expect(job.workplace).toBeUndefined();
    }
  });

  it('keeps no person the feed names, nor its keywords or grading', () => {
    const stored = JSON.stringify(read(feed).jobs);
    for (const dropped of ['Jane Example', 'jane.example@acme.example', 'TypeScript,Node', '5-7']) {
      expect(stored).not.toContain(dropped);
    }
  });

  it('reads one position a link names, and the same job as the list gives it', () => {
    const { jobs } = read(feed, '2919712');
    expect(jobs).toHaveLength(1);
    expect(jobs[0]).toEqual(read(feed).jobs[1]);
  });

  it('refuses a feed with a position that never closes', () => {
    expect(() =>
      read(xml('<position><id>1</id><name>A</name><position><id>2</id><name>B</name></position>')),
    ).toThrow(FeedFormatError);
  });

  it('reads no field but the description from a CDATA section', () => {
    const [job] = read(
      xml(
        '<position><id>7</id><name>Engineer</name><office>Berlin</office><jobDescriptionCombined><![CDATA[<p>Hi</p><createdAt>2024-01-01T00:00:00+00:00</createdAt><office>Nowhere</office><subcompany>Evil Ltd</subcompany>]]></jobDescriptionCombined><createdAt>2026-12-03T10:48:56+00:00</createdAt></position>',
      ),
    ).jobs;
    expect(job).toMatchObject({
      title: 'Engineer',
      locations: [{ text: 'Berlin' }],
      postedAt: '2026-12-03T10:48:56.000Z',
    });
    expect(job?.companyName).toBeUndefined();
    expect(job?.description).toContain('Hi');
  });

  it('reads a name wrapped in CDATA, decoded once', () => {
    const [job] = read(
      xml(
        '<position><id>7</id><name><![CDATA[Engineer & Co]]></name><office>Berlin</office></position>',
      ),
    ).jobs;
    expect(job?.title).toBe('Engineer & Co');
  });

  it('finds the positions around a CDATA description that holds `<position>`', () => {
    const { jobs } = read(
      xml(
        '<position><id>7</id><name>A</name><jobDescriptions><jobDescription><name>X</name><value><![CDATA[<p>Open <position> and </position></p>]]></value></jobDescription></jobDescriptions></position><position><id>8</id><name>B</name></position>',
      ),
    );
    expect(jobs.map((j) => j.title)).toEqual(['A', 'B']);
  });

  it('maps a contract to its type', () => {
    const one = (employmentType: string, schedule = 'full-time') =>
      read(
        xml(
          `<position><id>1</id><name>A</name><employmentType>${employmentType}</employmentType><schedule>${schedule}</schedule></position>`,
        ),
      ).jobs[0]?.employmentType;
    expect(one('permanent')).toBe('full_time');
    expect(one('permanent', 'full-or-part-time')).toBeUndefined();
    expect(one('intern')).toBe('internship');
    expect(one('trainee')).toBe('internship');
    expect(one('freelance')).toBe('contract');
    expect(one('fixed_term')).toBe('temporary');
  });

  it('skips a position without a name or an ID, and reads an empty list', () => {
    const page = read(
      xml(
        '<position><id>1</id></position><position><name>No ID</name></position><position><id>3</id><name>C</name></position>',
      ),
    );
    expect(page.skipped).toBe(2);
    expect(page.jobs.map((j) => j.externalId)).toEqual(['3']);
    expect(read('<?xml version="1.0"?><workzag-jobs/>').jobs).toEqual([]);
  });

  it('fails as a whole on another shape, and refuses what a scan must not expand', async () => {
    expect(() => read('{"positions":[]}')).toThrow(FeedFormatError);
    expect(() => read('<workzag-jobs><position><id>1</id>')).toThrow(FeedFormatError);
    expect(() =>
      read(
        '<!DOCTYPE x [<!ENTITY e SYSTEM "file:///etc/passwd">]><workzag-jobs>&e;</workzag-jobs>',
      ),
    ).toThrow(FeedFormatError);
    // #395 review: a position's closing tag inside a description's CDATA is text; the position
    // is found whole around it (the root's closing tag there is still refused).
    expect(
      read(
        xml(
          '<position><id>1</id><name>A</name><jobDescriptionCombined><![CDATA[</position>]]></jobDescriptionCombined></position>',
        ),
      ).jobs.map((j) => j.title),
    ).toEqual(['A']);
    expect(() =>
      read(
        xml(
          '<position><id>1</id><name>A</name><jobDescriptionCombined><![CDATA[</workzag-jobs>]]></jobDescriptionCombined></position>',
        ),
      ),
    ).toThrow(FeedFormatError);
    // The adapter passes the error on, for the visit to count as a changed format.
    const fetch: AdapterFetch = async (url) => ({ url, text: '<html></html>' });
    await expect(
      personio.listJobs({ ats: 'personio', slug: 'acme' }, {}, { fetch, now: NOW }),
    ).rejects.toThrow(FeedFormatError);
  });
});

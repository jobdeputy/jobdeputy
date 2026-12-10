import { S3Client } from '@aws-sdk/client-s3';
import type { HttpResponse } from '@jobdeputy/shared';
import type { APIGatewayProxyEventV2 } from 'aws-lambda';
import { readFixture } from './test-catalog-fixture.js';

/**
 * Dev stacks only (T06b): fixed public pages the crawl integration tests fetch, so they
 * never depend on someone else's site. Holds no data and reads nothing. Its URL is the
 * stack's own API, which resolves to public addresses like any website. #373: one exception,
 * `catalog/<slug>` (a route of its own), serves a test board's fake list from the documents bucket.
 */

const html = (
  statusCode: number,
  body: string,
  headers: Record<string, string> = {},
): HttpResponse => ({
  statusCode,
  headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', ...headers },
  body,
});

const jobs = Array.from(
  { length: 5 },
  (_, i) =>
    `<li><a href="/test-site/jobs/${i + 1}">Software Engineer ${i + 1}</a> · Pune, India · Full time · Posted 2026-09-2${i}</li>`,
).join('\n');

/** Two postings described with schema.org data (T07b), as search engines ask sites to. */
const postings = JSON.stringify([
  {
    '@context': 'https://schema.org',
    '@type': 'JobPosting',
    title: 'Backend Engineer',
    description:
      '<p>Build the APIs of Example Test Co.</p><ul><li>TypeScript</li><li>AWS</li></ul>',
    identifier: { '@type': 'PropertyValue', name: 'Example Test Co', value: 'BE-1' },
    datePosted: '2026-09-20',
    employmentType: 'FULL_TIME',
    hiringOrganization: { '@type': 'Organization', name: 'Example Test Co' },
    jobLocation: {
      '@type': 'Place',
      address: { '@type': 'PostalAddress', addressLocality: 'Pune', addressCountry: 'IN' },
    },
    url: '/test-site/jobs-schema-org/backend-engineer',
  },
  {
    '@context': 'https://schema.org',
    '@type': 'JobPosting',
    title: 'Data Engineer',
    description: 'Move data around. Synthetic posting for integration tests.',
    datePosted: '2026-09-22',
    jobLocationType: 'TELECOMMUTE',
    hiringOrganization: { '@type': 'Organization', name: 'Example Test Co' },
    url: '/test-site/jobs-schema-org/data-engineer',
  },
]).replaceAll('</', '<\\/');

/** A second company's careers page (#50): one job, in the US. */
const secondPostings = JSON.stringify([
  {
    '@context': 'https://schema.org',
    '@type': 'JobPosting',
    title: 'Platform Engineer',
    description: 'Run the platform. Synthetic posting for integration tests.',
    datePosted: '2026-11-20',
    employmentType: 'FULL_TIME',
    hiringOrganization: { '@type': 'Organization', name: 'Example Second Co' },
    jobLocation: {
      '@type': 'Place',
      address: {
        '@type': 'PostalAddress',
        addressLocality: 'Austin',
        addressRegion: 'TX',
        addressCountry: 'US',
      },
    },
    url: '/test-site/jobs-second/platform-engineer',
  },
]).replaceAll('</', '<\\/');

/**
 * #50: a list in the Simplify format, its links on this site: two companies we can read (the
 * first with two roles), one whose site we cannot read (skipped), one in Canada (not matched),
 * and one closed role.
 */
function list(host: string): HttpResponse {
  const at = (page: string) => `https://${host}/test-site/${page}`;
  const row = (
    company: string,
    title: string,
    locations: string[],
    url: string,
    active = true,
  ) => ({
    company_name: company,
    title,
    locations,
    url,
    active,
    is_visible: true,
    date_posted: 1795000000,
  });
  return {
    statusCode: 200,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
    body: JSON.stringify([
      row('Example Test Co', 'Backend Engineer', ['New York, NY'], at('jobs-schema-org')),
      row('Example Test Co', 'Data Engineer', ['Remote in USA'], at('jobs-schema-org')),
      row('Example Second Co', 'Platform Engineer', ['Austin, TX'], at('jobs-second')),
      row('Unreadable Co', 'Software Engineer', ['Boston, MA'], 'https://example.com/jobs/1'),
      row('Canada Co', 'Software Engineer', ['Toronto, ON'], at('jobs')),
      row('Closed Co', 'Software Engineer', ['Denver, CO'], at('jobs'), false),
    ]),
  };
}

/**
 * #168: the load test's realistic account: a list of LOAD_COMPANIES companies (the default list
 * size), each with LOAD_ROLES roles on its own careers page (`load-<n>`), all on this site.
 * Crawled with no AI (aiSource none), so seeding a test user costs no model call.
 */
export const LOAD_COMPANIES = 20;
export const LOAD_ROLES = 5;
const LOAD_TITLES = [
  'Backend Engineer',
  'Frontend Engineer',
  'Platform Engineer',
  'Data Engineer',
  'Site Reliability Engineer',
];
const LOAD_CITIES: [string, string][] = [
  ['New York', 'NY'],
  ['Austin', 'TX'],
  ['Seattle', 'WA'],
  ['Chicago', 'IL'],
  ['Denver', 'CO'],
];

function loadCompany(n: number): string {
  return `Load Test Co ${n}`;
}

function loadList(host: string): HttpResponse {
  const rows = Array.from({ length: LOAD_COMPANIES }, (_, i) => i + 1).flatMap((n) =>
    LOAD_TITLES.slice(0, LOAD_ROLES).map((title, r) => {
      const [city, region] = LOAD_CITIES[(n + r) % LOAD_CITIES.length] as [string, string];
      return {
        company_name: loadCompany(n),
        title,
        locations: [`${city}, ${region}`],
        url: `https://${host}/test-site/load-${n}`,
        active: true,
        is_visible: true,
        date_posted: 1795000000,
      };
    }),
  );
  return {
    statusCode: 200,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
    body: JSON.stringify(rows),
  };
}

function loadCareers(n: number): HttpResponse {
  const company = loadCompany(n);
  const postings = JSON.stringify(
    LOAD_TITLES.slice(0, LOAD_ROLES).map((title, r) => {
      const [city, region] = LOAD_CITIES[(n + r) % LOAD_CITIES.length] as [string, string];
      const slug = title.toLowerCase().replaceAll(' ', '-');
      return {
        '@context': 'https://schema.org',
        '@type': 'JobPosting',
        title,
        description: `<p>${title} at ${company}. Synthetic posting for JobDeputy's load test.</p><ul><li>TypeScript</li><li>AWS</li><li>DynamoDB</li><li>React</li></ul><p>${'You will design, build and run services used by many people. '.repeat(20)}</p>`,
        datePosted: '2026-11-20',
        employmentType: 'FULL_TIME',
        hiringOrganization: { '@type': 'Organization', name: company },
        jobLocation: {
          '@type': 'Place',
          address: {
            '@type': 'PostalAddress',
            addressLocality: city,
            addressRegion: region,
            addressCountry: 'US',
          },
        },
        url: `/test-site/load-${n}/${slug}`,
      };
    }),
  ).replaceAll('</', '<\\/');
  return html(
    200,
    `<!doctype html><html lang="en"><head><title>Careers at ${company}</title><script type="application/ld+json">${postings}</script></head><body><h1>Open roles</h1><p>Synthetic test page for JobDeputy's load test.</p></body></html>`,
  );
}

/** `load-<n>`, n from 1 to LOAD_COMPANIES: that company's careers page; anything else is not one. */
function loadPage(name: string): HttpResponse | undefined {
  const match = /^load-([1-9][0-9]?)$/.exec(name);
  const n = match ? Number(match[1]) : 0;
  return n >= 1 && n <= LOAD_COMPANIES ? loadCareers(n) : undefined;
}

export const PAGES: Record<string, (event: APIGatewayProxyEventV2) => HttpResponse> = {
  /** #168: the load test's list (a `list-*` page, so a list on dev stacks). */
  'list-load': (event) => loadList(event.requestContext.domainName),
  /** #50: a list of roles (`list-*` pages are lists on dev stacks). */
  'list-simplify': (event) => list(event.requestContext.domainName),
  /** #50: the second company in that list. */
  'jobs-second': () =>
    html(
      200,
      `<!doctype html><html lang="en"><head><title>Careers at Example Second Co</title><script type="application/ld+json">${secondPostings}</script></head><body><h1>Open roles</h1><p>Synthetic test page for JobDeputy's integration tests.</p></body></html>`,
    ),
  /** A careers page with schema.org job data: two jobs to read (T07b). */
  'jobs-schema-org': () =>
    html(
      200,
      `<!doctype html><html lang="en"><head><title>Careers at Example Test Co</title><script type="application/ld+json">${postings}</script></head><body><h1>Open roles</h1><p>Synthetic test page for JobDeputy's integration tests.</p></body></html>`,
    ),
  /** A normal careers page, with jobs only as plain HTML: nothing we can read yet (0008). */
  jobs: () =>
    html(
      200,
      `<!doctype html><html lang="en"><head><title>Careers at Example Test Co</title></head><body><h1>Open roles</h1><p>We are hiring engineers across India. Synthetic test page for JobDeputy's integration tests.</p><ul>\n${jobs}\n</ul></body></html>`,
    ),
  /** An SSRF attempt: a public page that redirects to the cloud metadata address. */
  'redirect-metadata': () => ({
    statusCode: 302,
    headers: { location: 'http://169.254.169.254/latest/meta-data/', 'cache-control': 'no-store' },
    body: '',
  }),
  /** A sign-in form. */
  login: () =>
    html(
      200,
      '<!doctype html><html><body><h1>Sign in</h1><form method="post"><input name="email" type="email"><input name="password" type="password"><button>Sign in</button></form></body></html>',
    ),
  /** A single-page-app shell with no content until JavaScript runs. */
  shell: () =>
    html(
      200,
      '<!doctype html><html><head><script src="/test-site/app.js"></script></head><body><div id="root"></div><noscript>You need to enable JavaScript to run this app.</noscript></body></html>',
    ),
  /** The site refuses bots. */
  blocked: () => html(403, '<h1>Forbidden</h1>'),
  /** Temporarily down: a retriable failure, so the crawl stays active for minutes. */
  unavailable: () => html(503, '<h1>Try again later</h1>'),
};

let s3: S3Client | undefined;

/**
 * #373: a test board's fake list (`catalog/<slug>`), as the test route last wrote it, in
 * Greenhouse's feed format. Read from the documents bucket's `test-fixtures/` only.
 */
async function fixturePage(slug: string): Promise<HttpResponse> {
  const bucket = process.env.DOCUMENTS_BUCKET_NAME;
  if (!bucket) return html(404, '<h1>Not found</h1>');
  s3 ??= new S3Client({});
  let body: string | undefined;
  try {
    body = await readFixture(s3, bucket, slug);
  } catch (error) {
    console.error('Could not read a fake board list', { slug, error: (error as Error).name });
    return html(503, '<h1>Not now</h1>');
  }
  if (body === undefined) return html(404, '<h1>Not found</h1>');
  return {
    statusCode: 200,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
    body,
  };
}

export async function handler(event: APIGatewayProxyEventV2): Promise<HttpResponse> {
  if (process.env.STAGE !== 'dev') return html(404, 'Not found');
  const name = event.pathParameters?.page ?? '';
  // #373: `GET /test-site/catalog/{slug}`, the fake board's own route.
  const slug = event.pathParameters?.slug;
  if (slug !== undefined) return fixturePage(slug);
  const load = loadPage(name);
  if (load) return load;
  // Own keys only: `constructor` and friends are not pages.
  return Object.hasOwn(PAGES, name)
    ? (PAGES[name] as (event: APIGatewayProxyEventV2) => HttpResponse)(event)
    : html(404, '<h1>Not found</h1>');
}

/**
 * #370 (0034, docs/flows/catalog.md "We never read"): hosts whose terms or robots.txt forbid
 * reading them, or that put a challenge in front of a bot. Refused before any request, whatever
 * an adapter or a board row says: in every adapter's host check (`NeverReadError`), and on every
 * redirect by the visit's fetcher (`refuseHost`). A host matches its domain and subdomains.
 */
export const NEVER_READ: readonly { domains: readonly string[]; why: string }[] = [
  { domains: ['linkedin.com', 'lnkd.in'], why: 'terms' },
  {
    // Indeed's country sites are subdomains (uk., in.), plus these.
    domains: [
      'indeed.com',
      'indeed.co.uk',
      'indeed.ca',
      'indeed.co.in',
      'indeed.com.au',
      'indeed.de',
      'indeed.fr',
      'indeed.ie',
      'indeed.nl',
      'indeed.com.sg',
      'indeed.ae',
      'indeedjobs.com',
    ],
    why: 'terms and robots.txt',
  },
  {
    domains: [
      'glassdoor.com',
      'glassdoor.co.uk',
      'glassdoor.co.in',
      'glassdoor.ca',
      'glassdoor.com.au',
      'glassdoor.de',
      'glassdoor.fr',
      'glassdoor.ie',
      'glassdoor.sg',
    ],
    why: 'terms',
  },
  { domains: ['dice.com'], why: 'terms' },
  { domains: ['ziprecruiter.com', 'ziprecruiter.co.uk', 'ziprecruiter.ca'], why: 'terms' },
  {
    domains: [
      'monster.com',
      'monster.co.uk',
      'monster.ca',
      'monster.de',
      'monster.fr',
      'monster.ie',
      'monsterindia.com',
    ],
    why: 'terms',
  },
  { domains: ['naukri.com'], why: 'terms and robots.txt' },
  { domains: ['foundit.in', 'foundit.sg'], why: 'terms' },
  { domains: ['internshala.com'], why: 'terms' },
  { domains: ['wellfound.com', 'angel.co'], why: 'terms' },
  // 0008: its robots.txt allows one named bot only; ask for permission (#394).
  { domains: ['api.smartrecruiters.com'], why: 'robots.txt' },
  // UKG (UltiPro), NEOGOV, the UK's Civil Service Jobs: ask for permission (#394).
  { domains: ['ultipro.com', 'ukg.net'], why: 'robots.txt and terms' },
  { domains: ['governmentjobs.com', 'schooljobs.com'], why: 'terms' },
  { domains: ['civilservicejobs.service.gov.uk'], why: 'a CAPTCHA' },
  // #498: Amazon's job search (amazon.jobs redirects to A to Z, atoz.amazon): its conditions of use
  // exclude collecting job postings with robots (docs/flows/catalog.md). Bridged instead: the
  // person opens its own search; ask for permission (#504).
  { domains: ['amazon.jobs', 'atoz.amazon'], why: 'terms' },
];

const DOMAINS = NEVER_READ.flatMap((entry) => entry.domains);

/**
 * Job boards with a site in many countries: the brand on any country domain (`indeed.jp`,
 * `glassdoor.com.br`, `de.indeed.com`), not only those listed above.
 */
const BRANDS = ['indeed', 'glassdoor', 'monster', 'ziprecruiter', 'linkedin', 'naukri', 'foundit'];
/** What may follow the brand: `.com`, a country code, or `.co`/`.com` and a country code. */
const COUNTRY_SUFFIX = /^(?:com|(?:co|com)\.[a-z]{2}|[a-z]{2})$/;
/** Two-letter domains sold to anyone, not country sites: another company's `monster.io`. */
const GENERIC_TWO_LETTER = new Set([
  'ai',
  'cc',
  'co',
  'fm',
  'gg',
  'io',
  'ly',
  'me',
  'sh',
  'so',
  'to',
  'tv',
]);

/** Whether a host (any case, with or without a trailing dot) is one we never read. */
export function isNeverRead(host: string): boolean {
  let h = host.toLowerCase();
  while (h.endsWith('.')) h = h.slice(0, -1);
  if (DOMAINS.some((d) => h === d || h.endsWith(`.${d}`))) return true;
  const labels = h.split('.');
  return BRANDS.some((brand) => {
    const at = labels.lastIndexOf(brand);
    const suffix = labels.slice(at + 1).join('.');
    return at !== -1 && COUNTRY_SUFFIX.test(suffix) && !GENERIC_TWO_LETTER.has(suffix);
  });
}

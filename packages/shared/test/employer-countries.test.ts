import { describe, expect, it } from 'vitest';
import { largeEmployerBridges, workdayBoardOf } from '../src/bridges.js';
import {
  employersFor,
  GB_EMPLOYERS,
  IN_EMPLOYERS,
  type ListedEmployer,
  RANKED_EMPLOYERS,
} from '../src/employer-countries.js';
import { ABROAD_SITES, EMPLOYER_SITES } from '../src/employer-sites.js';
import { WORKDAY_EMPLOYERS } from '../src/workday-employers.js';

const ALL: readonly ListedEmployer[] = [...WORKDAY_EMPLOYERS, ...EMPLOYER_SITES];

describe('the employers linked per country (#558)', () => {
  it('names only employers of the lists, each at its own address there or a Workday site that filters no country', () => {
    for (const [country, ranks] of Object.entries(RANKED_EMPLOYERS) as [
      keyof typeof RANKED_EMPLOYERS,
      Record<string, number>,
    ][]) {
      for (const company of Object.keys(ranks)) {
        const found = [...ALL, ...ABROAD_SITES].filter((e) => e.company === company);
        expect(found, company).toHaveLength(1);
        const [employer] = found;
        if (employer?.abroad?.[country]) continue;
        // A Workday link takes only the keywords; an own site's US link searches the United States.
        expect(employer && 'url' in employer, company).toBe(true);
        const url = employer && 'url' in employer ? employer.url : '';
        expect(employer && 'search' in employer && employer.search, company).toBeFalsy();
        expect(workdayBoardOf(url), company).toBeDefined();
        expect(new URL(url).search, company).toBe('');
      }
    }
  });

  it('gives the US every employer by weight, and GB its own by rank', () => {
    const us = employersFor('US', ALL);
    expect(us).toHaveLength(ALL.length);
    expect(us.map((e) => e.weight)).toEqual(us.map((e) => e.weight).sort((a, b) => b - a));
    const gb = employersFor('GB', ALL, ABROAD_SITES).map((e) => e.company);
    expect(gb).toEqual(
      Object.entries(GB_EMPLOYERS)
        .sort(([, a], [, b]) => a - b)
        .map(([company]) => company),
    );
    expect(gb).toHaveLength(37);
    expect(gb.slice(0, 4)).toEqual(['BT', 'PwC', 'Barclays', 'Marks & Spencer']);
  });

  it('ranks each one once, from 1 to 100', () => {
    for (const ranks of [GB_EMPLOYERS, IN_EMPLOYERS].map((r) => Object.values(r))) {
      expect(new Set(ranks).size).toBe(ranks.length);
      for (const rank of ranks) expect(rank >= 1 && rank <= 100).toBe(true);
    }
  });

  it('gives IN only its Workday employers whose address filters no country, by rank (#559)', () => {
    const india = employersFor('IN', ALL);
    expect(india.map((e) => e.company)).toEqual(
      Object.entries(IN_EMPLOYERS)
        .sort(([, a], [, b]) => a - b)
        .map(([company]) => company),
    );
    expect(india.slice(0, 3).map((e) => e.company)).toEqual([
      'Accenture',
      'Genpact',
      'DXC Technology',
    ]);
    for (const { company, url } of india) {
      expect('search' in (ALL.find((e) => e.url === url) ?? {}), company).toBe(false);
      // No query (no location filter), and not a site for the US only (`lateral-us`).
      expect(new URL(url).search, company).toBe('');
      expect(new URL(url).pathname, company).not.toMatch(/-us$/i);
    }
  });

  it('never gives IN an address that searches the United States (#559)', () => {
    const india = new Set(employersFor('IN', ALL).map((e) => e.url));
    // The US-only Workday site (Bank of America's `lateral-us`) and every own site whose link
    // searches the United States.
    const usOnly = ALL.filter(
      (e) =>
        /-us$/.test(new URL(e.url).pathname) ||
        Object.values(('search' in e && e.search.with) || {}).some((v) =>
          /^(US|United States(?: of America)?)$/.test(v),
        ),
    );
    expect(usOnly.map((e) => e.company)).toEqual(
      expect.arrayContaining(['Bank of America', 'JPMorgan Chase', 'Oracle', 'Wipro']),
    );
    for (const { company, url } of usOnly) expect(india.has(url), company).toBe(false);
  });
});

/**
 * #558: each UK address as it was opened in a browser on 2026-12-22 and seen to list UK jobs, for
 * "software engineer" (`docs/studies/uk-coverage.md`). TCS's and Sky's take no keywords.
 */
const CHECKED_GB: Readonly<Record<string, string>> = {
  PwC: 'https://jobs.pwc.co.uk/uk/en/search-results?keywords=software%20engineer',
  Cognizant:
    'https://careers.cognizant.com/uki-en/jobs/?keyword=software%20engineer&location=United%20Kingdom&cname=United%20Kingdom&ccode=GB',
  'Tata Consultancy Services':
    'https://ibegin.tcsapps.com/candidate/next/en-GB/jobs/search?page=1&size=10&regular=true&walkin=true&sort=relevance%20desc',
  Deloitte: 'https://apply.deloitte.co.uk/UKCareers/SearchJobs/software%20engineer',
  EY: 'https://careers.ey.com/ey/search/?q=software%20engineer&optionsFacetsDD_country=GB',
  Google:
    'https://www.google.com/about/careers/applications/jobs/results/?q=software%20engineer&location=United%20Kingdom',
  IBM: 'https://www.ibm.com/careers/search?q=software%20engineer&field_keyword_05[0]=United%20Kingdom',
  'JPMorgan Chase':
    'https://jpmc.fa.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1001/jobs?keyword=software%20engineer&location=United%20Kingdom',
  Bloomberg:
    'https://bloomberg.avature.net/careers/SearchJobs/software%20engineer?1845=%5B162558%5D&1845_format=3996&listFilterMode=1',
  Microsoft:
    'https://apply.careers.microsoft.com/careers?query=software%20engineer&location=United%20Kingdom',
  Apple:
    'https://jobs.apple.com/en-gb/search?search=software%20engineer&location=united-kingdom-GBR',
  Meta: 'https://www.metacareers.com/jobsearch/?q=software%20engineer&offices[0]=London%2C%20UK',
  Oracle:
    'https://careers.oracle.com/en/sites/jobsearch/jobs?keyword=software%20engineer&location=United%20Kingdom',
  SAP: 'https://jobs.sap.com/en/jobs/?search=software%20engineer&country=United%20Kingdom',
  'Dell Technologies':
    'https://enterpriseplatform.dell.com/hcmUI/CandidateExperience/en/sites/careers/jobs?keyword=software%20engineer&location=United%20Kingdom',
  'Eviden (Atos)':
    'https://jobs.atos.net/search/?q=software%20engineer&locationsearch=United%20Kingdom',
  Wipro: 'https://careers.wipro.com/search/?q=software%20engineer&locationsearch=GB',
  HCLTech:
    'https://careers.hcltech.com/search/?q=software%20engineer&searchResultView=LIST&facetFilters=%7B%22custCountryRegion%22%3A%5B%22United%20Kingdom%22%5D%7D',
  ServiceNow:
    'https://careers.servicenow.com/jobs/?search=software%20engineer&country=United%20Kingdom',
  TikTok: 'https://lifeattiktok.com/search?keyword=software%20engineer&location_code_list=CT_93',
  'Goldman Sachs':
    'https://hdpc.fa.us2.oraclecloud.com/hcmUI/CandidateExperience/en/sites/LateralHiring/jobs?keyword=software%20engineer&location=United%20Kingdom',
  BT: 'https://jobs.bt.com/search/?q=software%20engineer&locationsearch=United%20Kingdom',
  'Marks & Spencer':
    'https://jobs.marksandspencer.com/job-search?query=software%20engineer&country%5B0%5D=United%20Kingdom',
  Fujitsu: 'https://www.jobs.global.fujitsu.com/search/?q=software%20engineer&locationsearch=GB',
  Sky: 'https://careers.sky.com/jobs?team=product+and+technology',
  KPMG: 'https://experienced.kpmgcareers.co.uk/search/?q=software%20engineer',
  HSBC: 'https://apply.careers.hsbc.com/search/?q=software%20engineer&locationsearch=GB',
};

describe('the UK addresses opened in a browser (#558)', () => {
  const gb = employersFor('GB', ALL, ABROAD_SITES);
  const links = largeEmployerBridges(gb, { keywords: 'software engineer' });

  it('gives each one for GB, as it was opened', () => {
    expect(Object.keys(CHECKED_GB)).toHaveLength(27);
    const given = Object.fromEntries(links.map((link) => [link.company, link.url]));
    for (const [company, url] of Object.entries(CHECKED_GB)) {
      expect(given[company], company).toBe(url);
    }
  });

  it('never gives GB an address that searches the United States or a Workday site in place of its own', () => {
    for (const link of links) expect(link.url, link.company).not.toMatch(/United(%20| )States/);
    for (const company of Object.keys(CHECKED_GB)) {
      const url = links.find((link) => link.company === company)?.url ?? '';
      expect(url, company).not.toMatch(/myworkday/i);
    }
  });

  it('leaves the US addresses as they were', () => {
    const us = new Map(employersFor('US', ALL).map((e) => [e.company, e]));
    // An employer linked only outside the US is not linked in the US.
    for (const { company } of ABROAD_SITES) expect(us.has(company), company).toBe(false);
    const usLinks = Object.fromEntries(
      largeEmployerBridges([...us.values()], { keywords: 'software engineer' }).map((link) => [
        link.company,
        link.url,
      ]),
    );
    // Every one with a UK address keeps a US link of its own, unlike the UK's.
    const withGb = EMPLOYER_SITES.filter((e) => e.abroad?.GB).map((e) => e.company);
    expect(withGb).toHaveLength(15);
    for (const company of withGb) expect(usLinks[company], company).not.toBe(CHECKED_GB[company]);
    expect(usLinks.PwC).toBe(
      'https://jobs-us.pwc.com/us/en/search-results?keywords=software%20engineer',
    );
    expect(usLinks.Deloitte).toBe(
      'https://apply.deloitte.com/en_US/careers/SearchJobs/software%20engineer',
    );
    expect(usLinks.IBM).toBe(
      'https://www.ibm.com/careers/search?q=software%20engineer&field_keyword_05[0]=United%20States',
    );
    expect(usLinks.Bloomberg).toBe(
      'https://bloomberg.avature.net/careers/SearchJobs/software%20engineer',
    );
    expect(usLinks['Tata Consultancy Services']).toBe(
      'https://ibegin.tcsapps.com/candidate/next/en-US/landing',
    );
  });
});

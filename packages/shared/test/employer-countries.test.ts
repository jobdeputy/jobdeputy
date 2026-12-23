import { describe, expect, it } from 'vitest';
import { type LinkedEmployer, largeEmployerBridges, workdayBoardOf } from '../src/bridges.js';
import {
  type AbroadEmployer,
  employersFor,
  GB_EMPLOYERS,
  IN_EMPLOYERS,
  type ListedEmployer,
  RANKED_EMPLOYERS,
} from '../src/employer-countries.js';
import { ABROAD_SITES, EMPLOYER_SITES } from '../src/employer-sites.js';
import { WORKDAY_EMPLOYERS } from '../src/workday-employers.js';

const ALL: readonly ListedEmployer[] = [...WORKDAY_EMPLOYERS, ...EMPLOYER_SITES];

/** Employers in `ABROAD_SITES` that the US links at their Workday site (US-only or not). */
const SITES_IN_US = new Set(['Bank of America', 'Avanade']);

describe('the employers linked per country (#558)', () => {
  it('names only employers of the lists, each at its own address there or a Workday site that filters no country', () => {
    for (const [country, ranks] of Object.entries(RANKED_EMPLOYERS) as [
      keyof typeof RANKED_EMPLOYERS,
      Record<string, number>,
    ][]) {
      for (const company of Object.keys(ranks)) {
        const found = [...ALL, ...ABROAD_SITES].filter((e) => e.company === company);
        // #559: one address of its own there at most (Bank of America: its India one, beside its
        // US-only Workday site).
        const own = found.filter((e) => e.abroad?.[country]);
        expect(own.length, company).toBeLessThanOrEqual(1);
        if (own.length === 1) continue;
        expect(found, company).toHaveLength(1);
        const [employer] = found;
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
    expect(gb).toHaveLength(58);
    expect(gb.slice(0, 4)).toEqual(['BT', 'PwC', 'Barclays', 'NatWest Group']);
  });

  it('ranks each one once, from 1 to 100', () => {
    for (const ranks of [GB_EMPLOYERS, IN_EMPLOYERS].map((r) => Object.values(r))) {
      expect(new Set(ranks).size).toBe(ranks.length);
    }
    for (const rank of Object.values(GB_EMPLOYERS)) expect(rank >= 1 && rank <= 100).toBe(true);
    // #559: Apple, Meta and ServiceNow, outside India's top 100, come after it.
    for (const [company, rank] of Object.entries(IN_EMPLOYERS)) {
      expect(rank >= 1 && rank <= 100, company).toBe(
        !['Apple', 'Meta', 'ServiceNow'].includes(company),
      );
      expect(rank <= 103, company).toBe(true);
    }
  });

  it('gives IN its own employers by rank, the Workday ones at a site that filters no country (#559)', () => {
    const india = employersFor('IN', ALL, ABROAD_SITES);
    expect(india.map((e) => e.company)).toEqual(
      Object.entries(IN_EMPLOYERS)
        .sort(([, a], [, b]) => a - b)
        .map(([company]) => company),
    );
    expect(india).toHaveLength(67);
    expect(india.slice(0, 4).map((e) => e.company)).toEqual([
      'Tata Consultancy Services',
      'Accenture',
      'Infosys',
      'Cognizant',
    ]);
    for (const { company, url, search } of india) {
      if (search) continue;
      // A Workday site: no query (no location filter), and not a site for the US only (`lateral-us`).
      expect(workdayBoardOf(url), company).toBeDefined();
      expect(new URL(url).search, company).toBe('');
      expect(new URL(url).pathname, company).not.toMatch(/-us$/i);
    }
    expect(india.filter((e) => !e.search)).toHaveLength(21);
  });

  it('never gives IN an address that searches the United States (#559)', () => {
    const india = new Set(employersFor('IN', ALL, ABROAD_SITES).map((e) => e.url));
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
    expect(india.has('https://ghr.wd1.myworkdayjobs.com/lateral-us')).toBe(false);
    const given = new Map(employersFor('IN', ALL, ABROAD_SITES).map((e) => [e.company, e]));
    for (const e of usOnly) {
      // The same page may serve India, with India's filter: never with the US one.
      const linked = given.get(e.company);
      const same =
        linked?.url === e.url && JSON.stringify(linked.search) === JSON.stringify(e.search);
      expect(same, e.company).toBe(false);
    }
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
    // An employer linked only outside the US is not linked in the US. #559: Bank of America is
    // linked in the US at its Workday site, and in India at its own India address; #558, batch 3:
    // Avanade in the US at its Workday site, and in the UK at its own UK address.
    for (const { company } of ABROAD_SITES) {
      expect(us.has(company), company).toBe(SITES_IN_US.has(company));
    }
    const usLinks = Object.fromEntries(
      largeEmployerBridges([...us.values()], { keywords: 'software engineer' }).map((link) => [
        link.company,
        link.url,
      ]),
    );
    // Every one with a UK address keeps a US link of its own, unlike the UK's.
    const withGb = EMPLOYER_SITES.filter((e) => e.abroad?.GB).map((e) => e.company);
    expect(withGb).toHaveLength(17);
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

/**
 * #558, batch 3: 13 more UK addresses, opened in a browser on 2026-12-22 and seen to list UK jobs,
 * each as written in `docs/studies/uk-coverage.md` for "software engineer", with its UK rank.
 * BAE Systems' and Avanade's take no keywords.
 */
const CHECKED_GB_3: Readonly<Record<string, readonly [number, string]>> = {
  'NatWest Group': [
    8,
    'https://jobs.natwestgroup.com/search/jobs/in/country/united-kingdom?q=software+engineer',
  ],
  Vodafone: [
    21,
    'https://jobs.vodafone.com/careers?query=software%20engineer&location=United%20Kingdom',
  ],
  'BAE Systems': [38, 'https://jobsearch.baesystems.com/browse-jobs/software-engineering-jobs'],
  'Rolls-Royce': [
    39,
    'https://careers.rolls-royce.com/en/jobs?country=United+Kingdom&search=software+engineer',
  ],
  'Leonardo UK': [
    41,
    'https://careers.uk.leonardo.com/gb/en/search-results?keywords=software%20engineer',
  ],
  QinetiQ: [
    42,
    'https://careers.qinetiq.com/search?q=software+engineer&locationsearch=United+Kingdom',
  ],
  Avanade: [
    57,
    'https://www.avanade.com/en-gb/career/search-jobs?keywords=software+engineer&country=United+Kingdom',
  ],
  'Sopra Steria UK': [
    58,
    'https://careers.soprasteria.co.uk/uk/en/search-results?keywords=software%20engineer',
  ],
  Kainos: [
    65,
    'https://careers.kainos.com/gb/en/search-results?keywords=software%20engineer&qcountry=United%20Kingdom',
  ],
  Arm: [86, 'https://careers.arm.com/search-jobs?k=software+engineer&l=United+Kingdom'],
  'Just Eat Takeaway': [
    88,
    'https://careers.justeattakeaway.com/global/en/search-results?keywords=software%20engineer&qcountry=United%20Kingdom',
  ],
  'Publicis Sapient': [
    89,
    'https://careers.publicissapient.com/job-search?keywords=software+engineer&country=United+Kingdom',
  ],
  'Standard Chartered': [
    95,
    'https://jobs.standardchartered.com/search/?q=software+engineer&locationsearch=United+Kingdom',
  ],
};

describe('13 more UK addresses opened in a browser (#558, batch 3)', () => {
  const gb = employersFor('GB', ALL, ABROAD_SITES);
  const links = largeEmployerBridges(gb, { keywords: 'software engineer' });
  const built = (employers: readonly LinkedEmployer[], keywords = 'software engineer') =>
    largeEmployerBridges(employers, { keywords }).map((l) => [l.company, l.url]);

  it('gives each one for GB, as it was opened, at its UK rank', () => {
    expect(Object.keys(CHECKED_GB_3)).toHaveLength(13);
    const given = Object.fromEntries(links.map((link) => [link.company, link.url]));
    for (const [company, [rank, url]] of Object.entries(CHECKED_GB_3)) {
      expect(given[company], company).toBe(url);
      expect(GB_EMPLOYERS[company], company).toBe(rank);
    }
    expect(Object.keys(GB_EMPLOYERS)).toHaveLength(58);
  });

  it('puts them among the UK list by rank', () => {
    const at = (company: string) => gb.findIndex((e) => e.company === company);
    expect(gb.map((e) => e.company).slice(0, 5)).toEqual([
      'BT',
      'PwC',
      'Barclays',
      'NatWest Group',
      'Tesco',
    ]);
    // Sky (19), Vodafone (21), TCS (22); Bloomberg (34), BAE Systems (38) ... QinetiQ (42),
    // Microsoft (45); Eviden (56), Avanade (57), Sopra Steria UK (58), Wipro (61); HCLTech (62),
    // Kainos (65), FIS (74); TikTok (76), Arm (86), Just Eat Takeaway (88), Publicis Sapient (89),
    // Goldman Sachs (91); Morgan Stanley (92), Standard Chartered (95), Mastercard (96).
    const order = [
      'Sky',
      'Vodafone',
      'Tata Consultancy Services',
      'Bloomberg',
      'BAE Systems',
      'Rolls-Royce',
      'Leonardo UK',
      'QinetiQ',
      'Microsoft',
      'Eviden (Atos)',
      'Avanade',
      'Sopra Steria UK',
      'Wipro',
      'HCLTech',
      'Kainos',
      'FIS',
      'TikTok',
      'Arm',
      'Just Eat Takeaway',
      'Publicis Sapient',
      'Goldman Sachs',
      'Morgan Stanley',
      'Standard Chartered',
      'Mastercard',
    ];
    const places = order.map(at);
    for (const [i, place] of places.entries()) expect(place, order[i]).toBeGreaterThanOrEqual(0);
    expect(places).toEqual([...places].sort((a, b) => a - b));
  });

  it('opens BAE Systems’ and Avanade’s page as it is, whatever the keywords', () => {
    const fixed = gb.filter((e) => e.company === 'BAE Systems' || e.company === 'Avanade');
    expect(built(fixed, 'data analyst')).toEqual(built(fixed));
    expect(built(fixed, '')).toEqual(built(fixed));
  });

  it('writes Rolls-Royce’s keywords after its country, with `+` for a space', () => {
    const rr = gb.filter((e) => e.company === 'Rolls-Royce');
    expect(built(rr, 'C++ developer')[0]?.[1]).toBe(
      'https://careers.rolls-royce.com/en/jobs?country=United+Kingdom&search=C%2B%2B+developer',
    );
    expect(built(rr, '')[0]?.[1]).toBe('https://careers.rolls-royce.com/en/jobs');
  });

  it('leaves the US and India addresses as they were', () => {
    // The same lists without the batch's UK addresses: every US and India link stays the same.
    const added = new Set(Object.keys(CHECKED_GB_3));
    const beforeAbroad = ABROAD_SITES.flatMap((e): AbroadEmployer[] => {
      if (!added.has(e.company)) return [e];
      const { GB: _uk, ...rest } = e.abroad;
      return Object.keys(rest).length > 0 ? [{ ...e, abroad: rest }] : [];
    });
    expect(ABROAD_SITES.length - beforeAbroad.length).toBe(11);
    // `plus` in `inPath` is new with Rolls-Royce: no other address, US or India, has both.
    const both = [...ALL, ...ABROAD_SITES].flatMap((e) =>
      [
        ...('search' in e && e.search ? [e.search] : []),
        ...Object.values(e.abroad ?? {}).map((a) => a.search),
      ]
        .filter((search) => search.inPath !== undefined && search.plus)
        .map(() => e.company),
    );
    expect(both).toEqual(['Rolls-Royce']);
    expect(employersFor('US', ALL)).toHaveLength(ALL.length);
    expect(built(employersFor('IN', ALL, ABROAD_SITES))).toEqual(
      built(employersFor('IN', ALL, beforeAbroad)),
    );
    const us = Object.fromEntries(built(employersFor('US', ALL)));
    for (const company of added) {
      if (!SITES_IN_US.has(company)) expect(us[company], company).toBeUndefined();
    }
    // Avanade's US link stays its Workday site; the UK gets its own UK address in its place.
    expect(us.Avanade).toBe(
      'https://accenture.wd103.myworkdayjobs.com/avanadecareers?q=software%20engineer',
    );
    expect(gb.filter((e) => e.company === 'Avanade')).toHaveLength(1);
    const india = Object.fromEntries(built(employersFor('IN', ALL, ABROAD_SITES)));
    expect(india['Standard Chartered']).toBe(
      'https://jobs.standardchartered.com/search/?q=software%20engineer&locationsearch=India',
    );
    expect(india['Publicis Sapient']).toBe(
      'https://careers.publicissapient.com/job-search?keyword=software%20engineer&country=India',
    );
  });
});

/**
 * #559: each India address as it was opened in a browser on 2026-12-22 and seen to list India's
 * jobs, for "software engineer" (`docs/studies/india-coverage.md`). TCS's, Infosys' and Flipkart's
 * take no keywords.
 */
const CHECKED_IN: Readonly<Record<string, string>> = {
  Google:
    'https://www.google.com/about/careers/applications/jobs/results/?q=software%20engineer&location=India',
  Microsoft: 'https://apply.careers.microsoft.com/careers?query=software%20engineer&location=India',
  Apple: 'https://jobs.apple.com/en-in/search?search=software%20engineer&location=india-INDC',
  Meta: 'https://www.metacareers.com/jobsearch/?q=software%20engineer&offices[0]=Bangalore%2C%20India&offices[1]=Hyderabad%2C%20India&offices[2]=Gurgaon%2C%20India&offices[3]=Mumbai%2C%20India',
  IBM: 'https://www.ibm.com/careers/search?q=software%20engineer&field_keyword_05[0]=India',
  'JPMorgan Chase':
    'https://jpmc.fa.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1001/jobs?keyword=software%20engineer&location=India',
  Oracle:
    'https://careers.oracle.com/en/sites/jobsearch/jobs?keyword=software%20engineer&location=India',
  'Dell Technologies':
    'https://enterpriseplatform.dell.com/hcmUI/CandidateExperience/en/sites/careers/jobs?keyword=software%20engineer&location=India',
  'Goldman Sachs':
    'https://hdpc.fa.us2.oraclecloud.com/hcmUI/CandidateExperience/en/sites/LateralHiring/jobs?keyword=software%20engineer&location=India',
  'American Express':
    'https://careers.americanexpress.com/en/sites/CX_1/jobs?keyword=software%20engineer&location=India',
  Zensar:
    'https://fa-etvl-saasfaprod1.fa.ocs.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1/jobs?keyword=software%20engineer&location=India',
  Hexaware:
    'https://jobs.hexaware.com/#en/sites/CX_1/jobs?keyword=software%20engineer&location=India',
  Wipro: 'https://careers.wipro.com/search/?q=software%20engineer&locationsearch=India',
  HCLTech:
    'https://careers.hcltech.com/search/?q=software%20engineer&searchResultView=LIST&facetFilters=%7B%22custCountryRegion%22%3A%5B%22India%22%5D%7D',
  EY: 'https://careers.ey.com/ey/search/?q=software%20engineer&optionsFacetsDD_country=IN',
  HSBC: 'https://apply.careers.hsbc.com/search/?q=software%20engineer&locationsearch=India',
  Birlasoft: 'https://jobs.birlasoft.com/search/?q=software%20engineer&locationsearch=India',
  SAP: 'https://jobs.sap.com/en/jobs/?search=software%20engineer&country=India',
  ServiceNow: 'https://careers.servicenow.com/jobs/?search=software%20engineer&country=India',
  Deloitte: 'https://usijobs.deloitte.com/en_US/careersUSI/SearchJobs/software%20engineer',
  'Tata Consultancy Services':
    'https://ibegin.tcsapps.com/candidate/next/en-IN/jobs/search?page=1&size=10&regular=true&walkin=true&sort=relevance%20desc',
  Cognizant:
    'https://careers.cognizant.com/india-en/jobs/?keyword=software%20engineer&location=India&cname=India&ccode=IN',
  'NTT DATA': 'https://careers-inc.nttdata.com/search/?q=software%20engineer&locationsearch=India',
  PwC: 'https://jobs-ta.pwc.com/global/en/ac-india-job-search?keywords=software%20engineer',
  'UnitedHealth Group':
    'https://careers.unitedhealthgroup.com/search-jobs/software%20engineer/India/34088/1/2/1269750/22/79/50/2',
  Infosys: 'https://career.infosys.com/jobs?companyhiringtype=IL&countrycode=IN',
  Bosch: 'https://jobs.bosch.com/en/?country=in&search=software%20engineer',
  'Bank of America':
    'https://careers.bankofamerica.com/en-us/job-search?ref=search&start=0&rows=10&search=jobsByLocation&keywords=software%20engineer&searchstring=India',
  'Standard Chartered':
    'https://jobs.standardchartered.com/search/?q=software%20engineer&locationsearch=India',
  BNY: 'https://eofe.fa.us2.oraclecloud.com/hcmUI/CandidateExperience/en/sites/BNY-Careers/jobs?keyword=software%20engineer&location=India',
  Flipkart: 'https://www.flipkartcareers.com/jobslist',
  Ericsson: 'https://ericsson.eightfold.ai/careers?query=software%20engineer&location=India',
  'Publicis Sapient':
    'https://careers.publicissapient.com/job-search?keyword=software%20engineer&country=India',
};

describe('the India addresses opened in a browser (#559)', () => {
  const india = employersFor('IN', ALL, ABROAD_SITES);
  const links = largeEmployerBridges(india, { keywords: 'software engineer' });

  it('gives each one for IN, as it was opened', () => {
    expect(Object.keys(CHECKED_IN)).toHaveLength(33);
    const given = Object.fromEntries(links.map((link) => [link.company, link.url]));
    for (const [company, url] of Object.entries(CHECKED_IN)) {
      expect(given[company], company).toBe(url);
    }
  });

  it('never gives IN an address that searches the United States or a Workday site in place of its own', () => {
    for (const link of links) expect(link.url, link.company).not.toMatch(/United(%20| )States/);
    for (const company of Object.keys(CHECKED_IN)) {
      const url = links.find((link) => link.company === company)?.url ?? '';
      expect(url, company).not.toMatch(/myworkday/i);
    }
    // Bank of America at its India address, not its US-only Workday site.
    expect(links.filter((link) => link.company === 'Bank of America')).toHaveLength(1);
  });

  it('leaves the US and UK addresses as they were', () => {
    // The same lists without any India address: every US and UK link stays the same.
    const withoutIn = <T extends { abroad?: Record<string, unknown> }>(list: readonly T[]) =>
      list.map((e) => {
        if (!e.abroad) return e;
        const { IN: _india, ...rest } = e.abroad;
        return { ...e, abroad: rest };
      });
    const before = withoutIn(ALL) as readonly ListedEmployer[];
    const beforeAbroad = withoutIn(ABROAD_SITES) as typeof ABROAD_SITES;
    const built = (employers: readonly LinkedEmployer[]) =>
      largeEmployerBridges(employers, { keywords: 'software engineer' }).map((l) => [
        l.company,
        l.url,
      ]);
    expect(built(employersFor('US', ALL))).toEqual(built(employersFor('US', before)));
    expect(built(employersFor('GB', ALL, ABROAD_SITES))).toEqual(
      built(employersFor('GB', before, beforeAbroad)),
    );
    const us = Object.fromEntries(built(employersFor('US', ALL)));
    const withIn = EMPLOYER_SITES.filter((e) => e.abroad?.IN).map((e) => e.company);
    expect(withIn).toHaveLength(27);
    // An employer linked only outside the US is still not linked in the US.
    for (const { company } of ABROAD_SITES) {
      if (!SITES_IN_US.has(company)) expect(us[company], company).toBeUndefined();
    }
    expect(us.Wipro).toBe(
      'https://careers.wipro.com/search/?q=software%20engineer&locationsearch=United%20States',
    );
    expect(us['Bank of America']).toBe(
      'https://ghr.wd1.myworkdayjobs.com/lateral-us?q=software%20engineer',
    );
  });
});

/**
 * #557: each US address as it was opened in a browser on 2026-12-22, for "software engineer", with
 * the employer's weight (`packages/catalog/data/us-employers`, `docs/studies/us-coverage.md`).
 */
const CHECKED_US: Readonly<Record<string, readonly [number, string]>> = {
  Atlassian: [
    103,
    'https://www.atlassian.com/company/careers/all-jobs?search=software%20engineer&team=&location=United%20States',
  ],
  'American Airlines': [
    95,
    'https://jobs.aa.com/search/?q=software+engineer&locationsearch=United+States',
  ],
  Starbucks: [
    89,
    'https://apply.starbucks.com/careers?query=software%20engineer&location=United%20States',
  ],
  EPAM: [88, 'https://careers.epam.com/en/jobs/united_states_of_america?query=software%20engineer'],
  Perficient: [
    87,
    'https://fa-etqd-saasfaprod1.fa.ocs.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1/jobs?keyword=software%20engineer&location=United%20States',
  ],
  Citizens: [
    81,
    'https://hcgn.fa.us2.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1/jobs?keyword=software%20engineer&location=United%20States',
  ],
  'John Deere': [
    78,
    'https://careers.deere.com/careers?query=software%20engineer&location=United%20States',
  ],
  KPMG: [77, 'https://www.kpmguscareers.com/job-search/?keyword=software%20engineer'],
  GlobalLogic: [
    74,
    'https://www.globallogic.com/career-search-page/?keywords=software%20engineer&location%5B%5D=united-states',
  ],
  Akamai: [
    74,
    'https://jobs.akamai.com/en/sites/CX_1/jobs?keyword=software%20engineer&location=United%20States',
  ],
  Ericsson: [
    69,
    'https://ericsson.eightfold.ai/careers?query=software%20engineer&location=United%20States',
  ],
  Netflix: [
    68,
    'https://explore.jobs.netflix.net/careers?query=software%20engineer&location=United%20States',
  ],
  KPIT: [64, 'https://www.kpit.com/job-listing/?search=software&country=United+States'],
  Nokia: [
    62,
    'https://jobs.nokia.com/en/sites/CX_1/jobs?keyword=software%20engineer&location=United%20States',
  ],
  Collabera: [60, 'https://www.collabera.com/job-search/?keyword=software+engineer'],
  "Macy's": [
    59,
    'https://ebwh.fa.us2.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1001/jobs?keyword=software%20engineer&location=United%20States',
  ],
  Visionet: [
    58,
    'https://www.visionet.com/job?field_job_category_target_id=12&field_job_country_target_id=10',
  ],
  Fortinet: [
    57,
    'https://edel.fa.us2.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_2001/jobs?keyword=software%20engineer&location=United%20States',
  ],
  Photon: [
    55,
    'https://fa-ertb-saasfaprod1.fa.ocs.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_2001/jobs?keyword=software%20engineer&location=United%20States',
  ],
  Verisk: [
    54,
    'https://fa-ewmy-saasfaprod1.fa.ocs.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1/jobs?keyword=software%20engineer&location=United%20States',
  ],
};

describe('the 20 US addresses opened in a browser (#557)', () => {
  const us = employersFor('US', ALL);
  const links = largeEmployerBridges(us, { keywords: 'software engineer' });

  it('gives each one for the US, as it was opened, at its weight', () => {
    expect(Object.keys(CHECKED_US)).toHaveLength(20);
    const given = Object.fromEntries(links.map((link) => [link.company, link.url]));
    for (const [company, [weight, url]] of Object.entries(CHECKED_US)) {
      expect(given[company], company).toBe(url);
      expect(us.find((e) => e.company === company)?.weight, company).toBe(weight);
    }
    expect(Object.values(CHECKED_US).reduce((sum, [weight]) => sum + weight, 0)).toBe(1452);
  });

  it('puts them among the US list by weight', () => {
    expect(us.map((e) => e.weight)).toEqual(us.map((e) => e.weight).sort((a, b) => b - a));
    const at = (company: string) => us.findIndex((e) => e.company === company);
    // Humana (114) before Atlassian (103), Atlassian before American Airlines (95), Photon (55)
    // before Verisk (54).
    expect(at('Humana')).toBeLessThan(at('Atlassian'));
    expect(at('Atlassian')).toBeLessThan(at('American Airlines'));
    expect(at('Photon')).toBeLessThan(at('Verisk'));
  });

  it('writes a space as `+` only where the site does, and keeps signs inside their parameter', () => {
    const aa = EMPLOYER_SITES.filter((e) => e.company === 'American Airlines');
    expect(largeEmployerBridges(aa, { keywords: 'C++ r&d' })[0]?.url).toBe(
      'https://jobs.aa.com/search/?q=C%2B%2B+r%26d&locationsearch=United+States',
    );
    expect(largeEmployerBridges(aa, {})[0]?.url).toBe(
      'https://jobs.aa.com/search/?locationsearch=United+States',
    );
  });

  it('leaves the UK and India addresses as they were', () => {
    // As before: the 20 not in the US list, and KPMG and Ericsson linked only outside the US.
    const added = new Set(Object.keys(CHECKED_US));
    const before = ALL.filter((e) => !added.has(e.company));
    const beforeAbroad: AbroadEmployer[] = [
      ...ABROAD_SITES,
      ...EMPLOYER_SITES.filter(
        (e) => added.has(e.company) && e.abroad && !INDIA_559.has(e.company),
      ).map((e) => ({
        company: e.company,
        abroad: e.abroad ?? {},
      })),
    ];
    expect(beforeAbroad.map((e) => e.company).slice(-2)).toEqual(['KPMG', 'Ericsson']);
    const built = (employers: readonly LinkedEmployer[]) =>
      largeEmployerBridges(employers, { keywords: 'software engineer' }).map((l) => [
        l.company,
        l.url,
      ]);
    for (const country of ['GB', 'IN'] as const) {
      // The later addresses aside (#559's India ones, Cisco's UK and India ones, Siemens' and others).
      const now = built(employersFor(country, ALL, ABROAD_SITES)).filter(
        ([company]) => !INDIA_559.has(company as string),
      );
      const then = built(employersFor(country, before, beforeAbroad)).filter(
        ([company]) => !INDIA_559.has(company as string),
      );
      expect(now, country).toEqual(then);
    }
    expect(Object.fromEntries(built(employersFor('GB', ALL, ABROAD_SITES))).KPMG).toBe(
      'https://experienced.kpmgcareers.co.uk/search/?q=software%20engineer',
    );
    expect(Object.fromEntries(built(employersFor('IN', ALL, ABROAD_SITES))).Ericsson).toBe(
      'https://ericsson.eightfold.ai/careers?query=software%20engineer&location=India',
    );
  });
});

/** #557: 4 more, opened the same way on 2026-12-22, each as written here, at its weight. */
const CHECKED_US_MORE: Readonly<Record<string, readonly [number, string]>> = {
  Staples: [
    53,
    'https://fa-exhh-saasfaprod1.fa.ocs.oraclecloud.com/hcmUI/CandidateExperience/en/sites/StaplesInc/jobs?keyword=software%20engineer&location=United%20States',
  ],
  Nutanix: [
    52,
    'https://careers.nutanix.com/en/jobs/?search=software+engineer&country=United+States',
  ],
  NetApp: [
    51,
    'https://careers.netapp.com/search-jobs/software%20engineer/United%20States/27600/1/2/6252001/39x76/-98x5/50/2',
  ],
  'Delta Air Lines': [48, 'https://delta.avature.net/en_US/careers/SearchJobs/software%20engineer'],
};

describe('4 more US addresses opened in a browser (#557)', () => {
  const us = employersFor('US', ALL);
  const links = largeEmployerBridges(us, { keywords: 'software engineer' });

  it('gives each one for the US, as it was opened, at its weight', () => {
    const given = Object.fromEntries(links.map((link) => [link.company, link.url]));
    for (const [company, [weight, url]] of Object.entries(CHECKED_US_MORE)) {
      expect(given[company], company).toBe(url);
      expect(us.find((e) => e.company === company)?.weight, company).toBe(weight);
    }
    expect(Object.values(CHECKED_US_MORE).reduce((sum, [weight]) => sum + weight, 0)).toBe(204);
  });

  it('puts them among the US list by weight', () => {
    const at = (company: string) => us.findIndex((e) => e.company === company);
    // Verisk (54) before Staples (53), then Nutanix (52), NetApp (51) and Delta Air Lines (48).
    expect(at('Verisk')).toBeLessThan(at('Staples'));
    expect(at('Staples')).toBeLessThan(at('Nutanix'));
    expect(at('Nutanix')).toBeLessThan(at('NetApp'));
    expect(at('NetApp')).toBeLessThan(at('Delta Air Lines'));
  });

  it('opens NetApp’s and Delta’s search page with no keywords', () => {
    const page = (company: string) =>
      largeEmployerBridges(
        us.filter((e) => e.company === company),
        {},
      )[0]?.url;
    expect(page('NetApp')).toBe('https://careers.netapp.com/search-jobs');
    expect(page('Delta Air Lines')).toBe('https://delta.avature.net/en_US/careers/SearchJobs');
  });
});

/** #557: 3 of the 100 largest, opened the same way on 2026-12-22; none takes keywords. */
const CHECKED_US_TOP: Readonly<Record<string, readonly [number, string]>> = {
  'Mastech Digital': [146, 'https://jobs.mastech.com/'],
  'HTC Global Services': [127, 'https://www.htcinc.com/careers-job-listing-us/'],
  CitiusTech: [123, 'https://www.citiustech.com/careers'],
};

describe('Mastech Digital, HTC Global Services and CitiusTech in the US (#557)', () => {
  const us = employersFor('US', ALL);

  it('gives each one for the US, as it was opened, whatever the keywords, at its weight', () => {
    const given = Object.fromEntries(
      largeEmployerBridges(us, { keywords: 'software engineer' }).map((l) => [l.company, l.url]),
    );
    for (const [company, [weight, url]] of Object.entries(CHECKED_US_TOP)) {
      expect(given[company], company).toBe(url);
      expect(us.find((e) => e.company === company)?.weight, company).toBe(weight);
    }
  });

  it('puts them among the US list by weight', () => {
    const at = (company: string) => us.findIndex((e) => e.company === company);
    // Zensar (146) before Mastech Digital (146), then Uber (143); ADP (131), HTC (127), SAP (124).
    expect(at('Zensar')).toBeLessThan(at('Mastech Digital'));
    expect(at('Mastech Digital')).toBeLessThan(at('Uber'));
    expect(at('ADP')).toBeLessThan(at('HTC Global Services'));
    expect(at('HTC Global Services')).toBeLessThan(at('SAP'));
    // SAP (124) before CitiusTech (123), then FedEx (115).
    expect(at('SAP')).toBeLessThan(at('CitiusTech'));
    expect(at('CitiusTech')).toBeLessThan(at('FedEx'));
  });

  it('gives neither outside the US', () => {
    for (const country of ['GB', 'IN'] as const) {
      const names = employersFor(country, ALL, ABROAD_SITES).map((e) => e.company);
      for (const company of Object.keys(CHECKED_US_TOP))
        expect(names, company).not.toContain(company);
    }
  });
});

/** #557: 6 more, opened the same way on 2026-12-22, each as written here, at its weight. */
const CHECKED_US_SIX: Readonly<Record<string, readonly [number, string]>> = {
  'L&T Technology Services': [
    108,
    'https://jobs.ltts.com/search/?q=software+engineer&optionsFacetsDD_country=US',
  ],
  Apexon: [104, 'https://careers.smartrecruiters.com/Apexon1'],
  'ERP Analysts': [98, 'https://careers.smartrecruiters.com/ERPAnalysts1'],
  Synopsys: [
    73,
    'https://synopsys.avature.net/careers/SearchJobs/software%20engineer?2001=21399&listFilterMode=1',
  ],
  'Denken Solutions': [52, 'https://denkensolutions.com/careers/corporate-usa/'],
  Infomatics: [48, 'https://infomaticscorp.com/jobs/'],
};

describe('6 more US addresses opened in a browser (#557)', () => {
  const us = employersFor('US', ALL);

  it('gives each one for the US, as it was opened, at its weight', () => {
    const given = Object.fromEntries(
      largeEmployerBridges(us, { keywords: 'software engineer' }).map((l) => [l.company, l.url]),
    );
    for (const [company, [weight, url]] of Object.entries(CHECKED_US_SIX)) {
      expect(given[company], company).toBe(url);
      expect(us.find((e) => e.company === company)?.weight, company).toBe(weight);
    }
    expect(Object.values(CHECKED_US_SIX).reduce((sum, [weight]) => sum + weight, 0)).toBe(483);
  });

  it('puts them among the US list by weight', () => {
    const at = (company: string) => us.findIndex((e) => e.company === company);
    for (const [first, next] of [
      ['Humana', 'L&T Technology Services'],
      ['L&T Technology Services', 'Apexon'],
      ['Apexon', 'Atlassian'],
      ['ERP Analysts', 'American Airlines'],
      ['Akamai', 'Synopsys'],
      ['Synopsys', 'Ericsson'],
      ['Nutanix', 'Denken Solutions'],
      ['Denken Solutions', 'NetApp'],
      ['Delta Air Lines', 'Infomatics'],
    ] as const) {
      expect(at(first), `${first} before ${next}`).toBeLessThan(at(next));
    }
  });

  it('opens L&T’s and Synopsys’ US search with no keywords', () => {
    const page = (company: string) =>
      largeEmployerBridges(
        us.filter((e) => e.company === company),
        {},
      )[0]?.url;
    expect(page('L&T Technology Services')).toBe(
      'https://jobs.ltts.com/search/?optionsFacetsDD_country=US',
    );
    expect(page('Synopsys')).toBe(
      'https://synopsys.avature.net/careers/SearchJobs?2001=21399&listFilterMode=1',
    );
  });
});

/** #558, batch 4: opened in a browser on 2026-12-22, each as written here, at its UK rank. */
const CHECKED_GB_FOUR: Readonly<Record<string, readonly [number, string]>> = {
  Tesco: [
    9,
    'https://careers.tesco.com/en_GB/careers/SearchJobs/software%20engineer%20United%20Kingdom',
  ],
  'Nationwide Building Society': [32, 'https://nationwide-jobs.co.uk/jobs'],
  GCHQ: [
    37,
    'https://recruitmentservices.applicationtrack.com/vx/lang-en-GB/mobile-0/appcentre-a36/brand-7/candidate/jobboard/vacancy/3',
  ],
  'CACI UK': [64, 'https://jobs.dayforcehcm.com/en-GB/caciltd/CANDIDATEPORTAL'],
  'Electronic Arts': [
    78,
    'https://jobs.ea.com/en_US/careers/SearchJobs/software%20engineer%20United%20Kingdom',
  ],
};

describe('5 more UK addresses opened in a browser (#558, batch 4)', () => {
  const gb = employersFor('GB', ALL, ABROAD_SITES);

  it('gives each one for GB, as it was opened, at its UK rank, and never for the US', () => {
    const given = Object.fromEntries(
      largeEmployerBridges(gb, { keywords: 'software engineer' }).map((l) => [l.company, l.url]),
    );
    const us = employersFor('US', ALL).map((e) => e.company);
    for (const [company, [rank, url]] of Object.entries(CHECKED_GB_FOUR)) {
      expect(given[company], company).toBe(url);
      expect(GB_EMPLOYERS[company], company).toBe(rank);
      expect(us, company).not.toContain(company);
    }
  });

  it('keeps the US Nationwide (insurance, on Workday) apart from the UK building society', () => {
    expect(employersFor('US', ALL).map((e) => e.company)).toContain('Nationwide');
    expect(gb.map((e) => e.company)).not.toContain('Nationwide');
  });

  it('opens Tesco’s and EA’s whole list with no keywords', () => {
    const page = (company: string) =>
      largeEmployerBridges(
        gb.filter((e) => e.company === company),
        {},
      )[0]?.url;
    expect(page('Tesco')).toBe('https://careers.tesco.com/en_GB/careers/SearchJobs');
    expect(page('Electronic Arts')).toBe('https://jobs.ea.com/en_US/careers/SearchJobs');
  });
});

/** #559: India addresses for 5 US employers, opened the same way on 2026-12-22, at their India rank. */
const INDIA_559_CHECKED: Readonly<Record<string, readonly [number, string]>> = {
  'L&T Technology Services': [
    33,
    'https://jobs.ltts.com/search/?q=software+engineer&optionsFacetsDD_country=IN',
  ],
  Nokia: [
    51,
    'https://jobs.nokia.com/en/sites/CX_1/jobs?keyword=software%20engineer&location=India',
  ],
  KPIT: [60, 'https://www.kpit.com/job-listing/?search=software&country=India'],
  EPAM: [72, 'https://careers.epam.com/en/jobs/india?query=software%20engineer'],
  Synopsys: [99, 'https://synopsys.avature.net/careers/SearchJobs/software%20engineer%20India'],
};
const INDIA_559 = new Set([
  ...Object.keys(INDIA_559_CHECKED),
  'Cisco',
  'Siemens',
  'GlobalLogic',
  'Fujitsu',
  'Société Générale',
  'Amdocs',
  'Thales UK',
  'BBC',
  'Tata Elxsi',
  'Sopra Steria',
]);

describe('5 India addresses opened in a browser (#559)', () => {
  const india = employersFor('IN', ALL, ABROAD_SITES);

  it('gives each one for India, as it was opened, at its India rank', () => {
    const given = Object.fromEntries(
      largeEmployerBridges(india, { keywords: 'software engineer' }).map((l) => [l.company, l.url]),
    );
    for (const [company, [rank, url]] of Object.entries(INDIA_559_CHECKED)) {
      expect(given[company], company).toBe(url);
      expect(IN_EMPLOYERS[company], company).toBe(rank);
    }
  });

  it('leaves their US addresses as they were', () => {
    const us = Object.fromEntries(
      largeEmployerBridges(employersFor('US', ALL), { keywords: 'software engineer' }).map((l) => [
        l.company,
        l.url,
      ]),
    );
    expect(us.Nokia).toBe(
      'https://jobs.nokia.com/en/sites/CX_1/jobs?keyword=software%20engineer&location=United%20States',
    );
    expect(us.EPAM).toBe(
      'https://careers.epam.com/en/jobs/united_states_of_america?query=software%20engineer',
    );
    expect(us.Synopsys).toBe(
      'https://synopsys.avature.net/careers/SearchJobs/software%20engineer?2001=21399&listFilterMode=1',
    );
  });
});

/** #558, #559: Cisco's UK and India searches and Siemens' India one, opened on 2026-12-22. */
describe('Cisco in the UK and India, Siemens in India: the country after the keywords', () => {
  const links = (country: 'GB' | 'IN', keywords?: string) =>
    Object.fromEntries(
      largeEmployerBridges(
        employersFor(country, ALL, ABROAD_SITES),
        keywords ? { keywords } : {},
      ).map((l) => [l.company, l.url]),
    );

  it('gives each as it was opened, at its rank', () => {
    expect(links('GB', 'software engineer').Cisco).toBe(
      'https://careers.cisco.com/global/en/search-results?keywords=software%20engineer%20United%20Kingdom',
    );
    expect(links('IN', 'software engineer').Cisco).toBe(
      'https://careers.cisco.com/global/en/search-results?keywords=software%20engineer%20India',
    );
    expect(links('IN', 'software engineer').Siemens).toBe(
      'https://jobs.siemens.com/en_US/externaljobs/SearchJobs/software%20engineer%20India',
    );
    expect([GB_EMPLOYERS.Cisco, IN_EMPLOYERS.Cisco, IN_EMPLOYERS.Siemens]).toEqual([51, 69, 70]);
  });

  it('opens the whole list with no keywords, and leaves Cisco’s US search as it was', () => {
    expect(links('GB').Cisco).toBe('https://careers.cisco.com/global/en/search-results');
    expect(links('IN').Siemens).toBe('https://jobs.siemens.com/en_US/externaljobs/SearchJobs');
    const us = Object.fromEntries(
      largeEmployerBridges(employersFor('US', ALL), { keywords: 'software engineer' }).map((l) => [
        l.company,
        l.url,
      ]),
    );
    expect(us.Cisco).toBe(
      'https://careers.cisco.com/global/en/search-results?keywords=software%20engineer',
    );
    expect(us.Siemens).toBeUndefined();
  });
});

/** #559: four more India addresses, opened in a browser on 2026-12-22. */
describe('GlobalLogic, Fujitsu, Société Générale and Amdocs in India', () => {
  const links = (country: 'US' | 'GB' | 'IN', keywords?: string) =>
    Object.fromEntries(
      largeEmployerBridges(
        employersFor(country, ALL, country === 'US' ? undefined : ABROAD_SITES),
        keywords ? { keywords } : {},
      ).map((l) => [l.company, l.url]),
    );

  it('gives each as it was opened, at its India rank', () => {
    const india = links('IN', 'software engineer');
    expect(india.GlobalLogic).toBe(
      'https://www.globallogic.com/career-search-page/?keywords=software%20engineer&location%5B%5D=india',
    );
    expect(india.Fujitsu).toBe(
      'https://www.jobs.global.fujitsu.com/search/?q=software%20engineer&locationsearch=IN',
    );
    expect(india['Société Générale']).toBe(
      'https://careers.societegenerale.com/en/search?query=software%20engineer&refinementList%5BjobLocation%5D%5B0%5D=India',
    );
    expect(india.Amdocs).toBe(
      'https://jobs.amdocs.com/careers?query=software%20engineer&location=India',
    );
    expect(
      ['GlobalLogic', 'Amdocs', 'Fujitsu', 'Société Générale'].map((c) => IN_EMPLOYERS[c]),
    ).toEqual([49, 59, 75, 77]);
  });

  it('leaves their US and UK addresses as they were', () => {
    expect(links('US', 'software engineer').GlobalLogic).toBe(
      'https://www.globallogic.com/career-search-page/?keywords=software%20engineer&location%5B%5D=united-states',
    );
    expect(links('GB', 'software engineer').Fujitsu).toBe(
      'https://www.jobs.global.fujitsu.com/search/?q=software%20engineer&locationsearch=GB',
    );
    expect(links('US', 'software engineer').Amdocs).toBeUndefined();
  });
});

/** #558: Thales UK and BBC, opened in a browser on 2026-12-22. */
describe('Thales UK and BBC in the UK', () => {
  const links = (keywords?: string) =>
    Object.fromEntries(
      largeEmployerBridges(employersFor('GB', ALL, ABROAD_SITES), keywords ? { keywords } : {}).map(
        (l) => [l.company, l.url],
      ),
    );

  it('gives each as it was opened, at its UK rank', () => {
    const uk = links('software engineer');
    expect(uk['Thales UK']).toBe(
      'https://careers.thalesgroup.com/global/en/search-results?keywords=software%20engineer%20United%20Kingdom',
    );
    expect(uk.BBC).toBe(
      'https://careers.bbc.co.uk/search/?q=software%20engineer&locationsearch=United%20Kingdom',
    );
    expect([GB_EMPLOYERS['Thales UK'], GB_EMPLOYERS.BBC]).toEqual([40, 36]);
  });

  it('opens the whole list with no keywords, and neither is linked in the US', () => {
    expect(links()['Thales UK']).toBe('https://careers.thalesgroup.com/global/en/search-results');
    const us = Object.fromEntries(
      largeEmployerBridges(employersFor('US', ALL), { keywords: 'software engineer' }).map((l) => [
        l.company,
        l.url,
      ]),
    );
    expect([us['Thales UK'], us.BBC]).toEqual([undefined, undefined]);
  });
});

/** #559: Tata Elxsi's and Sopra Steria's lists of India's jobs, opened on 2026-12-22. */
describe('Tata Elxsi and Sopra Steria in India: lists that take no keywords', () => {
  it('opens each list as it was opened, with or without keywords, at its India rank', () => {
    for (const keywords of ['software engineer', undefined]) {
      const india = Object.fromEntries(
        largeEmployerBridges(
          employersFor('IN', ALL, ABROAD_SITES),
          keywords ? { keywords } : {},
        ).map((l) => [l.company, l.url]),
      );
      expect(india['Tata Elxsi']).toBe('https://www.tataelxsi.com/careers/job-openings');
      expect(india['Sopra Steria']).toBe('https://careers.soprasteria.in/jobs');
    }
    expect([IN_EMPLOYERS['Tata Elxsi'], IN_EMPLOYERS['Sopra Steria']]).toEqual([63, 97]);
  });
});

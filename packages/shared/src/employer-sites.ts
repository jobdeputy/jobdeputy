import type { LinkedEmployer } from './bridges.js';

/**
 * #653: large US IT employers whose own job search (not on Workday) every person who searches in
 * the US may be linked to, beside `WORKDAY_EMPLOYERS`, largest first (`weight`: estimated IT
 * petitions, fiscal year 2023, from `packages/catalog/data/us-employers`). Links only: nothing here
 * is read, and no server code requests these hosts (`bridges-guard.test.ts`).
 *
 * Each address was opened in a browser on 2026-12-21 (never by our bot): by the maintainer, or at
 * the maintainer's request by Claude (#657, #660). Add one only after the same check. `with` holds the
 * United States as that site writes it; where it is absent, the address takes the keywords only, and
 * the person picks the place there. An empty `search`: the address takes nothing, and the person
 * searches there. ADP's `lat` and `lng` are the middle of the United States, as its own search writes it.
 * Only the API imports this file, so the web app's bundle doesn't carry it.
 */
export const EMPLOYER_SITES: readonly (LinkedEmployer &
  Required<Pick<LinkedEmployer, 'search'>> & { weight: number })[] = [
  {
    company: 'Tata Consultancy Services',
    url: 'https://ibegin.tcsapps.com/candidate/next/en-US/landing',
    search: {},
    weight: 3739,
  },
  {
    company: 'Deloitte',
    url: 'https://apply.deloitte.com/en_US/careers/SearchJobs',
    search: { inPath: '/{words}' },
    weight: 1522,
  },
  {
    company: 'Capgemini',
    url: 'https://www.capgemini.com/us-en/careers/join-capgemini/job-search/',
    search: { keywords: 'search_term' },
    weight: 1370,
  },
  {
    company: 'HCLTech',
    url: 'https://careers.hcltech.com/search/',
    search: {
      keywords: 'q',
      with: { searchResultView: 'LIST', facetFilters: '{"custCountryRegion":["United States"]}' },
    },
    weight: 1310,
  },
  {
    company: 'JPMorgan Chase',
    url: 'https://jpmc.fa.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1001/jobs',
    search: { keywords: 'keyword', with: { location: 'United States' } },
    weight: 1281,
  },
  {
    company: 'IBM',
    url: 'https://www.ibm.com/careers/search',
    search: { keywords: 'q', with: { 'field_keyword_05[0]': 'United States' } },
    weight: 1105,
  },
  {
    company: 'LTIMindtree',
    url: 'https://ltm.ripplehire.com/ripplehire/careers',
    search: {},
    weight: 1054,
  },
  {
    company: 'Oracle',
    url: 'https://careers.oracle.com/en/sites/jobsearch/jobs',
    search: { keywords: 'keyword', with: { location: 'United States' } },
    weight: 953,
  },
  {
    company: 'Wipro',
    url: 'https://careers.wipro.com/search/',
    search: { keywords: 'q', with: { locationsearch: 'United States' } },
    weight: 834,
  },
  {
    company: 'Compunnel',
    url: 'https://www.compunnel.com/job-search/',
    search: { keywords: 'keyword' },
    weight: 738,
  },
  {
    company: 'Cisco',
    url: 'https://careers.cisco.com/global/en/search-results',
    search: { keywords: 'keywords' },
    weight: 673,
  },
  { company: 'Tech Mahindra', url: 'https://careers.techmahindra.com/', search: {}, weight: 652 },
  {
    company: 'EY',
    url: 'https://careers.ey.com/ey/search/',
    search: { keywords: 'q', with: { optionsFacetsDD_country: 'US' } },
    weight: 512,
  },
  {
    company: 'ByteDance',
    url: 'https://joinbytedance.com/search',
    search: { keywords: 'keyword' },
    weight: 393,
  },
  {
    company: 'Virtusa',
    url: 'https://www.virtusa.com/careers/job-search/global/en/search-results',
    search: { keywords: 'keywords' },
    weight: 384,
  },
  {
    company: 'Eviden (Atos)',
    url: 'https://jobs.atos.net/search/',
    search: { keywords: 'q', with: { locationsearch: 'US' } },
    weight: 368,
  },
  {
    company: 'CGI',
    url: 'https://cgi.njoyn.com/CORP/xweb/xweb.asp?page=joblisting&CLID=21001',
    search: {},
    weight: 364,
  },
  {
    company: 'Charter Communications',
    url: 'https://jobs.spectrum.com/search-jobs',
    search: { keywords: 'k', with: { l: 'United States', orgIds: '4673' } },
    weight: 351,
  },
  {
    company: 'UnitedHealth Group',
    url: 'https://careers.unitedhealthgroup.com/search-jobs',
    search: { keywords: 'k', with: { l: 'United States', orgIds: '34088' } },
    weight: 349,
  },
  {
    company: 'PwC',
    url: 'https://jobs-us.pwc.com/us/en/search-results',
    search: { keywords: 'keywords' },
    weight: 330,
  },
  {
    company: 'NTT DATA',
    url: 'https://careers.nttdata.com/global/en/search-results',
    search: { keywords: 'keywords' },
    weight: 280,
  },
  {
    company: 'Birlasoft',
    url: 'https://jobs.birlasoft.com/search/',
    search: { keywords: 'q', with: { locationsearch: 'United States' } },
    weight: 275,
  },
  {
    company: 'Hexaware',
    url: 'https://jobs.hexaware.com/#en/sites/CX_1/jobs',
    search: { keywords: 'keyword', with: { location: 'United States' } },
    weight: 265,
  },
  { company: 'UST', url: 'https://www.ust.com/en/jobsearch', search: {}, weight: 260 },
  {
    company: 'Bloomberg',
    url: 'https://bloomberg.avature.net/careers/SearchJobs',
    search: { inPath: '/{words}' },
    weight: 258,
  },
  {
    company: 'Randstad',
    url: 'https://www.randstadusa.com/jobs/',
    search: { path: 'q-' },
    weight: 246,
  },
  {
    company: 'Intuit',
    url: 'https://jobs.intuit.com/search-jobs',
    search: { inPath: '/{words}' },
    weight: 237,
  },
  {
    company: 'Dell Technologies',
    url: 'https://enterpriseplatform.dell.com/hcmUI/CandidateExperience/en/sites/careers/jobs',
    search: { keywords: 'keyword', with: { location: 'United States' } },
    weight: 231,
  },
  {
    company: 'Kforce',
    url: 'https://www.kforce.com/find-work/search-jobs/#/',
    search: { keywords: 't', with: { l: '[]' } },
    weight: 218,
  },
  {
    company: 'LinkedIn',
    url: 'https://www.linkedin.com/company/linkedin/jobs/',
    search: {},
    weight: 211,
  },
  {
    company: 'General Motors',
    url: 'https://search-careers.gm.com/en/jobs/',
    search: { keywords: 'search', with: { country: 'United States of America' } },
    weight: 202,
  },
  {
    company: 'Charles Schwab',
    url: 'https://www.schwabjobs.com/search-jobs',
    search: { keywords: 'k', with: { l: 'United States', orgIds: '27326' } },
    weight: 193,
  },
  {
    company: 'HCL Global Systems',
    url: 'https://www.hclglobal.com/openings/',
    search: {},
    weight: 177,
  },
  {
    company: 'American Express',
    url: 'https://careers.americanexpress.com/en/sites/CX_1/jobs',
    search: { keywords: 'keyword', with: { location: 'United States' } },
    weight: 176,
  },
  {
    company: 'Ford',
    url: 'https://www.careers.ford.com/en/search-jobs',
    search: { keywords: 'k', with: { Country: '6252001', orgIds: '48560' } },
    weight: 165,
  },
  {
    company: 'Goldman Sachs',
    url: 'https://hdpc.fa.us2.oraclecloud.com/hcmUI/CandidateExperience/en/sites/LateralHiring/jobs',
    search: { keywords: 'keyword', with: { location: 'United States' } },
    weight: 156,
  },
  {
    company: 'DISH (EchoStar)',
    url: 'https://echostar.directapply.one/jobs/search',
    search: { inPath: '/q-{words}/l-United%20States', keywords: 'keywords' },
    weight: 152,
  },
  {
    company: 'Zensar',
    url: 'https://fa-etvl-saasfaprod1.fa.ocs.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1/jobs',
    search: {
      keywords: 'keyword',
      with: { lastSelectedFacet: 'LOCATIONS', selectedLocationsFacet: '300000000435151' },
    },
    weight: 146,
  },
  {
    company: 'Uber',
    url: 'https://iaziqy.fa.ocs.oraclecloud.com/hcmUI/CandidateExperience/en/sites/UberCareers/jobs',
    search: { keywords: 'keyword', with: { location: 'United States' } },
    weight: 143,
  },
  {
    company: 'ServiceNow',
    url: 'https://careers.servicenow.com/jobs/',
    search: { keywords: 'search', with: { country: 'United States of America' } },
    weight: 139,
  },
  { company: 'Coforge', url: 'https://careers.coforge.com/coforge/', search: {}, weight: 136 },
  {
    company: 'Fiserv',
    url: 'https://careers.fiserv.com/us/en/search-results',
    search: { keywords: 'keywords' },
    weight: 133,
  },
  {
    company: 'Infinite Computer Solutions',
    url: 'https://careers.infinite.com/TGNewUI/Search/Home/Home?partnerid=26656&siteid=5008',
    search: {},
    weight: 132,
  },
  {
    company: 'ADP',
    url: 'https://jobs.adp.com/en/jobs/',
    search: {
      keywords: 'search',
      with: { mylocation: 'United States', lat: '38.7945952', lng: '-106.5348379' },
    },
    weight: 131,
  },
  {
    company: 'SAP',
    url: 'https://jobs.sap.com/en/jobs/',
    search: { keywords: 'search', with: { location: 'All cities' } },
    weight: 124,
  },
  {
    company: 'FedEx',
    url: 'https://careers.fedex.com/jobs',
    search: { keywords: 'keyword' },
    weight: 115,
  },
  {
    company: 'Humana',
    url: 'https://careers.humana.com/us/en/search-results',
    search: { keywords: 'keywords' },
    weight: 114,
  },
];

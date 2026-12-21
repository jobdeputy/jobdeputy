import type { LinkedEmployer } from './bridges.js';

/**
 * #653: large US IT employers whose own job search (not on Workday) every person who searches in
 * the US may be linked to, beside `WORKDAY_EMPLOYERS`, largest first (`weight`: estimated IT
 * petitions, fiscal year 2023, from `packages/catalog/data/us-employers`). Links only: nothing here
 * is read, and no server code requests these hosts (`bridges-guard.test.ts`).
 *
 * The maintainer opened each address by hand on 2026-12-21 (never our bot): add one only after the
 * same check. `with` holds the United States as that site writes it; where it is absent, the
 * address the maintainer confirmed takes the keywords only, and the person picks the place there.
 * Only the API imports this file, so the web app's bundle doesn't carry it.
 */
export const EMPLOYER_SITES: readonly (LinkedEmployer &
  Required<Pick<LinkedEmployer, 'search'>> & { weight: number })[] = [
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
    company: 'Cisco',
    url: 'https://careers.cisco.com/global/en/search-results',
    search: { keywords: 'keywords' },
    weight: 673,
  },
  {
    company: 'EY',
    url: 'https://careers.ey.com/ey/search/',
    search: { keywords: 'q', with: { optionsFacetsDD_country: 'US' } },
    weight: 512,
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
    company: 'Dell Technologies',
    url: 'https://enterpriseplatform.dell.com/hcmUI/CandidateExperience/en/sites/careers/jobs',
    search: { keywords: 'keyword', with: { location: 'United States' } },
    weight: 231,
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
    company: 'Fiserv',
    url: 'https://careers.fiserv.com/us/en/search-results',
    search: { keywords: 'keywords' },
    weight: 133,
  },
];

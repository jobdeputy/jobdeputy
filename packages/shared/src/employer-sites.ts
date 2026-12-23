import type { LinkedEmployer } from './bridges.js';
import type { AbroadEmployer, ListedEmployer } from './employer-countries.js';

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
 * #558: `abroad.GB` is the employer's UK address, opened in a browser on 2026-12-22 and seen to
 * list UK jobs; #559: `abroad.IN` its India address, opened the same way that day and seen to list
 * India's jobs. Its US address stays as it is, for the US only.
 * #557: the 20 from Atlassian to Verisk were opened one by one in a browser on 2026-12-22, each
 * address as written here. KPMG and Ericsson, linked before only outside the US, moved here with
 * their UK and India addresses unchanged. `plus`: the site's form writes spaces as `+`. KPIT's and
 * Visionet's addresses fix their search (KPIT's word `software`, Visionet's software category), as
 * the checked addresses did: neither takes the person's keywords.
 * #557: Staples, Nutanix, NetApp and Delta Air Lines were opened the same way on 2026-12-22.
 * #557: Mastech Digital's and HTC Global Services' job lists were opened the same way that day and
 * seen to list US jobs. Neither address takes keywords (HTC's is its US list), so the person searches there.
 * CitiusTech's careers page links to its job list (which listed a US job that day); the list's own
 * address carries a token, so the link is the careers page, one click from Open Roles.
 * #558, #559: Cisco's UK and India addresses, its search with the country after the keywords (the
 * address has no country filter that works), were opened the same way on 2026-12-22.
 * #559: L&T Technology Services', Nokia's, KPIT's, EPAM's and Synopsys' India addresses were opened
 * the same way on 2026-12-22 and seen to list India's jobs (Synopsys' search takes "India" after the keywords).
 * #557: L&T Technology Services, Apexon, ERP Analysts, Synopsys, Denken Solutions and Infomatics were
 * opened the same way on 2026-12-22, each address as written here, and seen to list US jobs. L&T's
 * and Synopsys' take the keywords with the United States; the other four are small boards of US
 * jobs only, and take nothing. Synopsys' weight counts Ansys, merged into it.
 * Only the API imports this file, so the web app's bundle doesn't carry it.
 */
export const EMPLOYER_SITES: readonly (ListedEmployer &
  Required<Pick<LinkedEmployer, 'search'>>)[] = [
  {
    company: 'Tata Consultancy Services',
    url: 'https://ibegin.tcsapps.com/candidate/next/en-US/landing',
    search: {},
    abroad: {
      GB: {
        url: 'https://ibegin.tcsapps.com/candidate/next/en-GB/jobs/search',
        search: {
          with: { page: '1', size: '10', regular: 'true', walkin: 'true', sort: 'relevance desc' },
        },
      },
      IN: {
        url: 'https://ibegin.tcsapps.com/candidate/next/en-IN/jobs/search',
        search: {
          with: { page: '1', size: '10', regular: 'true', walkin: 'true', sort: 'relevance desc' },
        },
      },
    },
    weight: 3739,
  },
  {
    company: 'Deloitte',
    url: 'https://apply.deloitte.com/en_US/careers/SearchJobs',
    search: { inPath: '/{words}' },
    abroad: {
      GB: {
        url: 'https://apply.deloitte.co.uk/UKCareers/SearchJobs',
        search: { inPath: '/{words}' },
      },
      IN: {
        url: 'https://usijobs.deloitte.com/en_US/careersUSI/SearchJobs',
        search: { inPath: '/{words}' },
      },
    },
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
    abroad: {
      GB: {
        url: 'https://careers.hcltech.com/search/',
        search: {
          keywords: 'q',
          with: {
            searchResultView: 'LIST',
            facetFilters: '{"custCountryRegion":["United Kingdom"]}',
          },
        },
      },
      IN: {
        url: 'https://careers.hcltech.com/search/',
        search: {
          keywords: 'q',
          with: { searchResultView: 'LIST', facetFilters: '{"custCountryRegion":["India"]}' },
        },
      },
    },
    weight: 1310,
  },
  {
    company: 'JPMorgan Chase',
    url: 'https://jpmc.fa.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1001/jobs',
    search: { keywords: 'keyword', with: { location: 'United States' } },
    abroad: {
      GB: {
        url: 'https://jpmc.fa.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1001/jobs',
        search: { keywords: 'keyword', with: { location: 'United Kingdom' } },
      },
      IN: {
        url: 'https://jpmc.fa.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1001/jobs',
        search: { keywords: 'keyword', with: { location: 'India' } },
      },
    },
    weight: 1281,
  },
  {
    company: 'IBM',
    url: 'https://www.ibm.com/careers/search',
    search: { keywords: 'q', with: { 'field_keyword_05[0]': 'United States' } },
    abroad: {
      GB: {
        url: 'https://www.ibm.com/careers/search',
        search: { keywords: 'q', with: { 'field_keyword_05[0]': 'United Kingdom' } },
      },
      IN: {
        url: 'https://www.ibm.com/careers/search',
        search: { keywords: 'q', with: { 'field_keyword_05[0]': 'India' } },
      },
    },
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
    abroad: {
      GB: {
        url: 'https://careers.oracle.com/en/sites/jobsearch/jobs',
        search: { keywords: 'keyword', with: { location: 'United Kingdom' } },
      },
      IN: {
        url: 'https://careers.oracle.com/en/sites/jobsearch/jobs',
        search: { keywords: 'keyword', with: { location: 'India' } },
      },
    },
    weight: 953,
  },
  {
    company: 'Wipro',
    url: 'https://careers.wipro.com/search/',
    search: { keywords: 'q', with: { locationsearch: 'United States' } },
    abroad: {
      GB: {
        url: 'https://careers.wipro.com/search/',
        search: { keywords: 'q', with: { locationsearch: 'GB' } },
      },
      IN: {
        url: 'https://careers.wipro.com/search/',
        search: { keywords: 'q', with: { locationsearch: 'India' } },
      },
    },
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
    abroad: {
      GB: {
        url: 'https://careers.cisco.com/global/en/search-results',
        search: { inPath: '?keywords={words}%20United%20Kingdom' },
      },
      IN: {
        url: 'https://careers.cisco.com/global/en/search-results',
        search: { inPath: '?keywords={words}%20India' },
      },
    },
    weight: 673,
  },
  { company: 'Tech Mahindra', url: 'https://careers.techmahindra.com/', search: {}, weight: 652 },
  {
    company: 'EY',
    url: 'https://careers.ey.com/ey/search/',
    search: { keywords: 'q', with: { optionsFacetsDD_country: 'US' } },
    abroad: {
      GB: {
        url: 'https://careers.ey.com/ey/search/',
        search: { keywords: 'q', with: { optionsFacetsDD_country: 'GB' } },
      },
      IN: {
        url: 'https://careers.ey.com/ey/search/',
        search: { keywords: 'q', with: { optionsFacetsDD_country: 'IN' } },
      },
    },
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
    abroad: {
      GB: {
        url: 'https://jobs.atos.net/search/',
        search: { keywords: 'q', with: { locationsearch: 'United Kingdom' } },
      },
    },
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
    abroad: {
      IN: {
        url: 'https://careers.unitedhealthgroup.com/search-jobs',
        search: { inPath: '/{words}/India/34088/1/2/1269750/22/79/50/2' },
      },
    },
    weight: 349,
  },
  {
    company: 'PwC',
    url: 'https://jobs-us.pwc.com/us/en/search-results',
    search: { keywords: 'keywords' },
    abroad: {
      GB: { url: 'https://jobs.pwc.co.uk/uk/en/search-results', search: { keywords: 'keywords' } },
      IN: {
        url: 'https://jobs-ta.pwc.com/global/en/ac-india-job-search',
        search: { keywords: 'keywords' },
      },
    },
    weight: 330,
  },
  {
    company: 'NTT DATA',
    url: 'https://careers.nttdata.com/global/en/search-results',
    search: { keywords: 'keywords' },
    abroad: {
      IN: {
        url: 'https://careers-inc.nttdata.com/search/',
        search: { keywords: 'q', with: { locationsearch: 'India' } },
      },
    },
    weight: 280,
  },
  {
    company: 'Birlasoft',
    url: 'https://jobs.birlasoft.com/search/',
    search: { keywords: 'q', with: { locationsearch: 'United States' } },
    abroad: {
      IN: {
        url: 'https://jobs.birlasoft.com/search/',
        search: { keywords: 'q', with: { locationsearch: 'India' } },
      },
    },
    weight: 275,
  },
  {
    company: 'Hexaware',
    url: 'https://jobs.hexaware.com/#en/sites/CX_1/jobs',
    search: { keywords: 'keyword', with: { location: 'United States' } },
    abroad: {
      IN: {
        url: 'https://jobs.hexaware.com/#en/sites/CX_1/jobs',
        search: { keywords: 'keyword', with: { location: 'India' } },
      },
    },
    weight: 265,
  },
  { company: 'UST', url: 'https://www.ust.com/en/jobsearch', search: {}, weight: 260 },
  {
    company: 'Bloomberg',
    url: 'https://bloomberg.avature.net/careers/SearchJobs',
    search: { inPath: '/{words}' },
    abroad: {
      GB: {
        url: 'https://bloomberg.avature.net/careers/SearchJobs',
        search: {
          inPath: '/{words}',
          with: { '1845': '[162558]', '1845_format': '3996', listFilterMode: '1' },
        },
      },
    },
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
    abroad: {
      GB: {
        url: 'https://enterpriseplatform.dell.com/hcmUI/CandidateExperience/en/sites/careers/jobs',
        search: { keywords: 'keyword', with: { location: 'United Kingdom' } },
      },
      IN: {
        url: 'https://enterpriseplatform.dell.com/hcmUI/CandidateExperience/en/sites/careers/jobs',
        search: { keywords: 'keyword', with: { location: 'India' } },
      },
    },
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
    abroad: {
      IN: {
        url: 'https://careers.americanexpress.com/en/sites/CX_1/jobs',
        search: { keywords: 'keyword', with: { location: 'India' } },
      },
    },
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
    abroad: {
      GB: {
        url: 'https://hdpc.fa.us2.oraclecloud.com/hcmUI/CandidateExperience/en/sites/LateralHiring/jobs',
        search: { keywords: 'keyword', with: { location: 'United Kingdom' } },
      },
      IN: {
        url: 'https://hdpc.fa.us2.oraclecloud.com/hcmUI/CandidateExperience/en/sites/LateralHiring/jobs',
        search: { keywords: 'keyword', with: { location: 'India' } },
      },
    },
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
    abroad: {
      IN: {
        url: 'https://fa-etvl-saasfaprod1.fa.ocs.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1/jobs',
        search: { keywords: 'keyword', with: { location: 'India' } },
      },
    },
    weight: 146,
  },
  { company: 'Mastech Digital', url: 'https://jobs.mastech.com/', search: {}, weight: 146 },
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
    abroad: {
      GB: {
        url: 'https://careers.servicenow.com/jobs/',
        search: { keywords: 'search', with: { country: 'United Kingdom' } },
      },
      IN: {
        url: 'https://careers.servicenow.com/jobs/',
        search: { keywords: 'search', with: { country: 'India' } },
      },
    },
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
    company: 'HTC Global Services',
    url: 'https://www.htcinc.com/careers-job-listing-us/',
    search: {},
    weight: 127,
  },
  {
    company: 'SAP',
    url: 'https://jobs.sap.com/en/jobs/',
    search: { keywords: 'search', with: { location: 'All cities' } },
    abroad: {
      GB: {
        url: 'https://jobs.sap.com/en/jobs/',
        search: { keywords: 'search', with: { country: 'United Kingdom' } },
      },
      IN: {
        url: 'https://jobs.sap.com/en/jobs/',
        search: { keywords: 'search', with: { country: 'India' } },
      },
    },
    weight: 124,
  },
  { company: 'CitiusTech', url: 'https://www.citiustech.com/careers', search: {}, weight: 123 },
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
  {
    company: 'L&T Technology Services',
    url: 'https://jobs.ltts.com/search/',
    search: { keywords: 'q', with: { optionsFacetsDD_country: 'US' }, plus: true },
    abroad: {
      IN: {
        url: 'https://jobs.ltts.com/search/',
        search: { keywords: 'q', with: { optionsFacetsDD_country: 'IN' }, plus: true },
      },
    },
    weight: 108,
  },
  {
    company: 'Apexon',
    url: 'https://careers.smartrecruiters.com/Apexon1',
    search: {},
    weight: 104,
  },
  {
    company: 'Atlassian',
    url: 'https://www.atlassian.com/company/careers/all-jobs',
    search: { keywords: 'search', with: { team: '', location: 'United States' } },
    weight: 103,
  },
  {
    company: 'ERP Analysts',
    url: 'https://careers.smartrecruiters.com/ERPAnalysts1',
    search: {},
    weight: 98,
  },
  {
    company: 'American Airlines',
    url: 'https://jobs.aa.com/search/',
    search: { keywords: 'q', with: { locationsearch: 'United States' }, plus: true },
    weight: 95,
  },
  {
    company: 'Starbucks',
    url: 'https://apply.starbucks.com/careers',
    search: { keywords: 'query', with: { location: 'United States' } },
    weight: 89,
  },
  {
    company: 'EPAM',
    url: 'https://careers.epam.com/en/jobs/united_states_of_america',
    search: { keywords: 'query' },
    abroad: {
      IN: { url: 'https://careers.epam.com/en/jobs/india', search: { keywords: 'query' } },
    },
    weight: 88,
  },
  {
    company: 'Perficient',
    url: 'https://fa-etqd-saasfaprod1.fa.ocs.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1/jobs',
    search: { keywords: 'keyword', with: { location: 'United States' } },
    weight: 87,
  },
  {
    company: 'Citizens',
    url: 'https://hcgn.fa.us2.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1/jobs',
    search: { keywords: 'keyword', with: { location: 'United States' } },
    weight: 81,
  },
  {
    company: 'John Deere',
    url: 'https://careers.deere.com/careers',
    search: { keywords: 'query', with: { location: 'United States' } },
    weight: 78,
  },
  {
    company: 'KPMG',
    url: 'https://www.kpmguscareers.com/job-search/',
    search: { keywords: 'keyword' },
    abroad: {
      GB: { url: 'https://experienced.kpmgcareers.co.uk/search/', search: { keywords: 'q' } },
    },
    weight: 77,
  },
  {
    company: 'GlobalLogic',
    url: 'https://www.globallogic.com/career-search-page/',
    search: { keywords: 'keywords', with: { 'location%5B%5D': 'united-states' } },
    weight: 74,
    abroad: {
      // #559: the same search with India as its location, opened on 2026-12-22 (Chennai, Hyderabad).
      IN: {
        url: 'https://www.globallogic.com/career-search-page/',
        search: { keywords: 'keywords', with: { 'location%5B%5D': 'india' } },
      },
    },
  },
  {
    company: 'Akamai',
    url: 'https://jobs.akamai.com/en/sites/CX_1/jobs',
    search: { keywords: 'keyword', with: { location: 'United States' } },
    weight: 74,
  },
  {
    company: 'Synopsys',
    url: 'https://synopsys.avature.net/careers/SearchJobs',
    search: { inPath: '/{words}', with: { '2001': '21399', listFilterMode: '1' } },
    abroad: {
      IN: {
        url: 'https://synopsys.avature.net/careers/SearchJobs',
        search: { inPath: '/{words}%20India' },
      },
    },
    weight: 73,
  },
  {
    company: 'Ericsson',
    url: 'https://ericsson.eightfold.ai/careers',
    search: { keywords: 'query', with: { location: 'United States' } },
    abroad: {
      IN: {
        url: 'https://ericsson.eightfold.ai/careers',
        search: { keywords: 'query', with: { location: 'India' } },
      },
    },
    weight: 69,
  },
  {
    company: 'Netflix',
    url: 'https://explore.jobs.netflix.net/careers',
    search: { keywords: 'query', with: { location: 'United States' } },
    weight: 68,
  },
  {
    company: 'KPIT',
    url: 'https://www.kpit.com/job-listing/',
    search: { with: { search: 'software', country: 'United States' }, plus: true },
    abroad: {
      IN: {
        url: 'https://www.kpit.com/job-listing/',
        search: { with: { search: 'software', country: 'India' }, plus: true },
      },
    },
    weight: 64,
  },
  {
    company: 'Nokia',
    url: 'https://jobs.nokia.com/en/sites/CX_1/jobs',
    search: { keywords: 'keyword', with: { location: 'United States' } },
    abroad: {
      IN: {
        url: 'https://jobs.nokia.com/en/sites/CX_1/jobs',
        search: { keywords: 'keyword', with: { location: 'India' } },
      },
    },
    weight: 62,
  },
  {
    company: 'Collabera',
    url: 'https://www.collabera.com/job-search/',
    search: { keywords: 'keyword', plus: true },
    weight: 60,
  },
  {
    company: "Macy's",
    url: 'https://ebwh.fa.us2.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1001/jobs',
    search: { keywords: 'keyword', with: { location: 'United States' } },
    weight: 59,
  },
  {
    company: 'Visionet',
    url: 'https://www.visionet.com/job',
    search: { with: { field_job_category_target_id: '12', field_job_country_target_id: '10' } },
    weight: 58,
  },
  {
    company: 'Fortinet',
    url: 'https://edel.fa.us2.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_2001/jobs',
    search: { keywords: 'keyword', with: { location: 'United States' } },
    weight: 57,
  },
  {
    company: 'Photon',
    url: 'https://fa-ertb-saasfaprod1.fa.ocs.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_2001/jobs',
    search: { keywords: 'keyword', with: { location: 'United States' } },
    weight: 55,
  },
  {
    company: 'Verisk',
    url: 'https://fa-ewmy-saasfaprod1.fa.ocs.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1/jobs',
    search: { keywords: 'keyword', with: { location: 'United States' } },
    weight: 54,
  },
  {
    company: 'Staples',
    url: 'https://fa-exhh-saasfaprod1.fa.ocs.oraclecloud.com/hcmUI/CandidateExperience/en/sites/StaplesInc/jobs',
    search: { keywords: 'keyword', with: { location: 'United States' } },
    weight: 53,
  },
  {
    company: 'Nutanix',
    url: 'https://careers.nutanix.com/en/jobs/',
    search: { keywords: 'search', with: { country: 'United States' }, plus: true },
    weight: 52,
  },
  {
    company: 'Denken Solutions',
    url: 'https://denkensolutions.com/careers/corporate-usa/',
    search: {},
    weight: 52,
  },
  {
    company: 'NetApp',
    url: 'https://careers.netapp.com/search-jobs',
    search: { inPath: '/{words}/United%20States/27600/1/2/6252001/39x76/-98x5/50/2' },
    weight: 51,
  },
  {
    company: 'Delta Air Lines',
    url: 'https://delta.avature.net/en_US/careers/SearchJobs',
    search: { inPath: '/{words}' },
    weight: 48,
  },
  { company: 'Infomatics', url: 'https://infomaticscorp.com/jobs/', search: {}, weight: 48 },
];

/**
 * #558: large employers linked only for people who search outside the US, with their address for
 * that country. Some are UK employers; Google, Apple, Microsoft, Meta and Cognizant have their US
 * links among the bridge sites (`bridges.ts`), and TikTok is ByteDance's UK name. Opened in a
 * browser like the rest, never by our bot. #559: India's too, such as Infosys, Flipkart and Bank of
 * America (whose Workday site, `lateral-us`, is for the US only: `employersFor` gives its India
 * address in its place). Bosch's and Bank of America's searches want the keywords amid their query,
 * so `inPath` holds the query, as those sites write it.
 * #558, 2026-12-22, batch 3: NatWest Group to Just Eat Takeaway, and Standard Chartered's and
 * Publicis Sapient's UK addresses, opened in a browser the same way, each as written here.
 * BAE Systems' is its software engineering jobs in the UK, a category rather than a search, and
 * Avanade's filters to the UK but ignores the keywords: both take none, as Sky's (Avanade keeps
 * its Workday site in the US, as Bank of America does). Rolls-Royce's wants the country before
 * the keywords, so `inPath` holds the query.
 */
export const ABROAD_SITES: readonly AbroadEmployer[] = [
  {
    company: 'BT',
    abroad: {
      GB: {
        url: 'https://jobs.bt.com/search/',
        search: { keywords: 'q', with: { locationsearch: 'United Kingdom' } },
      },
    },
  },
  {
    company: 'Marks & Spencer',
    abroad: {
      GB: {
        url: 'https://jobs.marksandspencer.com/job-search',
        search: { keywords: 'query', with: { 'country%5B0%5D': 'United Kingdom' } },
      },
    },
  },
  {
    company: 'Cognizant',
    abroad: {
      GB: {
        url: 'https://careers.cognizant.com/uki-en/jobs/',
        search: {
          keywords: 'keyword',
          with: { location: 'United Kingdom', cname: 'United Kingdom', ccode: 'GB' },
        },
      },
      IN: {
        url: 'https://careers.cognizant.com/india-en/jobs/',
        search: { keywords: 'keyword', with: { location: 'India', cname: 'India', ccode: 'IN' } },
      },
    },
  },
  {
    company: 'Fujitsu',
    abroad: {
      GB: {
        url: 'https://www.jobs.global.fujitsu.com/search/',
        search: { keywords: 'q', with: { locationsearch: 'GB' } },
      },
      // #559: the same search for India (42 for "software engineer" on 2026-12-22).
      IN: {
        url: 'https://www.jobs.global.fujitsu.com/search/',
        search: { keywords: 'q', with: { locationsearch: 'IN' } },
      },
    },
  },
  {
    company: 'Sky',
    abroad: { GB: { url: 'https://careers.sky.com/jobs?team=product+and+technology', search: {} } },
  },
  {
    company: 'Google',
    abroad: {
      GB: {
        url: 'https://www.google.com/about/careers/applications/jobs/results/',
        search: { keywords: 'q', with: { location: 'United Kingdom' } },
      },
      IN: {
        url: 'https://www.google.com/about/careers/applications/jobs/results/',
        search: { keywords: 'q', with: { location: 'India' } },
      },
    },
  },
  {
    company: 'HSBC',
    abroad: {
      GB: {
        url: 'https://apply.careers.hsbc.com/search/',
        search: { keywords: 'q', with: { locationsearch: 'GB' } },
      },
      IN: {
        url: 'https://apply.careers.hsbc.com/search/',
        search: { keywords: 'q', with: { locationsearch: 'India' } },
      },
    },
  },
  {
    company: 'Microsoft',
    abroad: {
      GB: {
        url: 'https://apply.careers.microsoft.com/careers',
        search: { keywords: 'query', with: { location: 'United Kingdom' } },
      },
      IN: {
        url: 'https://apply.careers.microsoft.com/careers',
        search: { keywords: 'query', with: { location: 'India' } },
      },
    },
  },
  {
    company: 'Apple',
    abroad: {
      GB: {
        url: 'https://jobs.apple.com/en-gb/search',
        search: { keywords: 'search', with: { location: 'united-kingdom-GBR' } },
      },
      IN: {
        url: 'https://jobs.apple.com/en-in/search',
        search: { keywords: 'search', with: { location: 'india-INDC' } },
      },
    },
  },
  {
    company: 'Meta',
    abroad: {
      GB: {
        url: 'https://www.metacareers.com/jobsearch/',
        search: { keywords: 'q', with: { 'offices[0]': 'London, UK' } },
      },
      IN: {
        url: 'https://www.metacareers.com/jobsearch/',
        search: {
          keywords: 'q',
          with: {
            'offices[0]': 'Bangalore, India',
            'offices[1]': 'Hyderabad, India',
            'offices[2]': 'Gurgaon, India',
            'offices[3]': 'Mumbai, India',
          },
        },
      },
    },
  },
  {
    company: 'TikTok',
    abroad: {
      GB: {
        url: 'https://lifeattiktok.com/search',
        search: { keywords: 'keyword', with: { location_code_list: 'CT_93' } },
      },
    },
  },
  {
    company: 'NatWest Group',
    abroad: {
      GB: {
        url: 'https://jobs.natwestgroup.com/search/jobs/in/country/united-kingdom',
        search: { keywords: 'q', plus: true },
      },
    },
  },
  {
    company: 'Vodafone',
    abroad: {
      GB: {
        url: 'https://jobs.vodafone.com/careers',
        search: { keywords: 'query', with: { location: 'United Kingdom' } },
      },
    },
  },
  {
    company: 'BAE Systems',
    abroad: {
      GB: {
        url: 'https://jobsearch.baesystems.com/browse-jobs/software-engineering-jobs',
        search: {},
      },
    },
  },
  {
    company: 'Rolls-Royce',
    abroad: {
      GB: {
        url: 'https://careers.rolls-royce.com/en/jobs',
        search: { inPath: '?country=United+Kingdom&search={words}', plus: true },
      },
    },
  },
  {
    company: 'Leonardo UK',
    abroad: {
      GB: {
        url: 'https://careers.uk.leonardo.com/gb/en/search-results',
        search: { keywords: 'keywords' },
      },
    },
  },
  {
    company: 'QinetiQ',
    abroad: {
      GB: {
        url: 'https://careers.qinetiq.com/search',
        search: { keywords: 'q', with: { locationsearch: 'United Kingdom' }, plus: true },
      },
    },
  },
  {
    company: 'Avanade',
    abroad: {
      GB: {
        url: 'https://www.avanade.com/en-gb/career/search-jobs?keywords=software+engineer&country=United+Kingdom',
        search: {},
      },
    },
  },
  {
    company: 'Sopra Steria UK',
    abroad: {
      GB: {
        url: 'https://careers.soprasteria.co.uk/uk/en/search-results',
        search: { keywords: 'keywords' },
      },
    },
  },
  {
    company: 'Kainos',
    abroad: {
      GB: {
        url: 'https://careers.kainos.com/gb/en/search-results',
        search: { keywords: 'keywords', with: { qcountry: 'United Kingdom' } },
      },
    },
  },
  {
    company: 'Arm',
    abroad: {
      GB: {
        url: 'https://careers.arm.com/search-jobs',
        search: { keywords: 'k', with: { l: 'United Kingdom' }, plus: true },
      },
    },
  },
  {
    company: 'Just Eat Takeaway',
    abroad: {
      GB: {
        url: 'https://careers.justeattakeaway.com/global/en/search-results',
        search: { keywords: 'keywords', with: { qcountry: 'United Kingdom' } },
      },
    },
  },
  {
    company: 'Infosys',
    abroad: {
      IN: {
        url: 'https://career.infosys.com/jobs',
        search: { with: { companyhiringtype: 'IL', countrycode: 'IN' } },
      },
    },
  },
  {
    company: 'Bank of America',
    abroad: {
      IN: {
        url: 'https://careers.bankofamerica.com/en-us/job-search',
        search: {
          inPath:
            '?ref=search&start=0&rows=10&search=jobsByLocation&keywords={words}&searchstring=India',
        },
      },
    },
  },
  {
    company: 'Bosch',
    abroad: {
      IN: { url: 'https://jobs.bosch.com/en/', search: { inPath: '?country=in&search={words}' } },
    },
  },
  {
    company: 'Standard Chartered',
    abroad: {
      GB: {
        url: 'https://jobs.standardchartered.com/search/',
        search: { keywords: 'q', with: { locationsearch: 'United Kingdom' }, plus: true },
      },
      IN: {
        url: 'https://jobs.standardchartered.com/search/',
        search: { keywords: 'q', with: { locationsearch: 'India' } },
      },
    },
  },
  {
    company: 'Publicis Sapient',
    abroad: {
      GB: {
        url: 'https://careers.publicissapient.com/job-search',
        search: { keywords: 'keywords', with: { country: 'United Kingdom' }, plus: true },
      },
      IN: {
        url: 'https://careers.publicissapient.com/job-search',
        search: { keywords: 'keyword', with: { country: 'India' } },
      },
    },
  },
  {
    company: 'Flipkart',
    abroad: { IN: { url: 'https://www.flipkartcareers.com/jobslist', search: {} } },
  },
  {
    company: 'BNY',
    abroad: {
      IN: {
        url: 'https://eofe.fa.us2.oraclecloud.com/hcmUI/CandidateExperience/en/sites/BNY-Careers/jobs',
        search: { keywords: 'keyword', with: { location: 'India' } },
      },
    },
  },
  // #558, batch 4: opened in a browser on 2026-12-22 and seen to list UK jobs. Tesco's and EA's
  // searches take no country, but "United Kingdom" after the keywords gives their UK jobs (as
  // their own search box does); with no keywords the page is the employer's whole list.
  // GCHQ, CACI UK and Nationwide Building Society list UK jobs only and take no keywords.
  {
    company: 'Tesco',
    abroad: {
      GB: {
        url: 'https://careers.tesco.com/en_GB/careers/SearchJobs',
        search: { inPath: '/{words}%20United%20Kingdom' },
      },
    },
  },
  {
    company: 'Nationwide Building Society',
    abroad: { GB: { url: 'https://nationwide-jobs.co.uk/jobs', search: {} } },
  },
  {
    company: 'GCHQ',
    abroad: {
      GB: {
        url: 'https://recruitmentservices.applicationtrack.com/vx/lang-en-GB/mobile-0/appcentre-a36/brand-7/candidate/jobboard/vacancy/3',
        search: {},
      },
    },
  },
  {
    company: 'CACI UK',
    abroad: {
      GB: { url: 'https://jobs.dayforcehcm.com/en-GB/caciltd/CANDIDATEPORTAL', search: {} },
    },
  },
  {
    company: 'Electronic Arts',
    abroad: {
      GB: {
        url: 'https://jobs.ea.com/en_US/careers/SearchJobs',
        search: { inPath: '/{words}%20United%20Kingdom' },
      },
    },
  },
  // #559: opened in a browser on 2026-12-22; its search takes no country, but "India" after the
  // keywords gives India's jobs (252 for "software engineer India", in Noida and elsewhere).
  {
    company: 'Siemens',
    abroad: {
      IN: {
        url: 'https://jobs.siemens.com/en_US/externaljobs/SearchJobs',
        search: { inPath: '/{words}%20India' },
      },
    },
  },
  // #558, 2026-12-22: Thales' search finds the UK's jobs with "United Kingdom" after the
  // keywords (87 for "software engineer United Kingdom", in Reading, Belfast, Glasgow and
  // Crawley), as Cisco's does; BBC's search with the UK as its location (4 for "software
  // engineer", in London, Glasgow, Cardiff and Salford).
  {
    company: 'Thales UK',
    abroad: {
      GB: {
        url: 'https://careers.thalesgroup.com/global/en/search-results',
        search: { inPath: '?keywords={words}%20United%20Kingdom' },
      },
    },
  },
  {
    company: 'BBC',
    abroad: {
      GB: {
        url: 'https://careers.bbc.co.uk/search/',
        search: { keywords: 'q', with: { locationsearch: 'United Kingdom' } },
      },
    },
  },
  // #559, 2026-12-22: Société Générale's search with its India location filter (54 for
  // "software"), and Amdocs' with India as the location (8 for "software", all in India).
  {
    company: 'Société Générale',
    abroad: {
      IN: {
        url: 'https://careers.societegenerale.com/en/search',
        search: { keywords: 'query', with: { 'refinementList%5BjobLocation%5D%5B0%5D': 'India' } },
      },
    },
  },
  // #559, 2026-12-22: two lists of India's jobs that take no keywords (each showed the same
  // jobs with any): Tata Elxsi's openings (in Bangalore, Pune, Chennai and Trivandrum) and
  // Sopra Steria's India site (85 jobs, in Noida and elsewhere in India).
  {
    company: 'Tata Elxsi',
    abroad: { IN: { url: 'https://www.tataelxsi.com/careers/job-openings', search: {} } },
  },
  {
    company: 'Sopra Steria',
    abroad: { IN: { url: 'https://careers.soprasteria.in/jobs', search: {} } },
  },
  {
    company: 'Amdocs',
    abroad: {
      IN: {
        url: 'https://jobs.amdocs.com/careers',
        search: { keywords: 'query', with: { location: 'India' } },
      },
    },
  },
];

import type { LinkedEmployer } from './bridges.js';

/**
 * #558, #559: the countries large employers' links are given for. A person who searches in one of them
 * is linked to that country's employers (`GET /me/employer-links?country=`, the MCP tool
 * `list_employer_links`); in no other country is any employer linked.
 */
export const LINK_COUNTRIES = ['US', 'GB', 'IN'] as const;
export type LinkCountry = (typeof LINK_COUNTRIES)[number];

/**
 * #558: the large employers linked for people who search in Great Britain, by company (as
 * `WORKDAY_EMPLOYERS` and `EMPLOYER_SITES` name it), with each one's rank among the 100 largest UK
 * IT employers (1: the largest). Each is either a Workday career site whose address filters no
 * country (a Workday link takes only the keywords, `?q=`, so it searches the employer's jobs in
 * every country, the UK's too), or a site with a UK address of its own (`abroad.GB` in
 * `employer-sites.ts`), opened in a browser on 2026-12-22 and seen to list UK jobs. A site's US
 * address is never given here.
 *
 * The rank is from the UK coverage study of 2026-12-21 (#558, `docs/studies/uk-coverage.md`):
 * employers ordered by their UK headcount band in the gender pay gap service's open data for 2024
 * and 2025 (UK government, Open Government Licence v3.0), IT and telecom employers first within a
 * band. Inside a band it is not a size order. Lloyds, John Lewis, AVEVA, LSEG and Leidos UK are on
 * Workday too, but their sites are not confirmed: each is added once a person has opened it.
 * Batch 4 (2026-12-22): Tesco, Nationwide Building Society, GCHQ, CACI UK and Electronic Arts.
 */
export const GB_EMPLOYERS: Readonly<Record<string, number>> = {
  BT: 3,
  PwC: 5,
  Barclays: 6,
  'NatWest Group': 8,
  Tesco: 9,
  'Marks & Spencer': 11,
  Cognizant: 15,
  Fujitsu: 16,
  Sky: 19,
  Vodafone: 21,
  'Tata Consultancy Services': 22,
  Accenture: 23,
  Deloitte: 24,
  EY: 25,
  KPMG: 26,
  Google: 27,
  IBM: 28,
  'JPMorgan Chase': 29,
  HSBC: 30,
  'Nationwide Building Society': 32,
  Citi: 33,
  Bloomberg: 34,
  BBC: 36,
  GCHQ: 37,
  'BAE Systems': 38,
  'Rolls-Royce': 39,
  'Thales UK': 40,
  'Leonardo UK': 41,
  QinetiQ: 42,
  Microsoft: 45,
  Apple: 46,
  Meta: 47,
  Salesforce: 48,
  Oracle: 49,
  SAP: 50,
  Cisco: 51,
  'Dell Technologies': 52,
  HP: 53,
  'Eviden (Atos)': 56,
  Avanade: 57,
  'Sopra Steria UK': 58,
  Wipro: 61,
  HCLTech: 62,
  'CACI UK': 64,
  Kainos: 65,
  FIS: 74,
  ServiceNow: 75,
  TikTok: 76,
  'Electronic Arts': 78,
  Arm: 86,
  'Just Eat Takeaway': 88,
  'Publicis Sapient': 89,
  'Goldman Sachs': 91,
  'Morgan Stanley': 92,
  'Standard Chartered': 95,
  Mastercard: 96,
  Visa: 97,
  Expedia: 99,
};

/**
 * #559: the large employers linked for people who search in India, by company, with each one's
 * rank among the 100 largest IT employers in India (1: the largest). Each is either a Workday
 * career site whose address filters no country, so its keyword search covers India's jobs too, or
 * a site with an India address of its own (`abroad.IN` in `employer-sites.ts`), opened in a browser
 * on 2026-12-22 and seen to list India's jobs. A site's US address is never given here. Bank of
 * America's Workday site (`lateral-us`) is for the US only: it is linked at its own India address.
 * LSEG's Workday site is not confirmed.
 *
 * The rank is from the India coverage study of 2026-12-21 (#559, `docs/studies/india-coverage.md`):
 * employers ordered by their India headcount from public sources (results, annual reports, company
 * pages, news), a judgment rather than a measurement. Apple, Meta and ServiceNow are not in that top
 * 100 but have an India address that was opened: they come after it (101 to 103), by name. Whether
 * Northern Trust's and PayPal's India jobs are on the same Workday site is not confirmed.
 */
export const IN_EMPLOYERS: Readonly<Record<string, number>> = {
  'Tata Consultancy Services': 1,
  Accenture: 2,
  Infosys: 3,
  Cognizant: 4,
  Wipro: 5,
  HCLTech: 6,
  Deloitte: 8,
  IBM: 9,
  Genpact: 11,
  EY: 14,
  'JPMorgan Chase': 15,
  HSBC: 16,
  'DXC Technology': 17,
  'NTT DATA': 18,
  'UnitedHealth Group': 19,
  Citi: 20,
  Oracle: 21,
  'Bank of America': 25,
  Bosch: 26,
  'Standard Chartered': 27,
  Hexaware: 28,
  'Publicis Sapient': 32,
  'L&T Technology Services': 33,
  'Dell Technologies': 34,
  'Deutsche Bank': 35,
  'State Street': 36,
  Flipkart: 37,
  BNY: 39,
  Qualcomm: 42,
  Microsoft: 45,
  SAP: 46,
  GlobalLogic: 49,
  Ericsson: 50,
  Nokia: 51,
  Salesforce: 52,
  Intel: 53,
  Amdocs: 59,
  KPIT: 60,
  'Tata Elxsi': 63,
  Synechron: 61,
  'Morgan Stanley': 65,
  'Wells Fargo': 66,
  Barclays: 67,
  Google: 68,
  Cisco: 69,
  Siemens: 70,
  EPAM: 72,
  PwC: 73,
  Fujitsu: 75,
  Birlasoft: 76,
  'Société Générale': 77,
  'Goldman Sachs': 79,
  Zensar: 80,
  Walmart: 82,
  Adobe: 83,
  'Northern Trust': 84,
  'American Express': 85,
  Broadcom: 87,
  'Fidelity Investments': 93,
  PayPal: 95,
  Mastercard: 96,
  'Sopra Steria': 97,
  Synopsys: 99,
  Target: 100,
  Apple: 101,
  Meta: 102,
  ServiceNow: 103,
};

/** #558: the countries other than the US: each has its own ranked employers. */
export type RankedCountry = Exclude<LinkCountry, 'US'>;

/** #558, #559: each country's ranked employers, for the countries other than the US. */
export const RANKED_EMPLOYERS: Readonly<Record<RankedCountry, Readonly<Record<string, number>>>> = {
  GB: GB_EMPLOYERS,
  IN: IN_EMPLOYERS,
};

/** #558: an employer's own search for people in one country, opened there in a browser first. */
export type CountrySite = Pick<LinkedEmployer, 'url'> & Required<Pick<LinkedEmployer, 'search'>>;

/** #558: an employer's addresses for the countries other than the US. */
export type AbroadSites = Readonly<Partial<Record<RankedCountry, CountrySite>>>;

/**
 * An employer as the lists hold it: its US link (`url`, `search`), its size in the US (`weight`),
 * and, #558, its own address for another country, where it has one (`abroad`).
 */
export type ListedEmployer = LinkedEmployer & { weight: number; abroad?: AbroadSites };

/** #558: an employer linked only outside the US: no US address here. */
export interface AbroadEmployer {
  company: string;
  abroad: AbroadSites;
}

/**
 * The employers linked for people who search in `country`, the largest first: for the US, every
 * one in `employers`, by `weight` (its estimated IT petitions), at its US address; for GB and IN,
 * those `GB_EMPLOYERS` and `IN_EMPLOYERS` name, by their rank, each at its address for that country
 * (`abroad`, from `employers` or `abroadOnly`) or, failing one, at its Workday site, which filters
 * no country. An address that searches the United States is never given for another country.
 */
export function employersFor<T extends ListedEmployer>(country: 'US', employers: readonly T[]): T[];
export function employersFor(
  country: LinkCountry,
  employers: readonly ListedEmployer[],
  abroadOnly?: readonly AbroadEmployer[],
): LinkedEmployer[];
export function employersFor(
  country: LinkCountry,
  employers: readonly ListedEmployer[],
  abroadOnly: readonly AbroadEmployer[] = [],
): LinkedEmployer[] {
  if (country === 'US') return [...employers].sort((a, b) => b.weight - a.weight);
  const ranks = RANKED_EMPLOYERS[country];
  const all = [...employers, ...abroadOnly];
  // #559: an employer with an address of its own for the country is linked there only, never also
  // at its Workday site (Bank of America's `lateral-us` is for the US only).
  const ownSite = new Set(all.filter((e) => e.abroad?.[country]).map((e) => e.company));
  const linked = all.flatMap((e): LinkedEmployer[] => {
    if (!Object.hasOwn(ranks, e.company)) return [];
    const own = e.abroad?.[country];
    if (own) return [{ company: e.company, url: own.url, search: own.search }];
    if (ownSite.has(e.company)) return [];
    // A site of its own without this country's address: its link searches the United States.
    if (!('url' in e) || e.search) return [];
    return [{ company: e.company, url: e.url }];
  });
  const rank = (e: LinkedEmployer) => ranks[e.company] ?? Number.POSITIVE_INFINITY;
  return linked.sort((a, b) => rank(a) - rank(b));
}

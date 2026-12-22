import type { LinkedEmployer } from './bridges.js';

/**
 * #558, #559: the countries large employers' links are given for. A person who searches in one of them
 * is linked to that country's employers (`GET /me/employer-links?country=`, the MCP tool
 * `list_employer_links`); in no other country is any employer linked.
 */
export const LINK_COUNTRIES = ['US', 'GB', 'IN'] as const;
export type LinkCountry = (typeof LINK_COUNTRIES)[number];

/**
 * #558: the large employers also linked for people who search in Great Britain, by company (as
 * `WORKDAY_EMPLOYERS` and `EMPLOYER_SITES` name it), with each one's rank among the 100 largest UK
 * IT employers (1: the largest). Every one is a Workday career site whose address filters no
 * country: a Workday link takes only the keywords (`?q=`), so it searches the employer's jobs in
 * every country, the UK's too. `EMPLOYER_SITES`' links search the United States, so none of them
 * is here; a UK address is opened by a person in a browser before it is added, as for the US.
 *
 * The rank is from the UK coverage study of 2026-12-21 (#558): employers ordered by their UK
 * headcount band in the gender pay gap service's open data for 2024 and 2025 (UK government, Open
 * Government Licence v3.0), IT and telecom employers first within a band. Inside a band it is not
 * a size order. Lloyds, John Lewis, AVEVA, LSEG and Leidos UK are on Workday too, but their sites
 * are not confirmed: each is added once a person has opened it.
 */
export const GB_EMPLOYERS: Readonly<Record<string, number>> = {
  Barclays: 6,
  Accenture: 23,
  Citi: 33,
  Salesforce: 48,
  HP: 53,
  FIS: 74,
  'Morgan Stanley': 92,
  Mastercard: 96,
  Visa: 97,
  Expedia: 99,
};

/**
 * #559: the large employers also linked for people who search in India, by company, with each
 * one's rank among the 100 largest IT employers in India (1: the largest). As for GB, every one is
 * a Workday career site whose address filters no country, so its keyword search covers India's
 * jobs too; `EMPLOYER_SITES`' links search the United States or are not yet opened for India, so
 * none of them is here. Bank of America is on Workday too, but its site (`lateral-us`) is for the
 * US only: India's jobs are on its own site. LSEG's Workday site is not confirmed.
 *
 * The rank is from the India coverage study of 2026-12-21 (#559, `docs/studies/india-coverage.md`):
 * employers ordered by their India headcount from public sources (results, annual reports, company
 * pages, news), a judgment rather than a measurement. Whether Northern Trust's and PayPal's India
 * jobs are on the same Workday site is not confirmed.
 */
export const IN_EMPLOYERS: Readonly<Record<string, number>> = {
  Accenture: 2,
  Genpact: 11,
  'DXC Technology': 17,
  Citi: 20,
  'Deutsche Bank': 35,
  'State Street': 36,
  Qualcomm: 42,
  Salesforce: 52,
  Intel: 53,
  Synechron: 61,
  'Morgan Stanley': 65,
  'Wells Fargo': 66,
  Barclays: 67,
  Walmart: 82,
  Adobe: 83,
  'Northern Trust': 84,
  Broadcom: 87,
  'Fidelity Investments': 93,
  PayPal: 95,
  Mastercard: 96,
  Target: 100,
};

/** #558, #559: each country's ranked employers, for the countries other than the US. */
export const RANKED_EMPLOYERS: Readonly<
  Record<Exclude<LinkCountry, 'US'>, Readonly<Record<string, number>>>
> = { GB: GB_EMPLOYERS, IN: IN_EMPLOYERS };

/**
 * The employers linked for people who search in `country`, the largest first: for the US, every
 * one, by `weight` (its estimated IT petitions); for GB and IN, `GB_EMPLOYERS` and `IN_EMPLOYERS`,
 * by their rank.
 */
export function employersFor<T extends LinkedEmployer & { weight: number }>(
  country: LinkCountry,
  employers: readonly T[],
): T[] {
  if (country === 'US') return [...employers].sort((a, b) => b.weight - a.weight);
  const ranks = RANKED_EMPLOYERS[country];
  const rank = (e: T) => ranks[e.company] ?? Number.POSITIVE_INFINITY;
  return employers.filter((e) => Object.hasOwn(ranks, e.company)).sort((a, b) => rank(a) - rank(b));
}

import type { LinkedEmployer } from './bridges.js';

/**
 * #558: the countries large employers' links are given for. A person who searches in one of them
 * is linked to that country's employers (`GET /me/employer-links?country=`, the MCP tool
 * `list_employer_links`); in no other country is any employer linked.
 */
export const LINK_COUNTRIES = ['US', 'GB'] as const;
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
 * The employers linked for people who search in `country`, the largest first: for the US, every
 * one, by `weight` (its estimated IT petitions); for GB, `GB_EMPLOYERS`, by their rank.
 */
export function employersFor<T extends LinkedEmployer & { weight: number }>(
  country: LinkCountry,
  employers: readonly T[],
): T[] {
  if (country === 'US') return [...employers].sort((a, b) => b.weight - a.weight);
  const rank = (e: T) => GB_EMPLOYERS[e.company] ?? Number.POSITIVE_INFINITY;
  return employers
    .filter((e) => Object.hasOwn(GB_EMPLOYERS, e.company))
    .sort((a, b) => rank(a) - rank(b));
}

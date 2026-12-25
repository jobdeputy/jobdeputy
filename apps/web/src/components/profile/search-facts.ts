import { copy, fill, perPeriod } from '@/copy/index.ts';
import type { FactRow } from './group.tsx';

/**
 * The search settings in words, as the Profile page shows them (`SearchSection`), apart from its
 * forms: the in-app chat's cards say the same settings (#857).
 */

const text = copy.profilePage.search;

type Settings = Readonly<Record<string, unknown>>;
type Place = { city?: string; region?: string; country: string };
export type Pay = { amount: number; currency: string; period: 'year' | 'month' | 'hour' };

export const listOf = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : [];

const names = (values: readonly string[], of: Record<string, string>) =>
  values.map((value) => of[value] ?? value).join(', ') || undefined;

export function kindFacts(saved: Settings): [FactRow, FactRow, FactRow] {
  return [
    [text.kind.levels, names(listOf(saved.seniority), text.levelNames)],
    [text.kind.workplace, names(listOf(saved.workplace), text.workplaceNames)],
    [text.kind.types, names(listOf(saved.employmentTypes), text.typeNames)],
  ];
}

/** "120,000 USD a year". */
export const payWords = ({ amount, currency, period }: Pay): string =>
  fill(text.where.payValue, {
    amount: new Intl.NumberFormat(copy.locale).format(amount),
    currency,
    period: perPeriod(period),
  });

export function whereFacts(saved: Settings): [FactRow, FactRow] {
  const places = (Array.isArray(saved.locations) ? (saved.locations as Place[]) : []).map((p) =>
    [p.city, p.region, copy.profilePage.countries[p.country] ?? p.country]
      .filter(Boolean)
      .join(', '),
  );
  const pay = saved.minSalary as Pay | undefined;
  return [
    [text.where.places, places],
    [text.where.pay, pay ? payWords(pay) : undefined],
  ];
}

/** The words that rule a job out by its title. */
export const wordsFact = (saved: Settings): FactRow => [
  text.leaveOut.words,
  listOf(saved.excludeKeywords).join(', ') || undefined,
];

/**
 * #1036: the companies left out, how recently a job was posted, and only stated pay; one that is
 * off has no value.
 */
export function leaveOutFacts(saved: Settings): [FactRow, FactRow, FactRow] {
  const { leaveOut } = text;
  const within = typeof saved.postedWithin === 'string' ? saved.postedWithin : undefined;
  return [
    [leaveOut.companies, listOf(saved.excludeCompanies).join(', ') || undefined],
    [leaveOut.posted, within && (leaveOut.postedWithin[within] ?? within)],
    [leaveOut.pay, saved.payStatedOnly === true ? leaveOut.payStated : undefined],
  ];
}

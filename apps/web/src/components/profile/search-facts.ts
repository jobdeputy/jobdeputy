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

export function whereFacts(saved: Settings): [FactRow, FactRow, FactRow] {
  const places = (Array.isArray(saved.locations) ? (saved.locations as Place[]) : []).map((p) =>
    [p.city, p.region, copy.profilePage.countries[p.country] ?? p.country]
      .filter(Boolean)
      .join(', '),
  );
  const pay = saved.minSalary as Pay | undefined;
  return [
    [text.where.places, places],
    [
      text.where.pay,
      pay
        ? fill(text.where.payValue, {
            amount: new Intl.NumberFormat(copy.locale).format(pay.amount),
            currency: pay.currency,
            period: perPeriod(pay.period),
          })
        : undefined,
    ],
    [text.where.exclude, listOf(saved.excludeKeywords).join(', ') || undefined],
  ];
}

/**
 * #1036: the companies left out, how recently a job was posted, and only stated pay: the ones that
 * are on. No form here sets them yet, so one that is off has no row to fill in.
 */
export function leaveOutFacts(saved: Settings): FactRow[] {
  const { leaveOut } = text;
  const companies = listOf(saved.excludeCompanies).join(', ');
  const within = typeof saved.postedWithin === 'string' ? saved.postedWithin : undefined;
  return [
    ...(companies ? [[leaveOut.companies, companies] as const] : []),
    ...(within ? [[leaveOut.posted, leaveOut.postedWithin[within] ?? within] as const] : []),
    ...(saved.payStatedOnly === true ? [[leaveOut.pay, leaveOut.payStated] as const] : []),
  ];
}

import { copy, fill, perPeriod, plural } from '@/copy/index.ts';
import type { LeftOut, MinPay, SavedFilters, Understood } from '@/lib/api/open-jobs.ts';

const { filters: text, leftOut: left, moreRoles, sponsorNames } = copy.searchPage.role;
const names = copy.profilePage.search;

/** How many roles, places, or words left out, are named before the rest are only counted. */
const NAMED = 3;

/** The filters counted, in the order they are named. */
const LEFT_OUT = [
  'excludeCompanies',
  'excludeWords',
  'postedWithin',
  'payStatedOnly',
  'minPay',
] as const satisfies readonly (keyof LeftOut)[];

const lower = (word: string) => word.toLocaleLowerCase(copy.locale);

/** A country's name in the page's language; its code when that is no country's. */
function countryName(code: string): string {
  try {
    return new Intl.DisplayNames(copy.locale, { type: 'region' }).of(code) ?? code;
  } catch {
    return code;
  }
}

/** The first few, then "2 more places". */
function few(items: string[], more: { one: string; other: string }): string[] {
  const rest = items.length - NAMED;
  return rest > 0 ? [...items.slice(0, NAMED), plural(more, rest)] : items;
}

/** The lowest pay wanted: "pay from 120,000 USD a year". */
function payText({ amount, currency, period }: MinPay): string {
  return fill(text.pay, {
    amount: new Intl.NumberFormat(copy.locale).format(amount),
    currency,
    period: perPeriod(period),
  });
}

/**
 * The places as the API writes them ("Austin, TX, US", "US"), in words: "Austin (TX)", "United
 * States". A country is named only where the whole of it was searched: a place saved as just the
 * country, or a country searched with no place in it.
 */
function placeNames(places: readonly string[], countries: readonly string[]): string[] {
  const parts = places.map((place) => place.split(', '));
  const narrowed = new Set(parts.flatMap((part) => (part.length > 1 ? [part.at(-1)] : [])));
  const whole = [
    ...parts.flatMap((part) => (part.length === 1 ? part : [])),
    ...countries.filter((country) => !narrowed.has(country)),
  ];
  return [
    ...new Set([
      ...parts.flatMap((part) => {
        const [first, ...rest] = part.slice(0, -1);
        if (first === undefined) return [];
        return [rest.length > 0 ? `${first} (${rest.join(', ')})` : first];
      }),
      ...whole.map(countryName),
    ]),
  ];
}

/**
 * #919: the saved target roles a search was for, by title: the first three, and how many more
 * ("Nurse, Midwife, Carer and 2 more"); undefined when it was for none.
 */
export function savedRolesText(saved: SavedFilters | undefined): string | undefined {
  const titles = [...new Set((saved?.roles ?? []).map((role) => role.title).filter(Boolean))];
  if (titles.length === 0) return undefined;
  const list = titles.slice(0, NAMED).join(', ');
  const rest = titles.length - NAMED;
  return rest > 0 ? fill(moreRoles, { list, count: String(rest) }) : list;
}

/**
 * #875: the saved filters a search by typed words used, in one line's words ("Remote, United
 * States, senior"), without the target roles (`savedRolesText`); undefined when it used none.
 */
export function savedFiltersText(saved: SavedFilters | undefined): string | undefined {
  if (!saved) return undefined;
  const { minPay, postedWithin, excludeCompanies = [] } = saved;
  const parts = [
    ...(saved.workplace ?? []).map((each) => names.workplaceNames[each] ?? each),
    ...few(placeNames(saved.places ?? [], saved.countries ?? []), text.morePlaces),
    ...(saved.employmentTypes ?? []).map((each) => lower(names.typeNames[each] ?? each)),
    ...(saved.levels ?? []).map((each) => lower(names.levelNames[each] ?? each)),
    ...(minPay ? [payText(minPay)] : []),
    ...(saved.payStatedOnly ? [text.payStated] : []),
    ...(postedWithin ? [text.postedWithin[postedWithin] ?? postedWithin] : []),
    ...(saved.sponsorsOnly ? [lower(sponsorNames.sponsors ?? '')] : []),
    ...few(
      (saved.excludeWords ?? []).map((word) => fill(text.without, { word })),
      text.moreWords,
    ),
    ...(excludeCompanies.length > 0 ? [plural(text.companies, excludeCompanies.length)] : []),
  ];
  return parts.length > 0 ? parts.join(', ') : undefined;
}

/**
 * #1036: how many jobs each filter alone left out, in words ("4 from companies you leave out, 12
 * with no stated pay"); undefined when none left out any. `line` is the sentence around them: Find
 * jobs' own, or Jobs for you's.
 */
export function leftOutText(
  leftOut: LeftOut | undefined,
  line: string = left.line,
): string | undefined {
  const parts = LEFT_OUT.flatMap((filter) => {
    const count = leftOut?.[filter] ?? 0;
    return count > 0 ? [plural(left[filter], count)] : [];
  });
  return parts.length > 0 ? fill(line, { list: parts.join(', ') }) : undefined;
}

/**
 * #890: what was read out of the words typed ("Hybrid", "Mid-level", "Contract", "Seattle"), in the
 * same words as the saved filters; empty when nothing was. What this page has no words for is not
 * named, rather than shown as a code.
 */
export function understoodParts(read: Understood | undefined): string[] {
  const workplace = read?.remote ? 'remote' : read?.workplace;
  return [
    workplace && names.workplaceNames[workplace],
    ...[read?.level ?? []].flat().map((level) => names.levelNames[level]),
    read?.employmentType && names.typeNames[read.employmentType],
    read?.minPay && payText(read.minPay),
    read?.place,
    read?.sponsor && sponsorNames[read.sponsor],
  ].flatMap((part) => part || []);
}

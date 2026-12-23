import { copy, fill, plural } from '@/copy/index.ts';
import type { MinPay, SavedFilters, Understood } from '@/lib/api/open-jobs.ts';

const { filters: text, sponsorNames } = copy.searchPage.role;
const names = copy.profilePage.search;

/** How many roles, places, or words left out, are named before the rest are only counted. */
const NAMED = 3;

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
    period: names.periods[period] ?? period,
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
 * #875: the saved filters a search by typed words used, in one line's words ("Remote, United
 * States, senior"), the saved target roles first (#919); undefined when it used none.
 */
export function savedFiltersText(saved: SavedFilters | undefined): string | undefined {
  if (!saved) return undefined;
  const { minPay } = saved;
  const titles = (saved.roles ?? []).map((role) => role.title).filter(Boolean);
  const parts = [
    ...few([...new Set(titles)], text.moreRoles),
    ...(saved.workplace ?? []).map((each) => names.workplaceNames[each] ?? each),
    ...few(placeNames(saved.places ?? [], saved.countries ?? []), text.morePlaces),
    ...(saved.employmentTypes ?? []).map((each) => lower(names.typeNames[each] ?? each)),
    ...(saved.levels ?? []).map((each) => lower(names.levelNames[each] ?? each)),
    ...(minPay ? [payText(minPay)] : []),
    ...(saved.sponsorsOnly ? [lower(sponsorNames.sponsors ?? '')] : []),
    ...few(
      (saved.excludeWords ?? []).map((word) => fill(text.without, { word })),
      text.moreWords,
    ),
  ];
  return parts.length > 0 ? parts.join(', ') : undefined;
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
    read?.level && names.levelNames[read.level],
    read?.employmentType && names.typeNames[read.employmentType],
    read?.minPay && payText(read.minPay),
    read?.place,
    read?.sponsor && sponsorNames[read.sponsor],
  ].flatMap((part) => part || []);
}

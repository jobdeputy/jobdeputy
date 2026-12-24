import { SENIORITY } from '@jobdeputy/shared/profile';
import { copy, fill } from '@/copy/index.ts';

/** What is saved that the summary says; anything may be missing. */
export interface Known {
  headline?: string | undefined;
  years?: number | undefined;
  city?: string | undefined;
  /** "Not looking right now", chosen on this page. */
  notLooking?: boolean | undefined;
  levels?: readonly string[] | undefined;
  titles?: readonly string[] | undefined;
  places?: readonly Place[] | undefined;
}
export interface Place {
  city?: string | undefined;
  region?: string | undefined;
  country?: string | undefined;
}

const text = copy.profilePage.summary;

/** More than this many titles or places are counted, not named. */
const NAMED = 3;

/**
 * #856: the person in a sentence or two, from what is saved, by fixed patterns (no AI call):
 * "Senior software engineer, 9 years, Seattle. Looking for senior and lead roles in the US."
 * Every part may be missing and the sentences still read; nothing is guessed. '' when nothing it
 * would say is saved.
 */
export function summaryOf(known: Known): string {
  return [whoOf(known), lookingOf(known)].filter(Boolean).join(' ');
}

function whoOf({ headline, years, city }: Known): string {
  const title = titleOf(headline);
  const place = city?.trim();
  // Under a year is left out: "0 years" says less than nothing.
  const time = !years ? '' : years === 1 ? text.year : fill(text.years, { years: String(years) });
  if (title) return sentence([title, time, place].filter(Boolean).join(', '));
  if (time) return sentence([fill(text.experience, { time }), place].filter(Boolean).join(', '));
  return place ? sentence(fill(text.basedIn, { place })) : '';
}

function lookingOf({ notLooking, levels = [], titles = [], places = [] }: Known): string {
  if (notLooking) return sentence(text.notLooking);
  const level = listed(
    SENIORITY.filter((each) => levels.includes(each)).map((each) => text.levels[each] ?? each),
    'conjunction',
  );
  const title = listed(named(titles.map((each) => each.trim()).filter(Boolean)), 'disjunction');
  const where = listed(named(places.map(placeOf).filter(Boolean)), 'conjunction');
  if (!level && !title && !where) return '';
  const at = where ? fill(text.inPlaces, { places: where }) : '';
  if (level && title) return sentence(fill(text.levelsAndTitles, { level, title, at }));
  if (level || title) return sentence(fill(text.roles, { roles: level || title, at }));
  return sentence(fill(text.anyRoles, { at }));
}

/** The title in a headline: "Staff engineer | AWS, Go" is a Staff engineer. */
function titleOf(headline = ''): string {
  return (headline.split(/\s*[|·•]\s*|\s+[–—-]\s+/).find((part) => part.trim()) ?? '').trim();
}

/** The city, else the region, else the country as a sentence names it ("the US"). */
export function placeOf({ city, region, country }: Place): string {
  if (city || region) return (city || region) as string;
  if (!country) return '';
  return text.countries[country] ?? countryName(country);
}

function countryName(code: string): string {
  try {
    return new Intl.DisplayNames(copy.locale, { type: 'region' }).of(code) ?? code;
  } catch {
    return code;
  }
}

/** The first few, and how many more there are. */
function named(all: readonly string[]): string[] {
  const each = [...new Set(all)];
  // One more than fit is named too: "1 more" is no shorter.
  if (each.length <= NAMED + 1) return each;
  return [...each.slice(0, NAMED), fill(text.more, { count: String(each.length - NAMED) })];
}

/** Several as a sentence names them ("the US and the UK"). */
export function listed(all: readonly string[], type: 'conjunction' | 'disjunction'): string {
  return new Intl.ListFormat(copy.locale, { type }).format(all);
}

/** Its first letter a capital, one full stop at its end, no gap where a part was missing. */
function sentence(words: string): string {
  const said = words.replace(/\s+/g, ' ').replaceAll(' ,', ',').trim();
  return `${said.charAt(0).toUpperCase()}${said.slice(1)}${/[.!?]$/.test(said) ? '' : '.'}`;
}

import type { copy } from '@/copy/index.ts';
import { useApplicant, useSearchPreferences } from '@/lib/api/answers.ts';
import { type Profile, useProfile } from '@/lib/api/profile.ts';
import { useRoles } from '@/lib/api/roles.ts';
import { workAnswered, workCountriesOf } from './work-countries.ts';

/**
 * The details the profile overview counts (the round 7 prototype's profile card): required ones,
 * which application forms or the search need, and optional ones that help. Each says which section
 * of the page holds it (`/profile#<section>` opens it there). Worked out from what is saved, with
 * no guessing: a detail is missing until it is saved.
 */
export type DetailKey = keyof typeof copy.profilePage.overview.details;
export type SectionId = 'looking' | 'about' | 'answers';

export interface Detail {
  key: DetailKey;
  required: boolean;
  /** #1241: the page's section that holds it. */
  section: SectionId;
  /** The group whose form fills it in (`/profile#<target>` opens that form). */
  target: string;
  done: boolean;
}

type Saved = Record<string, unknown> | undefined;

const has = (value: unknown): boolean =>
  Array.isArray(value)
    ? value.length > 0
    : typeof value === 'string'
      ? value.trim() !== ''
      : value !== undefined && value !== null;

function field(object: Saved, key: string): unknown {
  return object?.[key];
}

/** A country's work group on the page (`answers-work`, `answers-work-gb`, `answers-work-in`). */
export const workGroupOf = (country: string) =>
  country === 'US' ? 'answers-work' : `answers-work-${country.toLowerCase()}`;

/** Every detail, required first, from the saved profile, roles, answers and search settings. */
export function detailsOf({
  profile,
  roles,
  applicant,
  search,
}: {
  profile: Profile;
  roles: readonly unknown[] | undefined;
  applicant: Saved;
  search: Saved;
}): Detail[] {
  const location = profile.location as Saved;
  const phone = profile.phone as Saved;
  const links = profile.links as Saved;
  const countries = workCountriesOf(profile, search);
  const unanswered = countries.find((code) => !workAnswered(applicant, [code])) ?? 'US';
  const list: [DetailKey, boolean, SectionId, string, boolean][] = [
    ['roles', true, 'looking', 'preferences-roles', has(roles)],
    ['name', true, 'about', 'profile-name', has(profile.firstName) && has(profile.lastName)],
    ['phone', true, 'about', 'about-contact', has(field(phone, 'number'))],
    ['city', true, 'about', 'about-contact', has(field(location, 'city'))],
    // #1241: answered for every country searched in (the US, the UK, India).
    [
      'workAuthorization',
      true,
      'answers',
      workGroupOf(unanswered),
      workAnswered(applicant, countries),
    ],
    ['expectedPay', true, 'looking', 'answers-pay', has(field(applicant, 'expectedSalary'))],
    ['levels', false, 'looking', 'search-kind', has(field(search, 'seniority'))],
    ['workplace', false, 'looking', 'search-kind', has(field(search, 'workplace'))],
    ['minPay', false, 'looking', 'search-where', has(field(search, 'minSalary'))],
    ['headline', false, 'about', 'profile-name', has(profile.headline)],
    ['preferredName', false, 'about', 'profile-name', has(profile.preferredName)],
    ['years', false, 'about', 'resume-years', has(profile.yearsExperience)],
    ['linkedin', false, 'about', 'about-links', has(field(links, 'linkedin'))],
    ['skills', false, 'about', 'skills', has(profile.skills)],
    [
      'start',
      false,
      'answers',
      'answers-availability',
      has(field(applicant, 'noticePeriodDays')) || has(field(applicant, 'earliestStartDate')),
    ],
  ];
  return list.map(([key, required, section, target, done]) => ({
    key,
    required,
    section,
    target,
    done,
  }));
}

/** How many are filled in, of the required and of the optional. */
export function countsOf(details: readonly Detail[]) {
  const of = (required: boolean) => {
    const these = details.filter((each) => each.required === required);
    return { filled: these.filter((each) => each.done).length, total: these.length };
  };
  return { required: of(true), optional: of(false) };
}

/** The details, read from the person's saved data (undefined until it is all read). */
export function useDetails(): Detail[] | undefined {
  const profile = useProfile().data;
  const roles = useRoles().data;
  const applicant = useApplicant().data as Saved;
  const search = useSearchPreferences().data as Saved;
  if (!profile || !roles || !applicant || !search) return undefined;
  return detailsOf({ profile, roles, applicant, search });
}

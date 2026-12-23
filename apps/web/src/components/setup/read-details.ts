import type { ProfileInput } from '@jobdeputy/shared/profile';
import type { Profile } from '@/lib/api/profile.ts';
import type { ResumeSuggestions } from '@/lib/api/resume-suggestions.ts';
import { type Country, phoneCountry } from '@/lib/home-country.ts';
import { putResumeContact, putResumeWork } from '@/lib/resume-contact.ts';
import type { SetUpAnswers } from './answers.ts';

/** The set-up's answers as they are saved: the country is always one. */
export type Given = SetUpAnswers & { country: Country };

/**
 * #852: the person's details, put into the profile's save: the name, the country, and what the
 * résumé says where the profile has nothing. The one place that decides it, so what the second
 * screen shows (`readDetails`) is what is saved.
 */
export function putDetails(
  body: Record<string, unknown>,
  given: Given,
  found: ResumeSuggestions | undefined,
): void {
  body.firstName = given.firstName;
  body.lastName = given.lastName;
  const place = { ...((body.location ?? {}) as Record<string, unknown>) };
  // A new country: the city saved for the old one no longer applies.
  if (place.country !== given.country) delete place.city;
  body.location = { ...place, country: given.country };
  // What the person typed before (the old set-up's review) goes ahead of what the résumé says.
  putResumeContact(body, given);
  putResumeWork(body, given);
  // The résumé's city only for the country it is in: never "Seattle, United Kingdom".
  const read = found?.status === 'ready' ? (found.profile ?? {}) : {};
  const { city, ...contact } = read;
  const at = read.country ?? phoneCountry(read.phone);
  const there = at === undefined || at === given.country;
  putResumeContact(body, { ...contact, ...(there ? { city } : {}) });
  putResumeWork(body, read);
}

type Details = Partial<
  Pick<ProfileInput, 'headline' | 'yearsExperience' | 'phone' | 'links' | 'skills'>
> & {
  city?: string | undefined;
};

/** What Show me jobs will add to the profile from the résumé, to be seen before it is saved. */
export function readDetails(profile: Profile, given: Given, found: ResumeSuggestions): Details {
  const body: Record<string, unknown> = structuredClone(profile);
  putDetails(body, given, found);
  const after = body as unknown as ProfileInput;
  return {
    headline: after.headline,
    yearsExperience: after.yearsExperience,
    phone: after.phone,
    city: after.location?.city,
    links: after.links,
    skills: after.skills,
  };
}

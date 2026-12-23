import { MAX_SKILLS, profileInput } from '@jobdeputy/shared/profile';
import { normUrl } from '@/components/profile/fields.ts';

/** What the résumé's reading gave for contacting the person. */
export interface ResumeContact {
  phone?: string | undefined;
  city?: string | undefined;
  links?: { linkedin?: string; github?: string; portfolio?: string } | undefined;
}

const phoneSchema = profileInput.shape.phone;
const linksSchema = profileInput.shape.links;
const locationSchema = profileInput.shape.location;
const skillSchema = profileInput.shape.skills;

/**
 * #674: puts the résumé's phone, city and links into the profile's save body, each only where the
 * profile has none yet (what the person typed is never replaced), and only when it is valid as the
 * API checks it (a phone without its country code, or a link that isn't a web address, is left out
 * rather than failing the whole save).
 */
export function putResumeContact(body: Record<string, unknown>, from: ResumeContact): void {
  if (from.city?.trim()) {
    const place = { ...((body.location ?? {}) as Record<string, unknown>) };
    const location = { ...place, city: from.city.trim() };
    if (!place.city && locationSchema.safeParse(location).success) body.location = location;
  }
  if (from.phone && !body.phone) {
    const match = /^\s*(\+[1-9]\d{0,3})[\s.-]*(.+?)\s*$/.exec(from.phone.replace(/^00/, '+'));
    const phone = match ? { countryCode: match[1], number: match[2]?.replace(/\./g, ' ') } : null;
    if (phone && phoneSchema.safeParse(phone).success) body.phone = phone;
  }
  const saved = { ...((body.links ?? { other: [] }) as Record<string, unknown>) };
  let added = false;
  for (const key of ['linkedin', 'github', 'portfolio'] as const) {
    const typed = from.links?.[key];
    if (!typed || saved[key]) continue;
    const url = normUrl(typed);
    if (linksSchema.safeParse({ [key]: url, other: [] }).success) {
      saved[key] = url;
      added = true;
    }
  }
  if (added) body.links = { other: [], ...saved };
}

/** What the résumé's reading gave about the person's work. */
export interface ResumeWork {
  headline?: string | undefined;
  yearsExperience?: number | undefined;
  skills?: string[] | undefined;
}

/**
 * #852: the same for the headline, the years of experience and the skills, which the set-up no
 * longer shows before it saves them: only where the profile has none, and only what the API takes.
 * One bad value must not fail a save the person can't see the reason for. They are under You.
 */
export function putResumeWork(body: Record<string, unknown>, from: ResumeWork): void {
  const headline = from.headline?.trim();
  if (headline && !body.headline && profileInput.shape.headline.safeParse(headline).success) {
    body.headline = headline;
  }
  const years = from.yearsExperience;
  if (
    years !== undefined &&
    body.yearsExperience === undefined &&
    profileInput.shape.yearsExperience.safeParse(years).success
  ) {
    body.yearsExperience = years;
  }
  const saved = body.skills;
  if (from.skills && !(Array.isArray(saved) && saved.length > 0)) {
    const skills = [...new Set(from.skills.map((skill) => skill.trim()))]
      .filter((skill) => skillSchema.safeParse([skill]).success)
      .slice(0, MAX_SKILLS);
    if (skills.length > 0) body.skills = skills;
  }
}

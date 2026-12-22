import { profileInput } from '@jobdeputy/shared/profile';
import { normUrl } from '@/components/profile/fields.ts';

/** What the résumé's reading gave for contacting the person, as the set-up's review shows it. */
export interface ResumeContact {
  phone?: string | undefined;
  city?: string | undefined;
  links?: { linkedin?: string; github?: string; portfolio?: string } | undefined;
}

const phoneSchema = profileInput.shape.phone;
const linksSchema = profileInput.shape.links;

/**
 * #674: the review screen shows the résumé's phone, city and links, and says they can be changed
 * later in the Profile; they were never saved, so the Profile said "Not added". Puts each into
 * the profile's save body, only where the profile has none yet (what the person typed is never
 * replaced), and only when it is valid as the API checks it (a phone without its country code,
 * or a link that isn't a web address, is left out rather than failing the whole save).
 */
export function putResumeContact(body: Record<string, unknown>, from: ResumeContact): void {
  if (from.city?.trim()) {
    const place = { ...((body.location ?? {}) as Record<string, unknown>) };
    if (!place.city) body.location = { ...place, city: from.city.trim() };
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

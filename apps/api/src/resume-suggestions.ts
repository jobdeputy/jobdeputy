import { MAX_SKILLS, SKILL_MAX, type StructuredResume } from '@jobdeputy/shared';

/**
 * #479: what a résumé's structured copy gives the set-up's last screen ("Review your profile"),
 * in the profile's own terms. Nothing here is saved: the person checks it, and the set-up saves
 * what they confirm through the usual profile save.
 */
export interface ProfileSuggestions {
  status: 'ready';
  profile: {
    firstName?: string;
    lastName?: string;
    email?: string;
    phone?: string;
    city?: string;
    country?: 'US' | 'GB' | 'IN';
    headline?: string;
    yearsExperience?: number;
    skills: string[];
    links: { linkedin?: string; github?: string; portfolio?: string };
  };
  experience: {
    company: string;
    title: string;
    start?: string;
    end?: string;
    description?: string;
  }[];
  education: { school: string; degree?: string; end?: string }[];
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const NOW = /\b(present|current|now|today|ongoing)\b/i;

/**
 * A résumé date as yyyy-mm (the month field's value): "Mar 2021", "03/2021", "2021-03", or a
 * year alone (January). Undefined when it can't be read, or for "Present".
 */
export function monthOf(text: string | undefined): string | undefined {
  if (!text || NOW.test(text)) return undefined;
  const iso = /\b((?:19|20)\d{2})-(\d{1,2})\b/.exec(text);
  if (iso) return `${iso[1]}-${(iso[2] as string).padStart(2, '0')}`;
  const slash = /\b(\d{1,2})\/((?:19|20)\d{2})\b/.exec(text);
  if (slash) return `${slash[2]}-${(slash[1] as string).padStart(2, '0')}`;
  const year = /\b((?:19|20)\d{2})\b/.exec(text)?.[1];
  if (!year) return undefined;
  const named = MONTHS.findIndex((month) => text.toLowerCase().includes(month));
  return `${year}-${String(named < 0 ? 1 : named + 1).padStart(2, '0')}`;
}

/** Whole years since the earliest start, 0–70; undefined with no start to count from. */
export function yearsSince(starts: (string | undefined)[], now: Date): number | undefined {
  const years = starts
    .map((start) => monthOf(start))
    .filter((month): month is string => month !== undefined)
    .map((month) => Number(month.slice(0, 4)) + (Number(month.slice(5, 7)) - 1) / 12);
  if (years.length === 0) return undefined;
  const span = now.getUTCFullYear() + now.getUTCMonth() / 12 - Math.min(...years);
  return Math.max(0, Math.min(70, Math.floor(span)));
}

const COUNTRIES: [RegExp, 'US' | 'GB' | 'IN'][] = [
  [/\b(usa|u\.s\.a?\.?|united states|america)\b/i, 'US'],
  [/\b(uk|u\.k\.|united kingdom|england|scotland|wales|britain)\b/i, 'GB'],
  [/\bindia\b/i, 'IN'],
];

/** "Seattle, WA, USA" → the city and, when named, one of the countries the app serves. */
export function placeOf(location: string | undefined): {
  city?: string;
  country?: 'US' | 'GB' | 'IN';
} {
  if (!location) return {};
  const city = location.split(/[,|·]/)[0]?.trim();
  const country = COUNTRIES.find(([pattern]) => pattern.test(location))?.[1];
  return {
    ...(city && !/remote/i.test(city) ? { city: city.slice(0, 100) } : {}),
    ...(country ? { country } : {}),
  };
}

/** The links a profile keeps, by where they point. */
function linksOf(links: string[]): ProfileSuggestions['profile']['links'] {
  const out: ProfileSuggestions['profile']['links'] = {};
  for (const link of links) {
    if (/linkedin\.com/i.test(link)) out.linkedin ??= link;
    else if (/github\.com/i.test(link)) out.github ??= link;
    else out.portfolio ??= link;
  }
  return out;
}

export function suggestionsFrom(resume: StructuredResume, now: Date): ProfileSuggestions {
  const { contact } = resume;
  const [first, ...rest] = contact.name.trim().split(/\s+/);
  const seen = new Set<string>();
  const skills: string[] = [];
  for (const skill of resume.skills.flatMap((group) => group.items)) {
    const tidy = skill.trim().slice(0, SKILL_MAX);
    if (tidy && !seen.has(tidy.toLowerCase()) && skills.length < MAX_SKILLS) {
      seen.add(tidy.toLowerCase());
      skills.push(tidy);
    }
  }
  const years = yearsSince(
    resume.experience.map((job) => job.start),
    now,
  );
  return {
    status: 'ready',
    profile: {
      ...(first ? { firstName: first.slice(0, 100) } : {}),
      ...(rest.length > 0 ? { lastName: rest.join(' ').slice(0, 100) } : {}),
      ...(contact.email ? { email: contact.email } : {}),
      ...(contact.phone ? { phone: contact.phone } : {}),
      ...placeOf(contact.location),
      ...(contact.headline ? { headline: contact.headline.slice(0, 200) } : {}),
      ...(years !== undefined ? { yearsExperience: years } : {}),
      skills,
      links: linksOf(contact.links),
    },
    experience: resume.experience.map((job) => {
      const start = monthOf(job.start);
      const end = monthOf(job.end);
      return {
        company: job.employer,
        title: job.title,
        ...(start ? { start } : {}),
        ...(end ? { end } : {}),
        ...(job.bullets.length > 0 ? { description: job.bullets.join('\n') } : {}),
      };
    }),
    education: resume.education.map((school) => {
      const degree = [school.degree, school.field].filter(Boolean).join(', ');
      const end = monthOf(school.end)?.slice(0, 4);
      return {
        school: school.school,
        ...(degree ? { degree } : {}),
        ...(end ? { end } : {}),
      };
    }),
  };
}

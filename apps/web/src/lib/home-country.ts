import { COUNTRY } from '@/components/profile/profile-form.tsx';
import type { Profile } from '@/lib/api/profile.ts';

/** The countries JobDeputy serves; an account is in one of them. */
export const COUNTRIES = ['US', 'GB', 'IN'] as const;
export type Country = (typeof COUNTRIES)[number];

/** A country the set-up knows, or undefined. */
function knownCountry(value: unknown): Country | undefined {
  return COUNTRIES.find((country) => country === value);
}

/** #417: a phone number's country code: +1 the US, +44 the UK, +91 India (00 for +). */
export function phoneCountry(phone: string | undefined): Country | undefined {
  const digits = phone?.replace(/[\s().-]/g, '').replace(/^00/, '+');
  if (digits?.startsWith('+1')) return 'US';
  if (digits?.startsWith('+44')) return 'GB';
  if (digits?.startsWith('+91')) return 'IN';
  return undefined;
}

/**
 * #417: the country the set-up starts from (#852: shown, to confirm or change): their saved
 * location first, then the résumé's location, then its phone number's country code, then the
 * browser (its language's region, then its time zone), else the US.
 */
export function homeCountry(
  profile: Profile,
  resume?: { country?: string; phone?: string },
): Country {
  const saved = knownCountry((profile.location as { country?: unknown } | undefined)?.country);
  return saved ?? knownCountry(resume?.country) ?? phoneCountry(resume?.phone) ?? browserCountry();
}

function browserCountry(): Country {
  try {
    const region = new Intl.Locale(navigator.language).maximize().region;
    const byLanguage = knownCountry(region === 'UK' ? 'GB' : region);
    if (byLanguage && byLanguage !== 'US') return byLanguage;
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (zone === 'Europe/London') return 'GB';
    if (zone === 'Asia/Kolkata' || zone === 'Asia/Calcutta') return 'IN';
    return byLanguage ?? (COUNTRY as Country);
  } catch {
    return COUNTRY as Country;
  }
}

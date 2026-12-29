/**
 * #1241: the countries whose work questions the profile asks. JobDeputy serves the US, the UK and
 * India (0017), so only those: the countries searched in (Your search's places), then where the
 * person lives (their profile, read from the résumé). With neither, the US.
 */
export const WORK_COUNTRIES = ['US', 'GB', 'IN'] as const;
export type WorkCountry = (typeof WORK_COUNTRIES)[number];

/** A search's main country's currency, for expected pay before one is saved. */
export const CURRENCY_OF: Record<WorkCountry, string> = { US: 'USD', GB: 'GBP', IN: 'INR' };

const isWorkCountry = (code: unknown): code is WorkCountry =>
  typeof code === 'string' && (WORK_COUNTRIES as readonly string[]).includes(code);

export function workCountriesOf(
  profile: Record<string, unknown> | undefined,
  search: Record<string, unknown> | undefined,
): WorkCountry[] {
  const places = Array.isArray(search?.locations)
    ? (search.locations as { country?: unknown }[])
    : [];
  const home = (profile?.location as { country?: unknown } | undefined)?.country;
  const found = [...places.map((each) => each?.country), home].filter(isWorkCountry);
  const unique = [...new Set(found)];
  return unique.length > 0 ? unique : ['US'];
}

type Entry = { country?: unknown; authorized?: unknown; needsSponsorship?: unknown };

/** Whether both work questions are answered for every country asked about. */
export function workAnswered(
  applicant: Record<string, unknown> | undefined,
  countries: readonly string[],
) {
  const list = Array.isArray(applicant?.workAuthorization)
    ? (applicant.workAuthorization as Entry[])
    : [];
  return countries.every((code) => {
    const entry = list.find((each) => each.country === code);
    return typeof entry?.authorized === 'boolean' && typeof entry?.needsSponsorship === 'boolean';
  });
}

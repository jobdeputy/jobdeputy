import { z } from 'zod';
import { applicantInput, voluntaryAnswers } from './applicant.js';
import { profileInput } from './profile.js';

// The very rules the Profile page's own saves check (so a filled-in value always saves again).
const links = profileInput.shape.links.unwrap().shape;
const applicant = applicantInput.shape;

/**
 * #118: `POST /me/profile/fill-ins`, details the person typed on an application form that their
 * profile has none of yet ("Save N new answers"). Add-only: each is saved only while its field is
 * empty (read again at save time), never over a value already there; the rest come back `kept`.
 * Only fields a form maps exactly to a profile field: free text is never parsed into one (0019).
 */
export const fillInsInput = z
  .strictObject({
    preferredName: profileInput.shape.preferredName,
    links: z
      .strictObject({
        linkedin: links.linkedin,
        github: links.github,
        portfolio: links.portfolio,
        website: links.website,
      })
      .optional(),
    pronouns: applicant.pronouns,
    willingToRelocate: applicant.willingToRelocate,
    over18: applicant.over18,
    /** Self-ID (0019): only while the person never saved theirs; encrypted as ever. */
    voluntary: voluntaryAnswers.partial().optional(),
  })
  .refine((input) => FILL_IN_FIELDS.some((field) => valueAt(input, field) !== undefined), {
    message: 'Send at least one detail',
  });
export type FillIns = z.infer<typeof fillInsInput>;

/** Every detail a fill-in can carry, by its path. */
export const FILL_IN_FIELDS = [
  'preferredName',
  'links.linkedin',
  'links.github',
  'links.portfolio',
  'links.website',
  'pronouns',
  'willingToRelocate',
  'over18',
  'voluntary.gender',
  'voluntary.hispanicLatino',
  'voluntary.race',
  'voluntary.veteran',
  'voluntary.disability',
] as const;
export type FillInField = (typeof FILL_IN_FIELDS)[number];

/** A detail's value in a fill-in (or in anything shaped like one), by its path. */
export function valueAt(source: unknown, field: string): unknown {
  return field
    .split('.')
    .reduce<unknown>(
      (at, key) =>
        at && typeof at === 'object' ? (at as Record<string, unknown>)[key] : undefined,
      source,
    );
}

/**
 * What a fill-in did, by detail: saved; kept as the profile has it (or self-ID saved before, or
 * a "decline", never saved as an answer); not saved because no profile is saved yet; or not
 * saved because that part failed just now (trying again is safe: what was saved is then kept).
 */
export interface FillInsResult {
  saved: FillInField[];
  kept: FillInField[];
  needsProfile: FillInField[];
  failed: FillInField[];
}

/** #118: details (each a field and its value) as `POST /me/profile/fill-ins` takes them. */
export function fillInsBody(
  details: readonly { field: FillInField; value: string | boolean }[],
): Record<string, unknown> {
  const body: Record<string, unknown> = {};
  for (const { field, value } of details) {
    if (!(FILL_IN_FIELDS as readonly string[]).includes(field)) continue;
    const [head, tail] = field.split('.') as [string, string | undefined];
    if (tail)
      body[head] = {
        ...((body[head] as Record<string, unknown> | undefined) ?? {}),
        [tail]: value,
      };
    else body[head] = value;
  }
  return body;
}

/** #118: whether the API would take this one detail as it is (checked by its own rules). */
export function fillInFits(detail: { field: FillInField; value: string | boolean }): boolean {
  return fillInsInput.safeParse(fillInsBody([detail])).success;
}

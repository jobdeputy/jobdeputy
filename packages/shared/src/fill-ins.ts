import { z } from 'zod';
import { voluntaryAnswers } from './applicant.js';
import { httpsUrl, text } from './profile.js';

/**
 * #118: `POST /me/profile/fill-ins`, details the person typed on an application form that their
 * profile has none of yet ("Save N new answers"). Add-only: each is saved only while its field is
 * empty (read again at save time), never over a value already there; the rest come back `kept`.
 * Only fields a form maps exactly to a profile field: free text is never parsed into one (0019).
 */
export const fillInsInput = z
  .strictObject({
    preferredName: text(100).optional(),
    links: z
      .strictObject({
        linkedin: httpsUrl.optional(),
        github: httpsUrl.optional(),
        portfolio: httpsUrl.optional(),
        website: httpsUrl.optional(),
      })
      .optional(),
    pronouns: z.string().trim().min(1).max(40).optional(),
    willingToRelocate: z.boolean().optional(),
    over18: z.boolean().optional(),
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

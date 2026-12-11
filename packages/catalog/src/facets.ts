import type { CatalogJob } from '@jobdeputy/shared';
import { readItFacts } from './classify/packs/it-facts.js';

/**
 * #381 (0034, "Facts of one field"; docs/flows/catalog.md, "Descriptions"): the facts a field
 * pack reads from a job's description, written to the job's `facets`. Word lists only: no AI
 * and no network, a few milliseconds a job.
 *
 * IT, the one field at launch, reads what its pack's `readItFacts` (#377) finds: `skills` (in
 * the pack's order, so the same text always gives the same facts), and `sponsorship` and
 * `clearances` when the text states them. Imported from its own file, not the classifier's
 * entry, so the visit does not load the title table. A field with no facts yet gives none; a
 * later field adds its own entry here (for healthcare: licence and shift), with no schema
 * change.
 */

/** At most this many skills are kept: a text naming more is a list of everything. */
export const MAX_FACET_SKILLS = 40;

/** The facts each field reads. */
const FIELD_FACTS: Readonly<Record<string, (text: string) => Record<string, unknown> | undefined>> =
  {
    it: (text) => {
      const { skills, ...rest } = readItFacts(text);
      const facts = {
        ...(skills.length > 0 ? { skills: skills.slice(0, MAX_FACET_SKILLS) } : {}),
        ...rest,
      };
      return Object.keys(facts).length > 0 ? facts : undefined;
    },
  };

/** Whether a field reads facts from a description at all. */
export function hasFacets(field: string): boolean {
  return Object.hasOwn(FIELD_FACTS, field);
}

/**
 * A job whose field changed (#380): its facts are of the field it had, so it keeps none, and one
 * whose text was fetched, now in a field that reads facts, wants its text again for them.
 */
export function afterFieldChange(
  stored: Pick<CatalogJob, 'field' | 'detail' | 'facets'>,
  field: string,
): { dropFacets: boolean; detail?: CatalogJob['detail'] } {
  if (stored.field === field) return { dropFacets: false };
  return {
    dropFacets: true,
    ...(stored.detail.state === 'fetched' && hasFacets(field)
      ? { detail: { state: 'wanted' as const } }
      : {}),
  };
}

/** The field's facts from a job's (scrubbed, plain) description; `undefined` when there are none. */
export function readFacets(field: string, text: string): Record<string, unknown> | undefined {
  return Object.hasOwn(FIELD_FACTS, field) ? FIELD_FACTS[field]?.(text) : undefined;
}

import type { JobLevel } from '@jobdeputy/shared';

/** Work that is a level itself: a "tech lead" and an "engineering manager" are asked for by name. */
const LEVEL_OF_WORK: readonly (readonly [RegExp, readonly JobLevel[]])[] = [
  [/\bintern(?:ship)?s?\b/i, ['intern']],
  [/\b(?:managers?|directors?|head|vp|chief)\b/i, ['manager', 'director', 'executive']],
  [/\b(?:lead|staff|principal)\b/i, ['lead', 'principal']],
];
const LEAD = /\b(?:lead|staff)\b/i;

/**
 * #1045: the levels ruled out, but those the work itself is: "tech lead not senior". What was named
 * (`named`) stays ruled out: "no managers". But "lead" and "staff" are one level to the catalog, so
 * "tech lead not staff" can't leave it out.
 */
export function withoutLevelsOf(
  levels: readonly JobLevel[],
  named: readonly JobLevel[],
  work: string,
): JobLevel[] {
  const own = LEVEL_OF_WORK.flatMap(([word, its]) => (word.test(work) ? its : []));
  return levels.filter(
    (level) =>
      !own.includes(level) || (named.includes(level) && !(level === 'lead' && LEAD.test(work))),
  );
}

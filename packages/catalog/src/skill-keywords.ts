import {
  cachedKeywords,
  groundKeywords,
  type JobKeyword,
  type KeywordSource,
  MIN_WORD_LIST_SKILLS,
} from '@jobdeputy/shared/match-score';
import { readItFacts } from './classify/packs/it-facts.js';

/**
 * #611 (decision 0015, amended 2026-12-20): a job's keywords for an assistant's draft when no AI
 * run has read its description: the skills the catalog's IT word list finds in it (`readItFacts`),
 * in code, with no model call. AI keywords always win, and these are never written to the job's
 * `keywords` cache (that field means "the current prompt read this description").
 */

export { MIN_WORD_LIST_SKILLS };

/**
 * The description's skills from the IT word list, as hard skills, however few.
 *
 * `required` is false for each: the list cannot tell a must-have from a nice-to-have, and false
 * does not claim one. The score is unchanged by it (every keyword here weighs the same, so the
 * share matched is the same either way). Each is kept only when the score code finds the same
 * name in the description (`groundKeywords`), so the résumé is matched as the job was read: a
 * description that writes only "ASP.NET" gives no ".NET".
 */
function listedKeywords(description: string): JobKeyword[] {
  const skills = readItFacts(description).skills;
  const { kept } = groundKeywords(
    skills.map((term): JobKeyword => ({ term, kind: 'hard_skill', required: false })),
    description,
  );
  return kept;
}

/** #1023: the names of the skills a description names, as a skills score would read them. */
export function wordListSkills(description: string): string[] {
  return listedKeywords(description).map((k) => k.term);
}

/** The description's skills to score against, or none under `MIN_WORD_LIST_SKILLS`. */
export function wordListKeywords(description: string): JobKeyword[] | undefined {
  const kept = listedKeywords(description);
  return kept.length >= MIN_WORD_LIST_SKILLS ? kept : undefined;
}

/** A job's keywords and where they came from. */
export interface SourcedKeywords {
  terms: JobKeyword[];
  source: KeywordSource;
}

/**
 * The keywords an assistant's draft is given and checked and scored against: the job's current
 * AI keywords (`cachedKeywords`), else the word list's on its description, else none.
 */
export function draftKeywords(job: {
  description?: string;
  descriptionHash?: string;
  keywords?: { descriptionHash: string; promptVersion: string; terms: JobKeyword[] };
}): SourcedKeywords | undefined {
  const ai = cachedKeywords(job);
  if (ai) return { terms: ai, source: 'ai' };
  const listed = job.description ? wordListKeywords(job.description) : undefined;
  return listed ? { terms: listed, source: 'word_list' } : undefined;
}

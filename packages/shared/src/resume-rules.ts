/**
 * The word lists and limits a résumé is checked with, in one place: the public checker reads a
 * file's text with them (`apps/web/src/lib/ats-check.ts`, `ats-view.ts`, #561), and
 * `resume-findings.ts` a résumé's structured copy (#1022). A change here changes both.
 */

/** Phrases that say nothing a reader can check, lower case. */
export const CLICHES: readonly string[] = [
  'team player',
  'hard-working',
  'hardworking',
  'detail-oriented',
  'go-getter',
  'self-starter',
  'think outside the box',
  'results-driven',
  'synergy',
  'responsible for',
];

/** "I", "me", "my": a résumé is about one person, so the words only take up room. English only. */
export const FIRST_PERSON = /\b(I|me|my|myself)\b/;

/** A bullet of more words than this is a paragraph: a reader skims past it. */
export const LONG_BULLET_WORDS = 35;

/** A whole résumé's words: under `min` says too little, over `max` runs past two pages or so. */
export const RESUME_WORDS = { min: 250, max: 1200 } as const;

export const YEAR = /\b(19|20)\d{2}\b/;
/** Dates an ATS may misread: '19, 01/19, 2019/20. */
export const ODD_DATE = /(['’]\d{2}\b)|(\b\d{1,2}\/\d{2}\b(?!\/))|(\b(19|20)\d{2}\/\d{2}\b)/;

/** How many words a text has, as the checks count them. */
export const wordCount = (text: string): number => text.split(/\s+/).filter(Boolean).length;

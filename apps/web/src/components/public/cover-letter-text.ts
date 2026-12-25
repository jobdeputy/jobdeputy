import { LETTER_WORDS } from '@jobdeputy/shared/letter-checks';
import { copy, fill } from '@/copy/index.ts';
import { withTemplates } from '@/lib/template-words.ts';

/** The cover letter page's words, what they say of the templates taken from the templates. */
export const coverLetterCopy = withTemplates(copy.coverLetterPage);

/** The length the check looks for, for its slots `{min}` and `{max}`. */
export const LENGTH_SLOTS = { min: String(LETTER_WORDS.min), max: String(LETTER_WORDS.max) };

/** The page's questions (#943), as shown and as its structured data. */
export const COVER_LETTER_FAQ = coverLetterCopy.faq.map(
  ([question, answer]) => [question, fill(answer, LENGTH_SLOTS)] as const,
);

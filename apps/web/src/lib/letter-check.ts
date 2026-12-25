import {
  companyNames,
  LETTER_WORDS,
  namesPhrase,
  spelledNumbers,
} from '@jobdeputy/shared/letter-checks';
import { TermIndex } from '@jobdeputy/shared/match-score';
import { numbersIn } from '@jobdeputy/shared/resume-checks';
import { wordCount, YEAR } from '@jobdeputy/shared/resume-rules';
import { gapsIn, type Tone, withoutGaps } from './cover-letter-draft.ts';

/**
 * #943: the check beside the free cover letter (agreed on #773). Plain code in the browser, no AI
 * and no request. It is advice: it says what is there and what isn't, suggests only a skill the
 * résumé shows, and asks for a number only if the person has a real one.
 */

export interface LetterCheckInput {
  /** The body as it stands, without the greeting and the sign-off. */
  text: string;
  tone: Tone;
  company: string;
  role: string;
  /** The company as the post's text was read, before the person changed it. */
  readCompany: string | null;
  /** The skills the post asks for, required first. */
  skills: readonly string[];
  /** Those the résumé shows. */
  shown: readonly string[];
  /** Blanks outside the body (the name, when the résumé gave none). */
  otherBlanks?: number;
}

export type NamesIssue = 'company' | 'role' | 'both' | 'oldCompany';

export type LetterFinding =
  | { id: 'length'; state: 'ok' | 'short' | 'long'; words: number }
  | {
      id: 'skills';
      state: 'ok' | 'few';
      named: string[];
      /** The post's others that the résumé shows, else (with none) its others. */
      others: string[];
      othersShown: boolean;
      asked: number;
    }
  | { id: 'names'; state: 'ok' | NamesIssue }
  | { id: 'number'; state: 'ok' | 'none' }
  | { id: 'blanks'; state: 'ok' | 'left'; count: number };

/** Skills named in a letter that are enough, when the post asks for that many. */
export const SKILLS_ENOUGH = 2;

const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** A year on its own, not an amount ("$2000"). */
const BARE_YEAR = new RegExp(`(?<![$£€₹])${YEAR.source}`, 'g');

/**
 * Whether the letter gives a number of the person's own: not a year, and not one inside a name
 * (the company, the role, a skill with its version, such as "Python 3").
 */
function hasNumber(text: string, names: readonly string[]): boolean {
  const own = names
    .filter(Boolean)
    .reduce(
      (left, name) =>
        left.replace(
          new RegExp(
            `(?<![\\p{L}\\p{N}])${escaped(name)}(?![\\p{L}\\p{N}])(?:\\s\\d{1,2}(?:\\.\\d+)*(?![\\p{L}\\p{N}%,]))?`,
            'giu',
          ),
          ' ',
        ),
      text,
    );
  return numbersIn(spelledNumbers(own.replace(BARE_YEAR, ' '))).size > 0;
}

function namesState(text: string, input: LetterCheckInput): 'ok' | NamesIssue | null {
  const company = input.company.trim();
  const role = input.role.trim();
  const says = (name: string) => companyNames(name).some((form) => namesPhrase(text, form));
  const noCompany = company !== '' && !says(company);
  const noRole =
    role !== '' &&
    !namesPhrase(text, role) &&
    !new TermIndex(text).matches({ term: role, kind: 'title', required: true });
  if (noCompany && noRole) return 'both';
  if (noCompany) return 'company';
  if (noRole) return 'role';
  const old = input.readCompany;
  if (old && company && !namesPhrase(company, old) && namesPhrase(text, old)) return 'oldCompany';
  // An empty box: its blank is counted under the blanks, or the person wrote the name themselves.
  return company && role ? 'ok' : null;
}

/** What the check says of the letter, in the order shown. A row with nothing to say is left out. */
export function letterFindings(input: LetterCheckInput): LetterFinding[] {
  // A blank isn't written yet: its words prove nothing and don't count.
  const text = withoutGaps(input.text);
  const words = wordCount(text);
  const index = new TermIndex(text);
  const named = input.skills.filter((skill) => index.has(skill));
  const left = input.skills.filter((skill) => !named.includes(skill));
  const leftShown = left.filter((skill) => input.shown.includes(skill));
  const names = namesState(text, input);
  const blanks = gapsIn([input.text]).length + (input.otherBlanks ?? 0);
  // The Short tone is for a form's limit or an email: short is what was asked for.
  const short = words < (input.tone === 'short' ? 1 : LETTER_WORDS.min);
  return [
    { id: 'length', state: short ? 'short' : words > LETTER_WORDS.max ? 'long' : 'ok', words },
    ...(input.skills.length > 0
      ? [
          {
            id: 'skills' as const,
            state:
              named.length < Math.min(SKILLS_ENOUGH, input.skills.length)
                ? ('few' as const)
                : ('ok' as const),
            named,
            others: leftShown.length > 0 ? leftShown : left,
            othersShown: leftShown.length > 0,
            asked: input.skills.length,
          },
        ]
      : []),
    ...(names ? [{ id: 'names' as const, state: names }] : []),
    {
      id: 'number',
      state: hasNumber(text, [input.company, input.role, ...input.skills]) ? 'ok' : 'none',
    },
    { id: 'blanks', state: blanks > 0 ? 'left' : 'ok', count: blanks },
  ];
}

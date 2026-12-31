import {
  PRACTICE_ANSWER_MAX_CHARS,
  PRACTICE_KINDS,
  PRACTICE_LISTS,
  PRACTICE_PARTS,
  PRACTICE_QUESTIONS,
  type PracticeList,
  type PracticePart,
  type PracticeQuestion,
} from '@jobdeputy/shared/practice';
import { practiceKey } from '../chat/kept.ts';

/**
 * #1213 (0038): a practice as the page shows it. Only this tab has it, in `sessionStorage` under
 * the person's ID (chat/kept.ts forgets it at sign-out), so a look at another page, such as the
 * key's to add credit, loses nothing. One at a time: starting another takes its place.
 */
export interface PracticeAnswer {
  /** Null: skipped. */
  text: string | null;
  feedback: Partial<Record<PracticePart, string>>;
  /** The feedback is not whole; so it is too while it is still arriving. */
  notice?: 'partial' | 'cut_short';
}

export interface Practice {
  jobId: string;
  questions: PracticeQuestion[];
  /** One for each question gone past, and for the one shown once it has feedback. */
  answers: PracticeAnswer[];
  /** The question shown. */
  at: number;
  /** What is in its box. */
  draft: string;
  /** Its box is open again, over the feedback it has. */
  changing: boolean;
  /** At the summary. */
  ended: boolean;
  points: Record<PracticeList, string[]>;
}

export const newPractice = (jobId: string, questions: PracticeQuestion[]): Practice => ({
  jobId,
  questions,
  answers: [],
  at: 0,
  draft: '',
  changing: false,
  ended: false,
  points: { well: [], work: [] },
});

type Unknown<T> = Partial<Record<keyof T, unknown>> | null;
const isText = (value: unknown): value is string => typeof value === 'string';
const listOf = (value: unknown, max: number): value is unknown[] =>
  Array.isArray(value) && value.length <= max;

function isQuestion(value: unknown): boolean {
  const each = value as Unknown<PracticeQuestion>;
  return isText(each?.question) && PRACTICE_KINDS.some((kind) => kind === each.kind);
}

function isAnswer(value: unknown): boolean {
  const each = value as Unknown<PracticeAnswer>;
  const feedback = each?.feedback as Unknown<PracticeAnswer['feedback']>;
  return (
    (each?.text === null || isText(each?.text)) &&
    typeof feedback === 'object' &&
    feedback !== null &&
    PRACTICE_PARTS.every((part) => feedback[part] === undefined || isText(feedback[part])) &&
    [undefined, 'partial', 'cut_short'].some((notice) => notice === each?.notice)
  );
}

/** What was kept, as it was saved: an older release may have kept another shape. */
function isPractice(value: unknown): value is Practice {
  const kept = value as Unknown<Practice>;
  if (!kept || typeof kept !== 'object') return false;
  const { questions, answers, at, draft } = kept;
  const points = kept.points as Unknown<Practice['points']>;
  return (
    isText(kept.jobId) &&
    listOf(questions, PRACTICE_QUESTIONS) &&
    questions.every(isQuestion) &&
    Number.isInteger(at) &&
    questions[at as number] !== undefined &&
    listOf(answers, (at as number) + 1) &&
    answers.every(isAnswer) &&
    isText(draft) &&
    draft.length <= PRACTICE_ANSWER_MAX_CHARS &&
    typeof kept.changing === 'boolean' &&
    typeof kept.ended === 'boolean' &&
    PRACTICE_LISTS.every((list) => {
      const found = points?.[list];
      return Array.isArray(found) && found.every(isText);
    })
  );
}

/** The practice this tab holds for the person; null when there is none that reads. */
export function loadPractice(userId: string): Practice | null {
  try {
    const found: unknown = JSON.parse(sessionStorage.getItem(practiceKey(userId)) ?? 'null');
    return isPractice(found) ? found : null;
  } catch {
    return null;
  }
}

export function savePractice(userId: string, practice: Practice | null): void {
  try {
    if (practice) sessionStorage.setItem(practiceKey(userId), JSON.stringify(practice));
    else sessionStorage.removeItem(practiceKey(userId));
  } catch {
    // Storage full or blocked: the practice goes on, and a reload forgets it.
  }
}

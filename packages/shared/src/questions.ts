import { z } from 'zod';
import { expectedVersion } from './profile.js';

/**
 * #119: the person's own answers to questions application forms ask beyond the profile
 * (`users` → `QUESTIONS`), reused when a form asks the same question again. Saved only once
 * answered, with the answer; editable and deletable on the Profile page. The extension may only
 * add (`POST /me/questions/answers`), never change or delete one.
 */
export const MAX_QUESTIONS = 200;
/** Characters (UTF-16 code units), each field. */
export const QUESTION_MAX = 300;
export const ANSWER_MAX = 1000;
/**
 * The saved entries' text, in UTF-8 bytes (DynamoDB's measure, not characters: Devanagari or CJK
 * is 3 bytes a character), at most: well inside the 400 KB item with the keys and IDs.
 */
export const QUESTIONS_MAX_BYTES = 300_000;

const utf8 = new TextEncoder();
/** An entry's size as stored, near enough (its text and its fixed fields). */
export function entryBytes(entry: { question: string; answer: string }): number {
  return utf8.encode(entry.question).length + utf8.encode(entry.answer).length + 80;
}

/** Words that change how a question is asked, not what it asks. */
const FILLER = new Set(['a', 'an', 'the', 'please', 'kindly', 'your', 'you', 'any']);

/**
 * Marks a form puts on a question, only when set apart as marks: bracketed ("(optional)",
 * "[Required]"), before a colon at the start ("Optional:"), or after a dash or colon at the end
 * ("- optional"). Inside a question they're words of it ("Is travel required?").
 */
const MARKS = [
  /[([{]\s*(?:optional|required)\s*[)\]}]/gi,
  /^\s*(?:optional|required)\s*:/i,
  /\s[-–—]\s*(?:optional|required)\s*[.?!]?\s*$/i,
  /\*/g,
];

/** The question without a form's marks (compatibility forms first: fullwidth reads as ASCII). */
function unmarkedOf(question: string): string {
  return MARKS.reduce((text, mark) => text.replace(mark, ' '), question.normalize('NFKC'));
}

/** The question as it is saved and shown: without a form's marks, spaces tidied. */
export function cleanQuestion(question: string): string {
  return unmarkedOf(question).replace(/\s+/g, ' ').trim();
}

/**
 * The key two questions match on: case, Latin accents, punctuation, an "optional" or "required"
 * mark set apart as one, and a few filler words ignored (no model call, aligned 2026-11-28). Other
 * scripts' marks are kept: in Devanagari they are vowel signs, part of the word. Empty when
 * nothing is left to match on.
 */
export function questionKey(question: string): string {
  const words = unmarkedOf(question)
    .normalize('NFKD')
    // Accents on Latin letters only (Vietnamese tones fold too, as French accents do): elsewhere
    // (Cyrillic й, Greek tonos, Devanagari vowel signs) a mark is part of the word.
    .replace(/([A-Za-z])[\u0300-\u036f]+/g, '$1')
    .normalize('NFC')
    .toLowerCase()
    // Symbols that say what is asked stay (C++, C#, $ or £); other punctuation goes.
    .replace(/[^\p{L}\p{M}\p{N}\p{Sc}+#]+/gu, ' ')
    .split(' ')
    .filter(Boolean);
  return words.filter((word) => !FILLER.has(word)).join(' ');
}

const questionText = z
  .string()
  .trim()
  .min(1)
  .max(QUESTION_MAX)
  .refine((q) => questionKey(q) !== '', { message: 'Ask something' });
const answerText = z.string().trim().min(1).max(ANSWER_MAX);

/** An entry as saved and read. */
export interface SavedQuestion {
  id: string;
  question: string;
  answer: string;
  /** ISO time it was last saved. */
  savedAt: string;
}

/** `PUT /me/questions` (the web app): every entry as it is now, at the version read. */
export const questionsInput = z.strictObject({
  version: expectedVersion,
  entries: z
    .array(
      z.strictObject({
        /** An entry kept (its ID as read); none for one added here. */
        id: z
          .string()
          .regex(/^[0-9A-HJKMNP-TV-Z]{26}$/)
          .optional(),
        question: questionText,
        answer: answerText,
      }),
    )
    .max(MAX_QUESTIONS)
    .refine((list) => new Set(list.map((e) => questionKey(e.question))).size === list.length, {
      message: 'Each question at most once',
    })
    .refine(
      (list) =>
        new Set(list.flatMap((e) => (e.id ? [e.id] : []))).size === list.filter((e) => e.id).length,
      {
        message: 'Each entry at most once',
      },
    ),
});
export type QuestionsInput = z.infer<typeof questionsInput>;

/** One question and its answer as a save keeps them (each one checked on its own). */
export const questionAnswer = z.strictObject({ question: questionText, answer: answerText });

/**
 * `POST /me/questions/answers` (the extension's "Save N new answers"): only new questions are
 * added. Each one is checked on its own (`questionAnswer`), so one too long never loses the rest;
 * the request itself is only bounded.
 */
export const newAnswersInput = z.strictObject({
  answers: z
    .array(
      z.strictObject({
        question: z.string().max(QUESTION_MAX * 4),
        answer: z.string().max(ANSWER_MAX * 4),
      }),
    )
    .min(1)
    .max(50),
});
export type NewAnswersInput = z.infer<typeof newAnswersInput>;

/** What a save of new answers did, by question as sent. */
export interface NewAnswersResult {
  version: number;
  entries: SavedQuestion[];
  /** Asked already (another answer kept, never overwritten here). */
  skipped: string[];
  /** Past `MAX_QUESTIONS` or `QUESTIONS_MAX_BYTES`: not saved. */
  full: string[];
  /** Not one a save keeps (too long, or nothing to match on): not saved. */
  invalid: string[];
}

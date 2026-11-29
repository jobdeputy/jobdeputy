import { questionKey } from '@jobdeputy/shared/questions';
import type { Api } from './api.ts';
import type { Posting } from './fill/posting.ts';
import type { NewAnswer } from './greenhouse/new-answers.ts';

/** `chrome.storage.session` (gone when the browser closes), or a fake in tests. */
export interface PendingStore {
  get(key: string): Promise<unknown>;
  /** Every key kept (to drop the ones past their time). */
  keys(): Promise<string[]>;
  set(key: string, value: unknown): Promise<void>;
  remove(key: string): Promise<void>;
}

/** What the confirmation page offers to save: the new ones, none, or why it can't say. */
export type NewAnswersState =
  | { state: 'ready'; answers: NewAnswer[] }
  | { state: 'none' }
  | { state: 'signed-out' | 'offline' | 'failed' };

/** How a save went: how many were saved; none fit (`full`); kept no longer; or why it didn't. */
export type SaveAnswersResult =
  /** `left`: how many couldn't be (the profile full, or one too long). */
  | { state: 'saved'; saved: number; left?: number }
  | { state: 'full' }
  | { state: 'expired' }
  /** The API kept none of them as they are (trying again can't change that). */
  | { state: 'rejected' }
  | { state: 'signed-out' | 'offline' | 'failed' };

/** A form's answers wait this long for its confirmation page (a slow submit, a second try). */
export const PENDING_MS = 30 * 60_000;

const keyOf = (posting: Posting) => `newAnswers:${posting.companyKey}/${posting.postingId}`;

/**
 * #119 (aligned: ask once per form): the questions a person answered themselves, kept from the
 * form's submit (by the posting, in session storage: never on disk) for its confirmation page,
 * which asks "Save N new answers to your profile?". Only what the form gave is ever saved: the
 * page's choice names which, never their text.
 */
export function createNewAnswers(deps: { store: PendingStore; api: Api; now: () => number }) {
  async function pending(posting: Posting): Promise<NewAnswer[]> {
    const kept = (await deps.store.get(keyOf(posting)).catch(() => undefined)) as
      | { at?: unknown; answers?: unknown }
      | undefined;
    if (typeof kept?.at !== 'number' || !Array.isArray(kept.answers)) return [];
    if (deps.now() - kept.at > PENDING_MS) return [];
    return kept.answers as NewAnswer[];
  }

  return {
    /** The form was submitted: these wait for its confirmation (none: nothing waits). */
    async keep(posting: Posting, answers: NewAnswer[]): Promise<boolean> {
      // Ones past their time go first (never asked again, and session storage is small).
      const keys = await deps.store.keys().catch(() => [] as string[]);
      for (const key of keys) {
        if (!key.startsWith('newAnswers:') || key === keyOf(posting)) continue;
        const kept = (await deps.store.get(key).catch(() => undefined)) as
          | { at?: unknown }
          | undefined;
        if (typeof kept?.at !== 'number' || deps.now() - kept.at > PENDING_MS) {
          await deps.store.remove(key).catch(() => undefined);
        }
      }
      // Ones the deputy filled from the person's saved answers aren't theirs to keep here: only
      // what isn't saved yet waits (what is, read now; if that can't be read, the confirmation
      // page's read leaves them out).
      const saved = await deps.api.get<unknown>('/me/questions').catch(() => null);
      const entries = saved?.ok ? (saved.body as { entries?: unknown } | null)?.entries : null;
      if (Array.isArray(entries)) {
        const known = new Set(
          entries.flatMap((entry) => {
            const question = (entry as { question?: unknown } | null)?.question;
            return typeof question === 'string' ? [questionKey(question)] : [];
          }),
        );
        answers = answers.filter((answer) => !known.has(questionKey(answer.question)));
      }
      try {
        if (answers.length === 0) await deps.store.remove(keyOf(posting));
        else await deps.store.set(keyOf(posting), { at: deps.now(), answers });
        return true;
      } catch {
        return false;
      }
    },

    /** "Don't save": nothing waits for this posting any more. */
    async forget(posting: Posting): Promise<null> {
      await deps.store.remove(keyOf(posting)).catch(() => undefined);
      return null;
    },

    /** On the confirmation page: those not saved yet (by `questionKey`, against what is now). */
    async read(posting: Posting): Promise<NewAnswersState> {
      const waiting = await pending(posting);
      if (waiting.length === 0) return { state: 'none' };
      const saved = await deps.api.get<unknown>('/me/questions');
      if (!saved.ok)
        return {
          state:
            saved.reason === 'signed-out'
              ? 'signed-out'
              : saved.reason === 'offline'
                ? 'offline'
                : 'failed',
        };
      const entries = (saved.body as { entries?: unknown } | null)?.entries;
      if (!Array.isArray(entries)) return { state: 'failed' };
      const known = new Set(
        entries.flatMap((entry) => {
          const question = (entry as { question?: unknown } | null)?.question;
          return typeof question === 'string' ? [questionKey(question)] : [];
        }),
      );
      const fresh = waiting.filter((answer) => !known.has(questionKey(answer.question)));
      return fresh.length === 0 ? { state: 'none' } : { state: 'ready', answers: fresh };
    },

    /** Saves the ones chosen (by question), each as the form gave it; then nothing waits. */
    async save(posting: Posting, questions: string[]): Promise<SaveAnswersResult> {
      const chosen = new Set(questions.map(questionKey));
      const answers = (await pending(posting)).filter((answer) =>
        chosen.has(questionKey(answer.question)),
      );
      // Kept no longer (30 minutes, or saved from another tab): trying again can't help.
      if (answers.length === 0) return { state: 'expired' };
      const res = await deps.api.answer('/me/questions/answers', { answers }, 'POST');
      if (!res.ok)
        return {
          state:
            res.reason === 'signed-out'
              ? 'signed-out'
              : res.reason === 'offline'
                ? 'offline'
                : 'failed',
        };
      const { status, body } = res.body;
      if (status !== 200) return { state: 'failed' };
      const result = body as { skipped?: unknown[]; full?: unknown[]; invalid?: unknown[] } | null;
      const skipped = result?.skipped?.length ?? 0;
      const full = result?.full?.length ?? 0;
      const invalid = result?.invalid?.length ?? 0;
      await deps.store.remove(keyOf(posting)).catch(() => undefined);
      const saved = answers.length - skipped - full - invalid;
      if (saved === 0 && full > 0) return { state: 'full' };
      if (saved === 0 && invalid > 0) return { state: 'rejected' };
      const left = full + invalid;
      return left > 0 ? { state: 'saved', saved, left } : { state: 'saved', saved };
    },
  };
}

export type NewAnswers = ReturnType<typeof createNewAnswers>;

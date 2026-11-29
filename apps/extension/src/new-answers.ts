import { type FillInField, fillInsBody, valueAt } from '@jobdeputy/shared/fill-ins';
import { questionKey } from '@jobdeputy/shared/questions';
import type { Api } from './api.ts';
import type { Posting } from './fill/posting.ts';
import type { NewAnswer, NewDetail } from './greenhouse/new-answers.ts';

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
  /** `unchecked`: profile details that couldn't be checked now (they wait; Try again reads). */
  | { state: 'ready'; answers: NewAnswer[]; details: NewDetail[]; unchecked?: true }
  | { state: 'none' }
  | { state: 'signed-out' | 'offline' | 'failed' };

/** How a save went: how many were saved; none fit (`full`); kept no longer; or why it didn't. */
export type SaveAnswersResult =
  /** `left`: how many couldn't be (the profile full, or one too long). */
  | { state: 'saved'; saved: number; left?: number }
  | { state: 'full' }
  | { state: 'expired' }
  /** Some saved; the rest failed just now and wait again, for Try again. */
  | { state: 'partial'; saved: number; waiting: number; left?: number }
  /** The API kept none of them as they are (trying again can't change that). */
  | { state: 'rejected' }
  | { state: 'signed-out' | 'offline' | 'failed' };

/** A form's answers wait this long for its confirmation page (a slow submit, a second try). */
export const PENDING_MS = 30 * 60_000;

/** Why a call didn't answer, as the panel says it. */
const why = (reason: string) =>
  reason === 'signed-out' ? 'signed-out' : reason === 'offline' ? 'offline' : 'failed';

const keyOf = (posting: Posting) => `newAnswers:${posting.companyKey}/${posting.postingId}`;

/**
 * #119 (aligned: ask once per form): the questions a person answered themselves, kept from the
 * form's submit (by the posting, in session storage: never on disk) for its confirmation page,
 * which asks "Save N new answers to your profile?". Only what the form gave is ever saved: the
 * page's choice names which, never their text.
 */
export function createNewAnswers(deps: { store: PendingStore; api: Api; now: () => number }) {
  async function pending(
    posting: Posting,
  ): Promise<{ answers: NewAnswer[]; details: NewDetail[] }> {
    const kept = (await deps.store.get(keyOf(posting)).catch(() => undefined)) as
      | { at?: unknown; answers?: unknown; details?: unknown }
      | undefined;
    const none = { answers: [], details: [] };
    if (typeof kept?.at !== 'number' || !Array.isArray(kept.answers)) return none;
    if (deps.now() - kept.at > PENDING_MS) return none;
    return {
      answers: kept.answers as NewAnswer[],
      details: Array.isArray(kept.details) ? (kept.details as NewDetail[]) : [],
    };
  }

  /**
   * #118: the details the profile has none of now (each part read; one that can't be read offers
   * nothing). Profile details only once a profile is saved; self-ID while unsaved or `decline`.
   */
  async function missing(
    details: NewDetail[],
  ): Promise<{ offered: NewDetail[]; failure?: 'signed-out' | 'offline' | 'failed' }> {
    if (details.length === 0) return { offered: [] };
    const part = (detail: NewDetail) =>
      detail.field.startsWith('voluntary.')
        ? '/me/voluntary'
        : detail.field === 'preferredName' || detail.field.startsWith('links.')
          ? '/me/profile'
          : '/me/applicant';
    const paths = [...new Set(details.map(part))];
    const read = new Map<string, unknown>();
    let failure: 'signed-out' | 'offline' | 'failed' | undefined;
    await Promise.all(
      paths.map(async (path) => {
        const res = await deps.api.get<unknown>(path).catch(() => null);
        if (res?.ok) read.set(path, res.body);
        else failure = res ? why(res.reason) : 'failed';
      }),
    );
    const offered = details.filter((detail) => {
      const path = part(detail);
      if (!read.has(path)) return false;
      const saved = read.get(path) as {
        version?: unknown;
        links?: Record<string, unknown>;
        unreadable?: unknown[];
        fromForm?: unknown;
      } | null;
      const key = detail.field.replace(/^voluntary\./, '');
      const now = valueAt(saved, key);
      if (path === '/me/voluntary') {
        // Never saved, or made from forms only and still `decline` (never one the person
        // declined on the Profile page, nor one that can't be read back).
        if (saved?.version === 0) return true;
        if (
          saved?.fromForm !== true ||
          (Array.isArray(saved.unreadable) && saved.unreadable.length > 0)
        )
          return false;
        return now === 'decline';
      }
      if (path === '/me/profile') {
        if (!(typeof saved?.version === 'number' && saved.version > 0)) return false;
        // A link the profile has under another name (the filler fills Portfolio with the
        // website): never offered as a new one.
        if (
          detail.field.startsWith('links.') &&
          Object.values(saved.links ?? {})
            .flat()
            .includes(detail.value)
        ) {
          return false;
        }
      }
      return now === undefined || now === '';
    });
    return { offered, ...(failure ? { failure } : {}) };
  }

  return {
    /** The form was submitted: these wait for its confirmation (none: nothing waits). */
    async keep(
      posting: Posting,
      answers: NewAnswer[],
      details: NewDetail[] = [],
    ): Promise<boolean> {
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
        if (answers.length === 0 && details.length === 0) await deps.store.remove(keyOf(posting));
        else await deps.store.set(keyOf(posting), { at: deps.now(), answers, details });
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
      const { answers: waiting, details } = await pending(posting);
      if (waiting.length === 0 && details.length === 0) return { state: 'none' };
      const { offered, failure } = await missing(details);
      // Some details couldn't be checked: they wait past a save of the rest (`unchecked`).
      if (failure && offered.length < details.length) {
        const kept = (await deps.store.get(keyOf(posting)).catch(() => undefined)) as
          | Record<string, unknown>
          | undefined;
        if (kept)
          await deps.store.set(keyOf(posting), { ...kept, unchecked: true }).catch(() => undefined);
      }
      if (waiting.length === 0) {
        if (offered.length > 0) return { state: 'ready', answers: [], details: offered };
        // Nothing could be read: said (signed out, offline), never quietly nothing.
        return failure ? { state: failure } : { state: 'none' };
      }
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
      if (fresh.length + offered.length === 0)
        return failure ? { state: failure } : { state: 'none' };
      return {
        state: 'ready',
        answers: fresh,
        details: offered,
        ...(failure && offered.length < details.length ? { unchecked: true as const } : {}),
      };
    },

    /**
     * Saves the ones chosen (questions by question, details by field), each as the form gave
     * it; then nothing waits. Questions and details are two writes: each says how it went.
     */
    async save(
      posting: Posting,
      questions: string[],
      fields: FillInField[] = [],
    ): Promise<SaveAnswersResult> {
      const chosen = new Set(questions.map(questionKey));
      const waiting = await pending(posting);
      const answers = waiting.answers.filter((answer) => chosen.has(questionKey(answer.question)));
      const kept = (await deps.store.get(keyOf(posting)).catch(() => undefined)) as
        | { unchecked?: unknown }
        | undefined;
      // Details that couldn't be checked (and so weren't offered) still wait after this save.
      const unchecked =
        kept?.unchecked === true
          ? waiting.details.filter((detail) => !fields.includes(detail.field))
          : [];
      const details = waiting.details.filter((detail) => fields.includes(detail.field));
      // Kept no longer (30 minutes, or saved from another tab): trying again can't help.
      if (answers.length + details.length === 0) return { state: 'expired' };
      let saved = 0;
      let full = 0;
      /** Not saved for a reason trying again can't change (profile full, refused as they are). */
      let refused = 0;
      /** Details a part failed to save just now: they wait again, for Try again. */
      let retry: NewDetail[] = [];
      let detailsReason: 'signed-out' | 'offline' | 'failed' | undefined;
      if (answers.length > 0) {
        const res = await deps.api.answer('/me/questions/answers', { answers }, 'POST');
        if (!res.ok) return { state: why(res.reason) };
        const { status, body } = res.body;
        if (status !== 200) return { state: 'failed' };
        const result = body as {
          skipped?: unknown[];
          full?: unknown[];
          invalid?: unknown[];
        } | null;
        // Skipped: saved already (another tab): neither saved now nor a problem.
        const skipped = result?.skipped?.length ?? 0;
        full = result?.full?.length ?? 0;
        const invalid = result?.invalid?.length ?? 0;
        saved += answers.length - skipped - full - invalid;
        refused += full + invalid;
      }
      if (details.length > 0) {
        const res = await deps.api.answer('/me/profile/fill-ins', fillInsBody(details), 'POST');
        const result =
          res.ok && res.body.status === 200
            ? (res.body.body as { saved?: unknown[]; failed?: unknown[] } | null)
            : null;
        if (!result) {
          // Nothing saved of these: they wait again (Try again sends them).
          if (answers.length === 0) return { state: res.ok ? 'failed' : why(res.reason) };
          detailsReason = res.ok ? 'failed' : why(res.reason);
          retry = details;
        } else {
          saved += result.saved?.length ?? 0;
          // Kept (the profile has it now) and needs-profile aren't failures; failed parts wait.
          const failed = new Set(result.failed ?? []);
          retry = details.filter((detail) => failed.has(detail.field));
        }
      }
      const still = [...retry, ...unchecked];
      if (still.length > 0) {
        await deps.store
          .set(keyOf(posting), { at: deps.now(), answers: [], details: still })
          .catch(() => undefined);
      } else await deps.store.remove(keyOf(posting)).catch(() => undefined);
      if (saved > 0 && retry.length > 0) {
        return refused > 0
          ? { state: 'partial', saved, waiting: retry.length, left: refused }
          : { state: 'partial', saved, waiting: retry.length };
      }
      const left = refused + retry.length;
      if (saved === 0 && full > 0 && left === full) return { state: 'full' };
      if (saved === 0 && retry.length > 0) return { state: detailsReason ?? 'failed' };
      if (saved === 0 && refused > 0) return { state: 'rejected' };
      return left > 0 ? { state: 'saved', saved, left } : { state: 'saved', saved };
    },
  };
}

export type NewAnswers = ReturnType<typeof createNewAnswers>;

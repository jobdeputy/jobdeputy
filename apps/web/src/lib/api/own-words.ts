import {
  matchOwnWords,
  OWN_WORDS_QUESTIONS,
  type OwnWords,
  type OwnWordsJob,
  type OwnWordsQuestion,
} from '@jobdeputy/shared/own-words';
import type { StructuredResume } from '@jobdeputy/shared/resume';
import { useQuery } from '@tanstack/react-query';
import type { ApiClient } from './client.ts';
import { ApiError, useApi } from './index.ts';

/**
 * #1267: what the person did in each job, in their own words (`GET`/`PUT /me/own-words`): one
 * list with its version, replaced whole. Never logged, and kept nowhere else in the browser.
 */
export const OWN_WORDS_KEY = ['own-words'] as const;

export function useOwnWords() {
  const api = useApi();
  return useQuery({
    queryKey: OWN_WORDS_KEY,
    queryFn: () => api.request<OwnWords>('GET', '/me/own-words'),
    retry: (failures, error) =>
      failures < 1 && error instanceof ApiError && error.kind === 'offline',
  });
}

export type Experience = StructuredResume['experience'];
export type Answers = Record<OwnWordsQuestion, string>;

/** A job on the page: the résumé's entry, its words, or both. */
export type WordsRow =
  | { entry: Experience[number]; job?: OwnWordsJob | undefined }
  | { entry?: undefined; job: OwnWordsJob };

/** The résumé's jobs, each with the words tailoring would give it; then words for no job on it. */
export function wordsRows(experience: Experience, jobs: readonly OwnWordsJob[]): WordsRow[] {
  const matched = matchOwnWords(experience, jobs);
  const used = new Set(matched.values());
  return [
    ...experience.map((entry) => ({ entry, job: matched.get(entry.id) })),
    ...jobs.filter((job) => !used.has(job)).map((job) => ({ job })),
  ];
}

/**
 * Whether tailoring would know new words about this entry as its own. Not when the résumé has two
 * jobs it can't tell apart: words about one would be used for neither, so none are asked for.
 */
export function canWriteAbout(
  entry: Experience[number],
  experience: Experience,
  jobs: readonly OwnWordsJob[],
): boolean {
  const { title, employer, start, end } = entry;
  const written: OwnWordsJob = { id: '', title, employer, start, end, did: '-', at: '' };
  return matchOwnWords(experience, [...jobs, written]).get(entry.id) === written;
}

/** The job's words were changed elsewhere since the page read them: not written over. */
export class WordsChangedError extends Error {
  readonly saved: OwnWords;
  /** The job as it is saved now, if it still is. */
  readonly job: OwnWordsJob | undefined;
  constructor(saved: OwnWords, job: OwnWordsJob | undefined) {
    super('own words changed elsewhere');
    this.saved = saved;
    this.job = job;
  }
}

/**
 * Saves one job's answers (`null`: deletes its words) on the list as it is saved now, so another
 * job written elsewhere is kept; tried once more over a save made meanwhile. `base`: when the
 * words the person saw were saved (`at`; none: there were none). A save that did go through, its
 * answer lost on the way, is found done and not called a change.
 */
export async function saveWords(
  api: ApiClient,
  row: WordsRow,
  experience: Experience,
  answers: Answers | null,
  base: string | undefined,
): Promise<OwnWords> {
  for (let tries = 1; ; tries += 1) {
    const saved = await api.request<OwnWords>('GET', '/me/own-words');
    const { version, jobs } = saved;
    const now = row.job
      ? jobs.find((job) => job.id === row.job?.id)
      : matchOwnWords(experience, jobs).get(row.entry?.id ?? '');
    if (now?.at !== base) {
      const done = answers
        ? now && OWN_WORDS_QUESTIONS.every((each) => (now[each] ?? '') === answers[each].trim())
        : !now;
      if (done) return saved;
      throw new WordsChangedError(saved, now);
    }
    const { title, employer, start, end } = row.entry ?? row.job;
    const next = answers && {
      id: now?.id ?? crypto.randomUUID(),
      title,
      employer,
      ...(start ? { start } : {}),
      ...(end ? { end } : {}),
      ...Object.fromEntries(
        OWN_WORDS_QUESTIONS.flatMap((each) => {
          const words = answers[each].trim();
          return words ? [[each, words]] : [];
        }),
      ),
    };
    const kept = jobs.map(({ at: _, ...job }) => (job.id === now?.id ? next : job));
    try {
      return await api.request<OwnWords>('PUT', '/me/own-words', {
        version,
        jobs: [...kept, ...(now ? [] : [next])].filter((job) => job !== null),
      });
    } catch (error) {
      if (!(error instanceof ApiError && error.kind === 'conflict') || tries > 1) throw error;
    }
  }
}

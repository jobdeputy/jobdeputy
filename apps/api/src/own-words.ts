import { type OwnWordsItem, type OwnWordsRepository, VersionConflictError } from '@jobdeputy/db';
import {
  type HttpResponse,
  json,
  type OwnWords,
  type OwnWordsInput,
  type OwnWordsJob,
} from '@jobdeputy/shared';
import type { UserAudit } from './audited.js';

/**
 * #1267: the person's jobs in their own words (`users` → `OWN_WORDS`), read and saved in the web
 * app only. Never logged; audited only by how many.
 */
export interface OwnWordsDeps {
  ownWords: Pick<OwnWordsRepository, 'get' | 'save'>;
  audit: UserAudit;
  now: () => Date;
}

function viewOf(item: OwnWordsItem | undefined): OwnWords {
  return item ? { version: item.version, jobs: item.jobs } : { version: 0, jobs: [] };
}

/** `GET /me/own-words`. */
export async function readOwnWords(
  userId: string,
  deps: Pick<OwnWordsDeps, 'ownWords'>,
): Promise<HttpResponse> {
  return json(200, viewOf(await deps.ownWords.get(userId)));
}

const FIELDS = ['title', 'employer', 'start', 'end', 'did', 'proud', 'changed'] as const;

/**
 * `PUT /me/own-words`: every job as it is to be, at the version read (changed meanwhile: 409). An
 * unchanged job keeps its time ("at" says when the person last changed it); a save that changes
 * nothing writes nothing.
 */
export async function saveOwnWords(
  userId: string,
  input: OwnWordsInput,
  deps: OwnWordsDeps,
): Promise<HttpResponse> {
  const was = viewOf(await deps.ownWords.get(userId));
  if (input.version !== was.version) throw new VersionConflictError(was.version);
  const kept = new Map(was.jobs.map((job) => [job.id, job]));
  const at = deps.now().toISOString();
  const jobs = input.jobs.map((job): OwnWordsJob => {
    const before = kept.get(job.id);
    return before && FIELDS.every((field) => before[field] === job[field])
      ? before
      : { ...job, at };
  });
  if (jobs.length === was.jobs.length && jobs.every((job, i) => job === was.jobs[i])) {
    return json(200, was);
  }
  const saved = await deps.ownWords.save(
    userId,
    { jobs },
    input.version,
    deps.audit('own_words.saved', { type: 'own_words', id: 'OWN_WORDS' }, 'Own words saved', {
      version: input.version + 1,
      count: jobs.length,
    }),
  );
  return json(200, viewOf(saved));
}

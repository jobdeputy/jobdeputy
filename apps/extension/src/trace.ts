import { REPORT_LIMITS } from '@jobdeputy/shared/reports';
import type { Storage } from './auth/session.ts';

/**
 * #164: the last API calls' requestIds (API Gateway's `apigw-requestid`), which a report of a
 * problem attaches. Kept in `chrome.storage.session` (memory only): Chrome stops the worker after
 * some 30 seconds, and the form that failed was often filled before that. IDs only, never what a
 * call sent or read; and each sign-in's own, so none reaches the next person's report.
 */
export const TRACE_KEY = 'reportTrace';

/** At most this many failed calls, kept apart so later calls never push out the one that broke. */
const FAILED_KEPT = 3;

interface Kept {
  /** The sign-in whose calls these are (when it happened). */
  by: number;
  failed: string[];
  others: string[];
}

export function createTrace(deps: {
  storage: Storage;
  /** When the current sign-in happened: which one it is (`Auth.signedInAt`). */
  signedInAt(): Promise<number | undefined>;
}) {
  // One at a time: the popup's reads are answered together, and each adds to the same item.
  let queue: Promise<unknown> = Promise.resolve();
  const inTurn = <T>(work: () => Promise<T>): Promise<T> => {
    const done = queue.then(work);
    queue = done.catch(() => undefined);
    return done;
  };
  const person = async () => (await deps.signedInAt().catch(() => undefined)) ?? 0;
  const keptFor = async (by: number): Promise<Kept> => {
    const kept = (await deps.storage.get(TRACE_KEY)) as Kept | undefined;
    return kept?.by === by ? kept : { by, failed: [], others: [] };
  };

  return {
    /** The sign-in a call is made with, read as it starts (`record` checks it). */
    person,
    /** A call just answered. Never throws: losing an ID must not fail the call. */
    record(id: string, failed: boolean, by: number): Promise<void> {
      if (!/^[A-Za-z0-9=._-]+$/.test(id) || id.length > REPORT_LIMITS.requestId) {
        return Promise.resolve();
      }
      return inTurn(async () => {
        // Answered after a sign-out: it was the previous person's.
        if ((await person()) !== by) return;
        const kept = await keptFor(by);
        const next = failed
          ? { ...kept, failed: [...kept.failed, id].slice(-FAILED_KEPT) }
          : { ...kept, others: [...kept.others, id].slice(-REPORT_LIMITS.requestIds) };
        await deps.storage.set(TRACE_KEY, next);
      }).catch(() => undefined);
    },
    /** What a report attaches now: the failed calls first, then the latest others, each once. */
    read(): Promise<string[]> {
      return inTurn(async () => {
        const kept = await keptFor(await person());
        return [...new Set([...kept.failed, ...[...kept.others].reverse()])].slice(
          0,
          REPORT_LIMITS.requestIds,
        );
      }).catch(() => []);
    },
    /** Sent: the next report starts from what happens after this one. */
    clear(): Promise<void> {
      return inTurn(() => deps.storage.remove(TRACE_KEY)).catch(() => undefined);
    },
  };
}

export type Trace = ReturnType<typeof createTrace>;

import { createLogger, TEST_AI_PROVIDER, tailoringMessage } from '@jobdeputy/shared';
import type { SQSRecord } from 'aws-lambda';
import {
  type ModelCalls,
  type Run,
  structuredBase,
  type TailoringWorkerDeps,
  usableBase,
} from './run.js';

const logger = createLogger('read-resume');

/** How a résumé reading ended. */
export type ReadOutcome = 'read' | 'skipped' | 'failed';

/** The queue a just-ready upload comes from (#479), named in `cell-stack`'s tailoring construct. */
export const READING_QUEUE_SUFFIX = '-resume-reading';

/** Whether this message came from the résumé-reading queue, not a tailoring run's. */
export function isReadingRecord(record: SQSRecord): boolean {
  return record.eventSourceARN.endsWith(READING_QUEUE_SUFFIX);
}

/** Leaves room after the one call to store its copy. */
const SAFETY_MARGIN_MS = 5_000;

/**
 * #479: an integration test's login (`it-…@example.com`, `fixed-…@example.com`): example.com
 * can't receive mail, so no real person signs up with it.
 */
export function isTestAccount(email: string | undefined): boolean {
  return email?.trim().toLowerCase().endsWith('@example.com') ?? false;
}

/**
 * #479: an uploaded résumé just made ready is read once, with our model, so the set-up can show
 * what it says (`GET /me/profile/suggestions`). It is the same structured copy tailoring makes
 * on its first run, cached per file version: tailoring then reuses it, and a second message for
 * the same file finds the copy and calls nothing.
 *
 * One model call at most per message, and never retried (decision 0002): a failure ends here,
 * and the set-up asks for what it needs; tailoring structures it later, as before.
 */
export async function readResume(
  record: SQSRecord,
  deps: TailoringWorkerDeps,
): Promise<ReadOutcome> {
  const parsed = tailoringMessage.safeParse(safeJson(record.body));
  if (!parsed.success) {
    logger.error('Malformed message', { messageId: record.messageId });
    return 'failed';
  }
  const { userId, documentId } = parsed.data;
  try {
    if (await deps.isBeingDeleted(userId)) return 'skipped';
    const doc = await deps.documents.get(userId, documentId);
    const base = usableBase(doc);
    // Gone, not ready, no text, or a generated version: nothing to read.
    if (base?.origin !== 'uploaded') return 'skipped';
    // Already read (this file version): the copy is there.
    if (base.structured?.eTag === base.eTag) return 'skipped';
    // Our model, free to the person. A test account with the dev-only stub key (integration
    // tests, where the stub is allowed) reads with the stub: no paid call from a test run. In
    // prod the stub is never allowed, so this is always the platform model.
    const stub = await deps.model(userId, TEST_AI_PROVIDER);
    const profile = await deps.profile(userId);
    // #479: a test account without the stub key (on a dev or PR stack) isn't read at all: the
    // paid model never reads a test run's files. The set-up then says it is still reading.
    if (typeof stub === 'string' && deps.allowTestProvider && isTestAccount(profile.email)) {
      logger.info('Résumé not read: a test account', { documentId });
      return 'skipped';
    }
    const model = typeof stub === 'string' ? await deps.model(userId, 'platform') : stub;
    if (typeof model === 'string') {
      logger.warn('Résumé not read: no model', { documentId, problem: model });
      return 'failed';
    }
    let made = 0;
    const calls: ModelCalls = {
      asking: (work) => work(),
      canStart: (timeoutMs) => made < 1 && deps.remainingMs() > timeoutMs + SAFETY_MARGIN_MS,
      store: async (result, groundingRejections) => {
        deps.recordMetrics(result, { groundingRejections });
        made += 1;
        // One model call: whether the résumé was read is said after it is checked, below.
        logger.info('Résumé model call', {
          documentId,
          status: result.status,
          inputTokens: result.usage.inputTokens,
          outputTokens: result.usage.outputTokens,
        });
      },
    };
    // structuredBase reads only the run's user from it.
    const run = { doc: { userId, documentId } } as unknown as Run;
    const read = await structuredBase(run, deps, base, profile.name, model, calls);
    if (typeof read === 'string') {
      logger.warn('Résumé not read', { documentId, reason: read });
      return 'failed';
    }
    logger.info('Résumé read', { documentId });
    return 'read';
  } catch (error) {
    // Never thrown back to the queue: a retry could call the model again.
    logger.warn('Résumé reading failed', { documentId, error: (error as Error).name });
    return 'failed';
  }
}

function safeJson(body: string): unknown {
  try {
    return JSON.parse(body);
  } catch {
    return undefined;
  }
}

import { type GeneratedDocument, isUnusedDraft, madeFromCurrentBase } from '@jobdeputy/db';
import {
  type AiSource,
  aiProvider,
  type HttpResponse,
  nextUtcMonthStart,
  problem,
  TAILORING_OWN_KEY_RUNS_PER_MONTH,
} from '@jobdeputy/shared';
import type { TailoringDeps } from './tailoring.js';

// #51: what asking for a tailored résumé and a cover letter share: the AI source a run uses,
// the default résumé, and the refusal when the month's runs (free or own-key, shared by both) are used up.

/** The AI source a run uses, or the problem to answer. Writing needs a model. */
export async function sourceFor(
  userId: string,
  asked: AiSource | undefined,
  deps: Pick<TailoringDeps, 'keys' | 'allowTestProvider'>,
  requestId: string,
  what: string,
): Promise<AiSource | HttpResponse> {
  const source = asked ?? (await deps.keys.getSettings(userId))?.defaultSource ?? 'platform';
  if (source === 'none') {
    return problem(422, 'An AI model is needed', {
      detail: `${what} with an AI model. Choose the free one, or a key you saved.`,
      code: 'model_needed',
      requestId,
    });
  }
  const provider = aiProvider(source, deps.allowTestProvider);
  if (source !== 'platform') {
    // Its status only (#122: the MCP server shares this, and may read nothing else of a key).
    const status = provider ? await deps.keys.status(userId, provider) : undefined;
    if (status === undefined || status === 'invalid') {
      // `ai-key-not-usable`, worded as the searches API words it, so the app and assistants can
      // point the person to the AI model page. Only for a real provider: a source that names
      // none is no key problem (a validation one).
      if (provider) {
        return problem(422, 'Key not usable', {
          detail: `Save a working ${provider} key first, or use the platform model.`,
          code: 'ai-key-not-usable',
          errors: [
            { path: 'aiSource', message: 'Use platform or a provider you saved a working key for' },
          ],
          requestId,
        });
      }
      return problem(422, 'Validation failed', {
        errors: [
          { path: 'aiSource', message: 'Use platform or a provider you saved a working key for' },
        ],
        requestId,
      });
    }
  }
  return source;
}

/** The default résumé, when it can be written from: ready, with text. */
export async function defaultResume(userId: string, deps: Pick<TailoringDeps, 'documents'>) {
  return (await deps.documents.list(userId)).find(
    (d) => d.isDefault && d.status === 'ready' && d.parsed && !d.parsed.noText,
  );
}

/**
 * 429: the month's runs of the source asked for (résumés and cover letters together) are used
 * up: the free ones, or those with the person's own key (#212).
 */
export function runLimitProblem(
  source: AiSource,
  perMonth: number,
  now: Date,
  requestId: string,
): HttpResponse {
  if (source === 'platform') return allowanceProblem(perMonth, now, requestId);
  const next = nextUtcMonthStart(now);
  const res = problem(429, 'Monthly limit reached', {
    code: 'own_key_limit',
    detail: `You can make ${TAILORING_OWN_KEY_RUNS_PER_MONTH} résumés and cover letters a month with your own AI key. You can make more from ${next.toISOString()}.`,
    requestId,
  });
  const seconds = Math.max(1, Math.ceil((next.getTime() - now.getTime()) / 1000));
  return { ...res, headers: { ...res.headers, 'retry-after': String(seconds) } };
}

/** 429: the month's free runs (résumés and cover letters together) are used up. */
function allowanceProblem(perMonth: number, now: Date, requestId: string): HttpResponse {
  const next = nextUtcMonthStart(now);
  const res = problem(429, 'Tailoring allowance used up', {
    code: 'tailoring_allowance',
    detail: `You've used your free tailored résumés and cover letters (${perMonth} a month). The next one is available at ${next.toISOString()}. Until then, use your own key.`,
    requestId,
  });
  const seconds = Math.max(1, Math.ceil((next.getTime() - now.getTime()) / 1000));
  return { ...res, headers: { ...res.headers, 'retry-after': String(seconds) } };
}

/**
 * #287: an unused draft says whether the person can use it (`POST /me/drafts/{id}/use`): made
 * from their default résumé as it is now (`madeFromCurrentBase`; a draft saved without the
 * file's ETag never is). The app offers only a usable one.
 */
export function draftUsable(
  v: GeneratedDocument,
  base: Parameters<typeof madeFromCurrentBase>[1],
): { usable?: boolean } {
  return isUnusedDraft(v) ? { usable: madeFromCurrentBase(v, base) } : {};
}

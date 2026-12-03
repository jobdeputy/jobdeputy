import { type CrawlLimitsConfig, type HttpResponse, problem } from '@jobdeputy/shared';

/** #275: how long a paused platform's 429 asks to wait (the mode is set by hand). */
export const COST_PAUSED_RETRY_SECONDS = 3600;

/**
 * #275 (0005): new costly work (a search, a tailored résumé, a cover letter, answer drafts) is
 * refused while the platform is paused, for people and agents alike (an agent sees `limited`).
 * Reads and stage changes still work. Undefined when the work may start.
 */
export function costPausedProblem(
  limits: Pick<CrawlLimitsConfig, 'costMode'>,
  requestId: string,
): HttpResponse | undefined {
  if (limits.costMode !== 'paused') return undefined;
  const res = problem(429, 'Paused for now', {
    detail:
      'JobDeputy has paused new searches and AI work for a while to keep costs down. Everything you saved is still here. Please try again later.',
    code: 'cost-paused',
    requestId,
  });
  return {
    ...res,
    headers: { ...res.headers, 'retry-after': String(COST_PAUSED_RETRY_SECONDS) },
  };
}

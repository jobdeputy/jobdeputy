import { refusalText, waitText } from '@/components/setup/parts.tsx';
import { copy, fill } from '@/copy/index.ts';
import { ApiError, DEFAULT_RETRY_AFTER_SECONDS } from '@/lib/api/index.ts';

const text = copy.jobsPage;

/** A reason the API gives for a link (CRAWL_ERRORS), in the page's words. */
export function linkError(code: string | undefined): string {
  return (code && (text.linkErrors as Record<string, string>)[code]) || text.find.errors.refused;
}

/** Why the API turned a link or a job away (not its address), in the page's words. */
export function refusal(failure: unknown): string {
  if (failure instanceof ApiError) {
    if (failure.code === 'too-many-active-crawls') return text.find.errors.busy;
    if (failure.code === 'daily-limit-reached') return text.find.errors.daily;
    if (failure.code === 'daily-list-limit-reached') return text.find.errors.dailyLists;
    if (failure.code === 'lists-turned-off') return text.find.errors.listsOff;
    if (failure.code === 'cost-paused') return text.find.errors.paused;
    // #385: the same job is still being saved with the text sent before.
    if (failure.code === 'job-being-saved') return copy.searchPage.bring.errors.beingSaved;
    // #374: the catalog does not read this board, or has not seen this job on it.
    if (failure.code === 'not_read' || failure.code === 'not_seen') return linkError(failure.code);
    if (failure.kind === 'offline' || failure.kind === 'server' || failure.kind === 'unsure') {
      return text.find.errors.tryLater;
    }
  }
  return refusalText(failure);
}

/** #875: why a search of the open jobs by the words typed was turned away, in the page's words. */
export function searchRefusal(failure: unknown): string {
  const errors = copy.searchPage.role.errors;
  if (failure instanceof ApiError) {
    if (failure.code === 'daily-search-limit-reached') return errors.daily;
    if (failure.kind === 'too-many') {
      return fill(errors.tooMany, {
        wait: waitText(failure.retryAfterSeconds ?? DEFAULT_RETRY_AFTER_SECONDS),
      });
    }
    if (failure.kind === 'invalid') return errors.words;
  }
  return refusal(failure);
}

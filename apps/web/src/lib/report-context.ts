import { REPORT_LIMITS } from '@jobdeputy/shared/reports';

/**
 * #164: what a report of a problem attaches, kept as the app runs: the last API calls'
 * requestIds (API Gateway's `apigw-requestid`, which the API logs as `apiRequestId`) and the last
 * client errors (message and first frame only). Small and in memory: never sent unless the person
 * sends a report, which shows them first.
 */
const requestIds: string[] = [];
const errors: string[] = [];

function keep(list: string[], value: string, max: number): void {
  list.push(value);
  if (list.length > max) list.splice(0, list.length - max);
}

/** A response's requestId (an API call just answered). */
export function recordRequestId(id: string): void {
  if (/^[A-Za-z0-9=._-]{1,64}$/.test(id)) keep(requestIds, id, REPORT_LIMITS.requestIds);
}

/** An error the app didn't handle: its message and the first line of its stack, cut short. */
export function recordError(error: unknown): void {
  const e = error instanceof Error ? error : new Error(describe(error));
  // Its own first frame (V8's `at fn (url:1:2)`, or Firefox's and Safari's `fn@url:1:2`); a thrown
  // value that isn't an Error has none (never this function's).
  const frame =
    error instanceof Error
      ? (e.stack
          ?.split('\n')
          .map((line) => line.trim())
          .find((line) => line.startsWith('at ') || /@.+:\d+:\d+$/.test(line)) ?? '')
      : '';
  const text = `${e.name}: ${e.message}${frame ? ` ${frame.trim()}` : ''}`.replace(/\s+/g, ' ');
  keep(errors, text.slice(0, REPORT_LIMITS.error), REPORT_LIMITS.errors);
}

/** A thrown value that isn't an Error, in words (some can't even be turned into a string). */
function describe(value: unknown): string {
  try {
    return String(value);
  } catch {
    return Object.prototype.toString.call(value);
  }
}

/** What a report would attach now. */
export function reportContext(): { requestIds: string[]; errors: string[] } {
  return { requestIds: [...requestIds], errors: [...errors] };
}

/** Records every error the app didn't handle (once, at start). */
export function watchErrors(target: Window = window): void {
  target.addEventListener('error', (event) => recordError(event.error ?? event.message));
  target.addEventListener('unhandledrejection', (event) => recordError(event.reason));
}

/** Forgets what was kept (on sign-out: it was that person's; and in tests). */
export function clearReportContext(): void {
  requestIds.length = 0;
  errors.length = 0;
}

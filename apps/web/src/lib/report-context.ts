import { REPORT_LIMITS } from '@jobdeputy/shared/reports';

/**
 * #164: what a report of a problem attaches, kept as the app runs: the last API calls'
 * requestIds (API Gateway's `apigw-requestid`, which the API logs as `apiRequestId`) and the last
 * client errors (message and first frame only). Small and in memory: never sent unless the person
 * sends a report, which shows them first.
 */
const requestIds: string[] = [];
/** Calls that failed: kept apart, so routine polling never pushes the one that broke out. */
const failedIds: string[] = [];
const errors: string[] = [];
/** Each sign-out starts a new one: a call made before it is never recorded after it. */
let generation = 0;

/** The current sign-in's number, read as a call starts (`recordRequestId` checks it). */
export function reportGeneration(): number {
  return generation;
}

/** At most this many failed calls lead what a report attaches. */
const FAILED_KEPT = 3;

function keep(list: string[], value: string, max: number): void {
  list.push(value);
  if (list.length > max) list.splice(0, list.length - max);
}

/** A response's requestId (an API call just answered; `failed` when it wasn't a success). */
export function recordRequestId(id: string, failed = false, startedIn = generation): void {
  // A call started before a sign-out answers after it: it was the previous person's.
  if (startedIn !== generation) return;
  if (!/^[A-Za-z0-9=._-]{1,64}$/.test(id)) return;
  keep(failed ? failedIds : requestIds, id, failed ? FAILED_KEPT : REPORT_LIMITS.requestIds);
}

/** An error the app didn't handle: its message and the first line of its stack, cut short. */
export function recordError(error: unknown): void {
  let text: string;
  if (error instanceof Error) {
    // Its own first frame (V8's `at fn (url:1:2)`, or Firefox's and Safari's `fn@url:1:2`), never
    // the message line V8 puts first.
    const lines = (error.stack ?? '').split('\n').map((line) => line.trim());
    // V8's first line is `Name: message`; Firefox's and Safari's first line is already a frame.
    const frames = lines[0]?.startsWith(`${error.name}:`) ? lines.slice(1) : lines;
    const frame = frames.find((line) => line.startsWith('at ') || /@.+:\d+:\d+$/.test(line));
    text = `${error.name}: ${error.message}${frame ? ` ${frame}` : ''}`;
  } else {
    // A thrown value that isn't an Error (or a browser's message): as it reads, no frame.
    text = describe(error);
  }
  keep(errors, text.replace(/\s+/g, ' ').slice(0, REPORT_LIMITS.error), REPORT_LIMITS.errors);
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
  // The failed calls first, then the latest others, at most the API's 5, each once.
  const ids = [...new Set([...failedIds, ...[...requestIds].reverse()])].slice(
    0,
    REPORT_LIMITS.requestIds,
  );
  return { requestIds: ids, errors: [...errors] };
}

/**
 * The browser's own noise, never an error in the app: a ResizeObserver loop (harmless, Chrome
 * reports it as an error), and another origin's script ("Script error.", no details).
 */
function isNoise(event: ErrorEvent): boolean {
  if (/ResizeObserver loop/.test(event.message)) return true;
  if (!event.error && /^Script error\.?$/.test(event.message)) return true;
  return Boolean(event.filename) && !event.filename.startsWith(location.origin);
}

/** Records every error the app didn't handle (once, at start). */
export function watchErrors(target: Window = window): void {
  target.addEventListener('error', (event) => {
    if (!isNoise(event)) recordError(event.error ?? event.message);
  });
  target.addEventListener('unhandledrejection', (event) => recordError(event.reason));
}

/** Forgets what was kept (on sign-out: it was that person's; and in tests). */
export function clearReportContext(): void {
  generation += 1;
  requestIds.length = 0;
  failedIds.length = 0;
  errors.length = 0;
}

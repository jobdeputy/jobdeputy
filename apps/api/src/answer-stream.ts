import { once } from 'node:events';
import type { Writable } from 'node:stream';
import type { AiKey, CallCount } from '@jobdeputy/db';
import {
  type CrawlLimitsConfig,
  callerFromEvent,
  createLogger,
  type HttpResponse,
  parseJsonBody,
  problem,
  validationProblem,
} from '@jobdeputy/shared';
import { CHAT_EXPOSED_HEADERS, type ChatUsage, encodeStreamEvent } from '@jobdeputy/shared/chat';
import type { APIGatewayProxyEvent } from 'aws-lambda';
import type { z } from 'zod';
import { refuseWritesWhileDeleting } from './account-guard.js';
import type { ChatKeyProblem } from './chat-problems.js';
import { costPausedProblem } from './cost-mode.js';

const logger = createLogger('api-chat');

/**
 * What the in-app chat (#857, decision 0036) and interview practice (#1213, 0038) share: a request
 * checked and counted, then its answer streamed on the person's own key, within a fixed time. Never
 * logged or stored: what the person sent, and the answer.
 */

/**
 * The whole answer, from the function's start. AWS keeps a streaming function running (and
 * billing) after the browser leaves, so this is what bounds its cost. The function's own timeout is
 * 60 seconds.
 */
export const CHAT_TIME_LIMIT_MS = 55_000;
/**
 * The last of that time: the reply is told to stop this long before the end, and what it still says
 * then (its token counts, that it is partial) is read until the end.
 */
export const CHAT_HAND_OVER_MS = 1_000;

export interface AnswerDeps {
  limits: () => Promise<Pick<CrawlLimitsConfig, 'costMode' | 'chatMessagesPerDay'>>;
  /** Counts one request in the person's minute, unless it is full. */
  countMinute: (userId: string, at: Date) => Promise<CallCount>;
  /** The same for their UTC day. */
  countDay: (userId: string, perDay: number, at: Date) => Promise<CallCount>;
  /** The person's own key to answer with, still encrypted, or why there is none. */
  findKey: (userId: string) => Promise<{ key: AiKey } | ChatKeyProblem>;
  isBeingDeleted: (userId: string) => Promise<boolean>;
  /** The app clients whose tokens may ask (as the HTTP API's authorizer: a REST API's can't say). */
  clientIds: readonly string[];
  /** The web app's origin, the only one that may read an answer. */
  origin: string;
  now: () => Date;
}

/** A request, checked and counted. */
export interface Accepted<Request> {
  userId: string;
  claims: Record<string, unknown>;
  key: AiKey;
  request: Request;
  requestId: string;
}

/** What an answer may say. `usage` is the count so far; an `error` ends the answer. */
export type AnswerEvent<Shown, Failure> =
  | Shown
  | { type: 'notice'; notice: 'partial' | 'cut_short' | 'older_dropped' }
  | { type: 'usage'; usage: ChatUsage }
  | { type: 'error'; reason: Failure };

/** What differs between the features: what is asked, how many a day, the words, and the answer. */
export interface AnswerKind<Request, Ready, Shown extends { type: string }, Failure> {
  /** In the log: `Chat message`. */
  name: string;
  path: string;
  schema: z.ZodType<Request>;
  perDay: (limits: Awaited<ReturnType<AnswerDeps['limits']>>) => number;
  keyProblem: (found: ChatKeyProblem, requestId: string) => HttpResponse;
  tooMany: (
    count: Extract<CallCount, { ok: false }>,
    perDay: number,
    seconds: number,
    requestId: string,
  ) => HttpResponse;
  /** What the answer needs that a request may be refused for. Read before the day's count. */
  ready: (accepted: Accepted<Request>) => Promise<{ refused: HttpResponse } | { ready: Ready }>;
  /** `signal`: the time is up or the reader is gone. Stop all work, then say the rest. */
  reply: (ready: Ready, signal: AbortSignal) => AsyncIterable<AnswerEvent<Shown, Failure>>;
  /** `failed`: ours, not the provider's. */
  failureProblem: (reason: Failure | 'failed', requestId: string) => HttpResponse;
}

/**
 * Everything before the answer: who asks, what they sent, their key, and the counts. A refusal, or
 * what to answer. One refused for its key counts in the minute, not in the day: nothing ran for it.
 */
async function accept<Request, Ready, Shown extends { type: string }, Failure>(
  event: APIGatewayProxyEvent,
  deps: AnswerDeps,
  kind: AnswerKind<Request, Ready, Shown, Failure>,
): Promise<{ refused: HttpResponse } | { ready: Ready }> {
  const { requestId, authorizer } = event.requestContext;
  // The app's one reader of verified claims, which a REST API puts elsewhere than the HTTP API.
  const claims = (authorizer?.claims ?? {}) as Record<string, unknown>;
  const routeKey = `${event.httpMethod} ${kind.path}`;
  const caller = callerFromEvent({ routeKey, requestContext: { authorizer: { jwt: { claims } } } });
  if (!caller || !deps.clientIds.includes(String(claims.client_id))) {
    return { refused: problem(401, 'Unauthorized', { requestId }) };
  }
  const { userId } = caller;

  // Refused without a count: nothing has been read or run for it.
  const body = parseJsonBody(event.body ?? undefined, event.isBase64Encoded);
  if (body === undefined) {
    return { refused: problem(400, 'Body must be valid JSON', { requestId }) };
  }
  const input = kind.schema.safeParse(body);
  if (!input.success) return { refused: validationProblem(input.error, requestId) };

  const deleting = await refuseWritesWhileDeleting(
    routeKey,
    userId,
    deps.isBeingDeleted,
    requestId,
  );
  if (deleting) return { refused: deleting };
  const limits = await deps.limits();
  const paused = costPausedProblem(limits, requestId);
  if (paused) return { refused: paused };
  const at = deps.now();
  const perDay = kind.perDay(limits);
  const tooMany = (count: Extract<CallCount, { ok: false }>) => {
    // To the next minute, or the next UTC day's start.
    const seconds =
      count.limit === 'calls_per_day'
        ? Math.max(1, Math.ceil((Date.parse(count.resetAt) - at.getTime()) / 1000))
        : count.retryAfter;
    const res = kind.tooMany(count, perDay, seconds, requestId);
    return { refused: { ...res, headers: { ...res.headers, 'retry-after': String(seconds) } } };
  };
  const minute = await deps.countMinute(userId, at);
  if (!minute.ok) return tooMany(minute);
  const found = await deps.findKey(userId);
  if (!('key' in found)) return { refused: kind.keyProblem(found, requestId) };
  const ready = await kind.ready({
    ...{ userId, claims, requestId },
    ...{ key: found.key, request: input.data },
  });
  if ('refused' in ready) return ready;
  const day = await deps.countDay(userId, perDay, at);
  return day.ok ? ready : tooMany(day);
}

const STOPPED = Symbol('stopped');

/** Something that comes once: `came` settles when `come` is called. */
function moment() {
  let come = () => {};
  const came = new Promise<typeof STOPPED>((resolve) => {
    come = () => resolve(STOPPED);
  });
  return { came, come };
}

/**
 * The time a message has. `signal` aborts `CHAT_HAND_OVER_MS` before its end, or when the reader is
 * gone. That long after it aborts, the time is over.
 */
class Clock {
  readonly #stop = new AbortController();
  readonly #stopped = moment();
  readonly #over = moment();
  #timer = setTimeout(() => this.stop(), CHAT_TIME_LIMIT_MS - CHAT_HAND_OVER_MS);
  readonly signal = this.#stop.signal;

  /** The work's result, or `STOPPED` as soon as the signal aborts. */
  untilStopped<T>(work: Promise<T>): Promise<T | typeof STOPPED> {
    return Promise.race([work, this.#stopped.came]);
  }
  /** The work's result, or `STOPPED` when the time is over: leaves the work time to hand over. */
  untilOver<T>(work: Promise<T>): Promise<T | typeof STOPPED> {
    return Promise.race([work, this.#over.came]);
  }
  /** Tells everything still at work on the message to stop. */
  stop(): void {
    if (this.signal.aborted) return;
    clearTimeout(this.#timer);
    this.#timer = setTimeout(() => this.#over.come(), CHAT_HAND_OVER_MS);
    this.#stop.abort();
    this.#stopped.come();
  }
  /** The answer has ended: stops what is left of it, and waits for nothing more. */
  end(): void {
    this.stop();
    clearTimeout(this.#timer);
  }
}

export type Open = (head: { statusCode: number; headers: Record<string, string> }) => Writable;

/**
 * Answers one request on the stream `open` gives for a status and headers. Always ends it, by
 * `CHAT_TIME_LIMIT_MS` at the latest, whatever the reply or the reader does.
 */
export async function answerStream<Request, Ready, Shown extends { type: string }, Failure>(
  event: APIGatewayProxyEvent,
  open: Open,
  deps: AnswerDeps,
  kind: AnswerKind<Request, Ready, Shown, Failure>,
): Promise<void> {
  const { requestId } = event.requestContext;
  const clock = new Clock();
  const start = (statusCode: number, headers: Record<string, string>) => {
    const out = open({
      statusCode,
      headers: {
        ...headers,
        'cache-control': 'no-store',
        'access-control-allow-origin': deps.origin,
        'access-control-expose-headers': CHAT_EXPOSED_HEADERS.join(','),
      },
    });
    // The reader is gone: nothing more to do for it.
    out.on('error', () => clock.stop());
    out.on('close', () => clock.stop());
    return out;
  };

  try {
    let accepted: { refused: HttpResponse } | { ready: Ready } | typeof STOPPED;
    try {
      accepted = await clock.untilStopped(accept(event, deps, kind));
    } catch (error) {
      logger.error('Unhandled error', { error: error as Error });
      accepted = { refused: problem(500, 'Internal error', { requestId }) };
    }
    if (accepted === STOPPED) {
      accepted = { refused: problem(503, 'Try again in a moment', { requestId }) };
    }
    if ('refused' in accepted) {
      const { statusCode, headers, body } = accepted.refused;
      const out = start(statusCode, headers);
      // `write`, not `end(body)`: Lambda sends the status and headers with the first write.
      out.write(body);
      out.end();
      logger.info(`${kind.name} refused`, { status: statusCode });
      return;
    }
    const out = start(200, { 'content-type': 'text/event-stream; charset=utf-8' });
    await streamReply(out, accepted.ready, kind, clock, requestId);
  } finally {
    clock.end();
  }
}

/** Sends the reply's events as they come, then how it ended: `done`, or an `error`. */
async function streamReply<Request, Ready, Shown extends { type: string }, Failure>(
  out: Writable,
  ready: Ready,
  kind: AnswerKind<Request, Ready, Shown, Failure>,
  clock: Clock,
  requestId: string,
): Promise<void> {
  const started = Date.now();
  let usage: ChatUsage = { inputTokens: 0, outputTokens: 0 };
  let saidPartial = false;
  let failure: Failure | 'failed' | undefined;
  const send = async (event: object) => {
    if (out.destroyed) return;
    // A slow reader is waited for, no longer than the answer's time.
    // One that breaks off meanwhile stops the clock, and the reply still hands over its counts.
    if (!out.write(encodeStreamEvent(event))) {
      await clock.untilStopped(once(out, 'drain').catch(() => {}));
    }
  };
  let events: AsyncIterator<AnswerEvent<Shown, Failure>> | undefined;
  try {
    events = kind.reply(ready, clock.signal)[Symbol.asyncIterator]();
    while (true) {
      const next = await clock.untilOver(events.next());
      if (next === STOPPED) {
        // It never handed over, so it can't have said that it was stopped.
        if (!saidPartial) await send({ type: 'notice', notice: 'partial' });
        saidPartial = true;
        break;
      }
      if (next.done) break;
      const event = next.value;
      if (is(event, 'usage')) usage = event.usage;
      else if (is(event, 'error')) failure = event.reason;
      else {
        if (is(event, 'notice') && event.notice === 'partial') saidPartial = true;
        await send(event);
      }
    }
  } catch (error) {
    if (clock.signal.aborted) {
      // Stopped work may fail as it stops: that is out of time, not broken.
      if (!saidPartial) await send({ type: 'notice', notice: 'partial' });
      saidPartial = true;
    } else {
      failure = 'failed';
      // Its name alone: a provider's error can quote what was sent.
      logger.error(`${kind.name} failed`, { error: errorName(error) });
    }
  }
  clock.stop();
  // Not waited for: a reply that never ends must not hold the function.
  events?.return?.()?.catch(() => {});
  if (!out.destroyed) {
    out.write(
      encodeStreamEvent(
        failure
          ? { type: 'error', problem: JSON.parse(kind.failureProblem(failure, requestId).body) }
          : { type: 'done', usage },
      ),
    );
    out.end();
  }
  const outcome = failure ? 'failed' : saidPartial ? 'partial' : 'done';
  logger.info(`${kind.name} answered`, {
    outcome,
    ...(failure ? { reason: failure } : {}),
    ms: Date.now() - started,
    ...usage,
  });
}

/** The answer's own kinds of event, told apart from what the feature shows. */
type Own<Failure> = AnswerEvent<never, Failure>;
function is<Failure, T extends Own<Failure>['type']>(
  event: { type: string } | Own<Failure>,
  type: T,
): event is Extract<Own<Failure>, { type: T }> {
  return event.type === type;
}

function errorName(error: unknown): string {
  return error instanceof Error ? error.name : typeof error;
}

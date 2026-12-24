import { once } from 'node:events';
import type { Writable } from 'node:stream';
import {
  AccountRepository,
  type CallCount,
  countAgentCall,
  documentClient,
  ssmCrawlLimits,
} from '@jobdeputy/db';
import {
  type CrawlLimitsConfig,
  callerFromEvent,
  createLogger,
  type HttpResponse,
  parseJsonBody,
  problem,
  setRequestKeys,
  validationProblem,
} from '@jobdeputy/shared';
import {
  CHAT_EXPOSED_HEADERS,
  CHAT_MESSAGES_PATH,
  CHAT_MESSAGES_PER_MINUTE,
  type ChatEvent,
  type ChatRequest,
  type ChatUsage,
  chatRequest,
  encodeChatEvent,
} from '@jobdeputy/shared/chat';
import type { APIGatewayProxyEvent, Context } from 'aws-lambda';
import { refuseWritesWhileDeleting } from './account-guard.js';
import { notReadyReply, type ReplyEvent, type ReplyRunner } from './chat-reply.js';
import { costPausedProblem } from './cost-mode.js';

const logger = createLogger('api-chat');

/**
 * #857 (decision 0036): `POST /chat/messages`, one message of the in-app chat, its answer streamed
 * (docs/flows/chat.md). Never logged or stored: the message, the conversation, the reply.
 */

/**
 * The whole message, from the function's start. AWS keeps a streaming function running (and
 * billing) after the browser leaves, so this is what bounds its cost. The function's own timeout is
 * 60 seconds.
 */
export const CHAT_TIME_LIMIT_MS = 55_000;

/** What a person's messages are counted under in `usage`, where an assistant's calls have its grant. */
const CHAT_COUNTER = 'chat';

export interface ChatDeps {
  limits: () => Promise<Pick<CrawlLimitsConfig, 'costMode' | 'chatMessagesPerDay'>>;
  /** Counts one message, unless the person is at a limit. */
  count: (userId: string, perDay: number, at: Date) => Promise<CallCount>;
  isBeingDeleted: (userId: string) => Promise<boolean>;
  reply: ReplyRunner;
  /** The app clients whose tokens may chat (as the HTTP API's authorizer: a REST API's can't say). */
  clientIds: readonly string[];
  /** The web app's origin, the only one that may read an answer. */
  origin: string;
  now: () => Date;
}

function defaultDeps(): ChatDeps {
  const {
    USAGE_TABLE_NAME,
    USERS_TABLE_NAME,
    CRAWL_LIMITS_PARAMETER,
    CHAT_CLIENT_IDS,
    CHAT_ORIGIN,
  } = process.env;
  if (
    !USAGE_TABLE_NAME ||
    !USERS_TABLE_NAME ||
    !CRAWL_LIMITS_PARAMETER ||
    !CHAT_CLIENT_IDS ||
    !CHAT_ORIGIN
  ) {
    throw new Error(
      'USAGE_TABLE_NAME, USERS_TABLE_NAME, CRAWL_LIMITS_PARAMETER, CHAT_CLIENT_IDS and CHAT_ORIGIN must be set',
    );
  }
  const client = documentClient();
  const account = new AccountRepository(client, USERS_TABLE_NAME);
  return {
    limits: ssmCrawlLimits(CRAWL_LIMITS_PARAMETER),
    count: (userId, perDay, at) =>
      countAgentCall(client, USAGE_TABLE_NAME, {
        userId,
        grantId: CHAT_COUNTER,
        at,
        limits: { perMinute: CHAT_MESSAGES_PER_MINUTE, perDay },
      }),
    isBeingDeleted: (userId) => account.isBeingDeleted(userId),
    reply: notReadyReply,
    clientIds: CHAT_CLIENT_IDS.split(','),
    origin: CHAT_ORIGIN,
    now: () => new Date(),
  };
}

type Accepted = { userId: string; request: ChatRequest };

/** Everything before the reply: who asks, what they sent, and the count. A refusal, or the message. */
async function accept(
  event: APIGatewayProxyEvent,
  deps: ChatDeps,
): Promise<{ refused: HttpResponse } | Accepted> {
  const { requestId, authorizer } = event.requestContext;
  // The app's one reader of verified claims, which a REST API puts elsewhere than the HTTP API.
  const claims = (authorizer?.claims ?? {}) as Record<string, unknown>;
  const routeKey = `${event.httpMethod} ${CHAT_MESSAGES_PATH}`;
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
  const input = chatRequest.safeParse(body);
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
  const count = await deps.count(userId, limits.chatMessagesPerDay, at);
  if (!count.ok) {
    return { refused: tooManyMessages(count, limits.chatMessagesPerDay, at, requestId) };
  }
  return { userId, request: input.data };
}

/** 429 with when more can be sent: the seconds to the next minute, or the next UTC day's start. */
function tooManyMessages(
  count: Extract<CallCount, { ok: false }>,
  perDay: number,
  at: Date,
  requestId: string,
): HttpResponse {
  const day = count.limit === 'calls_per_day';
  const seconds = day
    ? Math.max(1, Math.ceil((Date.parse(count.resetAt) - at.getTime()) / 1000))
    : count.retryAfter;
  const res = day
    ? problem(429, 'Daily chat limit reached', {
        detail: `You've sent today's ${perDay} messages. You can send more after ${count.resetAt}.`,
        code: 'chat-daily-limit',
        resetAt: count.resetAt,
        requestId,
      })
    : problem(429, 'One moment', {
        detail: `You can send ${CHAT_MESSAGES_PER_MINUTE} messages a minute. Try again in ${seconds} seconds.`,
        code: 'chat-minute-limit',
        retryAfter: seconds,
        requestId,
      });
  return { ...res, headers: { ...res.headers, 'retry-after': String(seconds) } };
}

const STOPPED = Symbol('stopped');

/** The time a message has: `signal` aborts at its end, or when the reader is gone. */
class Clock {
  readonly #stop = new AbortController();
  readonly #stopped = new Promise<typeof STOPPED>((resolve) => {
    this.#stop.signal.addEventListener('abort', () => resolve(STOPPED), { once: true });
  });
  readonly #timer = setTimeout(() => this.stop(), CHAT_TIME_LIMIT_MS);
  readonly signal = this.#stop.signal;

  /** The work's result, or `STOPPED` if the time ends first. */
  race<T>(work: Promise<T>): Promise<T | typeof STOPPED> {
    return Promise.race([work, this.#stopped]);
  }
  /** Ends everything still at work on the message. */
  stop(): void {
    clearTimeout(this.#timer);
    this.#stop.abort();
  }
}

type Open = (head: { statusCode: number; headers: Record<string, string> }) => Writable;

/**
 * Answers one message on the stream `open` gives for a status and headers. Always ends it, by
 * `CHAT_TIME_LIMIT_MS` at the latest, whatever the reply or the reader does.
 */
export async function answer(
  event: APIGatewayProxyEvent,
  open: Open,
  deps: ChatDeps,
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
    return out;
  };

  try {
    let accepted: { refused: HttpResponse } | Accepted | typeof STOPPED;
    try {
      accepted = await clock.race(accept(event, deps));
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
      logger.info('Chat message refused', { status: statusCode });
      return;
    }
    const out = start(200, { 'content-type': 'text/event-stream; charset=utf-8' });
    await streamReply(out, accepted, deps.reply, clock, requestId);
  } finally {
    clock.stop();
  }
}

/** Sends the reply's events as they come, then how it ended: `done`, or an `error`. */
async function streamReply(
  out: Writable,
  { userId, request }: Accepted,
  reply: ReplyRunner,
  clock: Clock,
  requestId: string,
): Promise<void> {
  const started = Date.now();
  let usage: ChatUsage = { inputTokens: 0, outputTokens: 0 };
  let outcome: 'done' | 'partial' | 'failed' = 'done';
  const send = async (event: ChatEvent) => {
    // A slow reader is waited for, no longer than the message's time.
    if (!out.write(encodeChatEvent(event))) await clock.race(once(out, 'drain'));
  };
  const { message, conversation, olderDropped } = request;
  let events: AsyncIterator<ReplyEvent> | undefined;
  try {
    if (olderDropped) await send({ type: 'notice', notice: 'older_dropped' });
    events = reply({ userId, message, conversation, signal: clock.signal })[Symbol.asyncIterator]();
    while (!clock.signal.aborted) {
      const next = await clock.race(events.next());
      if (next === STOPPED || next.done) break;
      if (next.value.type === 'usage') usage = next.value.usage;
      else await send(next.value);
    }
    if (clock.signal.aborted) outcome = 'partial';
  } catch (error) {
    // Stopped work may fail as it stops: that is out of time, not broken.
    outcome = clock.signal.aborted ? 'partial' : 'failed';
    // Its name alone: a provider's error can quote the message.
    if (outcome === 'failed') logger.error('Chat reply failed', { error: errorName(error) });
  }
  clock.stop();
  // Not waited for: a reply that never ends must not hold the function.
  events?.return?.()?.catch(() => {});
  if (!out.destroyed) {
    if (outcome === 'failed') {
      out.write(encodeChatEvent({ type: 'error', problem: replyFailed(requestId) }));
    } else {
      if (outcome === 'partial') {
        out.write(encodeChatEvent({ type: 'notice', notice: 'partial' }));
      }
      out.write(encodeChatEvent({ type: 'done', usage }));
    }
    out.end();
  }
  logger.info('Chat message answered', { outcome, ms: Date.now() - started, ...usage });
}

function replyFailed(requestId: string) {
  const { body } = problem(500, 'The answer stopped', {
    detail: 'Something went wrong while answering. Please send your message again.',
    code: 'chat-failed',
    requestId,
  });
  return JSON.parse(body);
}

function errorName(error: unknown): string {
  return error instanceof Error ? error.name : typeof error;
}

let deps: ChatDeps | undefined;

export const handler = awslambda.streamifyResponse(
  async (event: APIGatewayProxyEvent, stream, context: Context) => {
    logger.addContext(context);
    setRequestKeys({ apiRequestId: event.requestContext.requestId });
    deps ??= defaultDeps();
    await answer(event, (head) => awslambda.HttpResponseStream.from(stream, { ...head }), deps);
  },
);

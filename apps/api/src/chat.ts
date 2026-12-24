import { once } from 'node:events';
import type { Writable } from 'node:stream';
import { KMSClient } from '@aws-sdk/client-kms';
import {
  AccountRepository,
  type AiKey,
  AiKeyRepository,
  type CallCount,
  countDayCall,
  countMinuteCall,
  decryptAiKey,
  documentClient,
  recordAiUsage,
  ssmCrawlLimits,
} from '@jobdeputy/db';
import { type ChatFailure, recordTaskMetrics, runChat } from '@jobdeputy/llm';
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
import { catalogSearchFromEnv, skillContextFrom } from './app-reads.js';
import { type ChatKeyProblem, chatFailureProblem, chatKeyProblem } from './chat-problems.js';
import {
  chatModel,
  findChatKey,
  modelReply,
  type ReplyEvent,
  type ReplyRunner,
} from './chat-reply.js';
import { costPausedProblem } from './cost-mode.js';
import * as crawls from './crawls.js';
import * as documents from './documents.js';
import * as jobs from './jobs.js';
import * as profile from './profile.js';
import * as tailoring from './tailoring.js';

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
/**
 * The last of that time: the reply is told to stop this long before the end, and what it still says
 * then (its token counts, that it is partial) is read until the end.
 */
export const CHAT_HAND_OVER_MS = 1_000;

/** What a person's messages are counted under in `usage`, where an assistant's calls have its grant. */
const CHAT_COUNTER = 'chat';

export interface ChatDeps {
  limits: () => Promise<Pick<CrawlLimitsConfig, 'costMode' | 'chatMessagesPerDay'>>;
  /** Counts one message in the person's minute, unless it is full. */
  countMinute: (userId: string, at: Date) => Promise<CallCount>;
  /** The same for their UTC day. */
  countDay: (userId: string, perDay: number, at: Date) => Promise<CallCount>;
  /** The person's own key to answer with, still encrypted, or why there is none. */
  findKey: (userId: string) => Promise<{ key: AiKey } | ChatKeyProblem>;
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
    AI_KEYS_TABLE_NAME,
    PREFERENCES_TABLE_NAME,
    ALLOW_TEST_AI_PROVIDER,
    CRAWL_LIMITS_PARAMETER,
    CHAT_CLIENT_IDS,
    CHAT_ORIGIN,
  } = process.env;
  if (
    !USAGE_TABLE_NAME ||
    !USERS_TABLE_NAME ||
    !AI_KEYS_TABLE_NAME ||
    !PREFERENCES_TABLE_NAME ||
    !CRAWL_LIMITS_PARAMETER ||
    !CHAT_CLIENT_IDS ||
    !CHAT_ORIGIN
  ) {
    throw new Error(
      'USAGE_TABLE_NAME, USERS_TABLE_NAME, AI_KEYS_TABLE_NAME, PREFERENCES_TABLE_NAME, CRAWL_LIMITS_PARAMETER, CHAT_CLIENT_IDS and CHAT_ORIGIN must be set',
    );
  }
  const client = documentClient();
  const account = new AccountRepository(client, USERS_TABLE_NAME);
  const keys = new AiKeyRepository(client, {
    aiKeys: AI_KEYS_TABLE_NAME,
    usage: USAGE_TABLE_NAME,
    preferences: PREFERENCES_TABLE_NAME,
  });
  const kms = new KMSClient({});
  // Without its mark of the day's visit (`SEEN`), the one write a read route makes: the web app the
  // chat is in has made it, and this function may not.
  const { seen: _visits, ...profileDeps } = profile.defaultDeps();
  const jobsDeps = jobs.defaultDeps();
  const documentsDeps = documents.defaultDeps();
  const crawlsDeps = crawls.defaultDeps();
  const tailoringDeps = tailoring.defaultDeps();
  const call = (userId: string, at: Date) => ({ userId, grantId: CHAT_COUNTER, at });
  const now = () => new Date();
  return {
    limits: ssmCrawlLimits(CRAWL_LIMITS_PARAMETER),
    countMinute: (userId, at) =>
      countMinuteCall(client, USAGE_TABLE_NAME, call(userId, at), CHAT_MESSAGES_PER_MINUTE),
    countDay: (userId, perDay, at) =>
      countDayCall(client, USAGE_TABLE_NAME, call(userId, at), perDay),
    findKey: (userId) => findChatKey(userId, keys, ALLOW_TEST_AI_PROVIDER === 'true'),
    isBeingDeleted: (userId) => account.isBeingDeleted(userId),
    reply: modelReply({
      model: (key) => chatModel(key, (saved) => decryptAiKey(kms, saved)),
      tools: {
        apis: {
          profile: (event) => profile.route(event, profileDeps),
          jobs: (event) => jobs.route(event, jobsDeps),
          documents: (event) => documents.route(event, documentsDeps),
          crawls: (event) => crawls.route(event, crawlsDeps),
          tailoring: (event) => tailoring.route(event, tailoringDeps),
        },
        ...catalogSearchFromEnv(),
        skillContext: skillContextFrom(profileDeps),
        site: CHAT_ORIGIN,
        now: Date.now,
        logger,
      },
      run: runChat,
      recordMetrics: recordTaskMetrics,
      recordUsage: (userId, at, record) =>
        recordAiUsage(client, USAGE_TABLE_NAME, userId, at, record),
      now,
      logger,
    }),
    clientIds: CHAT_CLIENT_IDS.split(','),
    origin: CHAT_ORIGIN,
    now,
  };
}

type Accepted = {
  userId: string;
  claims: Record<string, unknown>;
  key: AiKey;
  request: ChatRequest;
};

/**
 * Everything before the reply: who asks, what they sent, their key, and the counts. A refusal, or
 * the message. One refused for its key counts in the minute, not in the day: nothing ran for it.
 */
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
  const perDay = limits.chatMessagesPerDay;
  const minute = await deps.countMinute(userId, at);
  if (!minute.ok) return { refused: tooManyMessages(minute, perDay, at, requestId) };
  const found = await deps.findKey(userId);
  if (!('key' in found)) return { refused: chatKeyProblem(found, requestId) };
  const day = await deps.countDay(userId, perDay, at);
  if (!day.ok) return { refused: tooManyMessages(day, perDay, at, requestId) };
  return { userId, claims, key: found.key, request: input.data };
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
    out.on('close', () => clock.stop());
    return out;
  };

  try {
    let accepted: { refused: HttpResponse } | Accepted | typeof STOPPED;
    try {
      accepted = await clock.untilStopped(accept(event, deps));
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
    clock.end();
  }
}

/** Sends the reply's events as they come, then how it ended: `done`, or an `error`. */
async function streamReply(
  out: Writable,
  { userId, claims, key, request }: Accepted,
  reply: ReplyRunner,
  clock: Clock,
  requestId: string,
): Promise<void> {
  const started = Date.now();
  let usage: ChatUsage = { inputTokens: 0, outputTokens: 0 };
  let saidPartial = false;
  let failure: ChatFailure | 'failed' | undefined;
  const send = async (event: ChatEvent) => {
    if (out.destroyed) return;
    // A slow reader is waited for, no longer than the message's time.
    // One that breaks off meanwhile stops the clock, and the reply still hands over its counts.
    if (!out.write(encodeChatEvent(event))) {
      await clock.untilStopped(once(out, 'drain').catch(() => {}));
    }
  };
  const { message, conversation, olderDropped } = request;
  let events: AsyncIterator<ReplyEvent> | undefined;
  try {
    if (olderDropped) await send({ type: 'notice', notice: 'older_dropped' });
    const { signal } = clock;
    const asked = { userId, key, claims, requestId, message, conversation, signal };
    events = reply(asked)[Symbol.asyncIterator]();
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
      if (event.type === 'usage') usage = event.usage;
      else if (event.type === 'error') failure = event.reason;
      else {
        if (event.type === 'notice' && event.notice === 'partial') saidPartial = true;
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
      // Its name alone: a provider's error can quote the message.
      logger.error('Chat reply failed', { error: errorName(error) });
    }
  }
  clock.stop();
  // Not waited for: a reply that never ends must not hold the function.
  events?.return?.()?.catch(() => {});
  if (!out.destroyed) {
    out.write(
      encodeChatEvent(
        failure
          ? { type: 'error', problem: replyFailed(failure, requestId) }
          : { type: 'done', usage },
      ),
    );
    out.end();
  }
  const outcome = failure ? 'failed' : saidPartial ? 'partial' : 'done';
  logger.info('Chat message answered', {
    outcome,
    ...(failure ? { reason: failure } : {}),
    ms: Date.now() - started,
    ...usage,
  });
}

/** `failed`: ours, not the provider's. */
function replyFailed(reason: ChatFailure | 'failed', requestId: string) {
  const { body } =
    reason === 'failed'
      ? problem(500, 'The answer stopped', {
          detail: 'Something went wrong while answering. Please send your message again.',
          code: 'chat-failed',
          requestId,
        })
      : chatFailureProblem(reason, requestId);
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

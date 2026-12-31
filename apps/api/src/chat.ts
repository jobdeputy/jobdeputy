import { KMSClient } from '@aws-sdk/client-kms';
import {
  AccountRepository,
  AiKeyRepository,
  type CallCount,
  countDayCall,
  countMinuteCall,
  decryptAiKey,
  documentClient,
  JobRepository,
  recordAiUsage,
  ssmCrawlLimits,
} from '@jobdeputy/db';
import { type ChatFailure, recordTaskMetrics, runChat, stubPracticeSource } from '@jobdeputy/llm';
import { createLogger, type HttpResponse, problem, setRequestKeys } from '@jobdeputy/shared';
import {
  CHAT_MESSAGES_PATH,
  CHAT_MESSAGES_PER_MINUTE,
  type ChatRequest,
  chatRequest,
} from '@jobdeputy/shared/chat';
import { PRACTICE_PATH, PRACTICE_STEPS_PER_MINUTE } from '@jobdeputy/shared/practice';
import type { APIGatewayProxyEvent, Context } from 'aws-lambda';
import {
  type Accepted,
  type AnswerDeps,
  type AnswerKind,
  answerStream,
  type Open,
} from './answer-stream.js';
import { catalogSearchFromEnv, skillContextFrom } from './app-reads.js';
import { chatFailureProblem, chatKeyProblem } from './chat-problems.js';
import {
  chatModel,
  findChatKey,
  modelReply,
  type ReplyEvent,
  type ReplyRunner,
} from './chat-reply.js';
import * as crawls from './crawls.js';
import * as documents from './documents.js';
import * as jobs from './jobs.js';
import { answerPractice, type PracticeDeps } from './practice.js';
import * as profile from './profile.js';
import * as tailoring from './tailoring.js';

const logger = createLogger('api-chat');

/**
 * #857 (decision 0036): `POST /chat/messages`, one message of the in-app chat, its answer streamed
 * (docs/flows/chat.md). Never logged or stored: the message, the conversation, the reply.
 */

/** What a person's messages are counted under in `usage`, where an assistant's calls have its grant. */
const CHAT_COUNTER = 'chat';
/** #1213: interview practice has counts of its own, so neither uses up the other. */
const PRACTICE_COUNTER = 'practice';

export interface ChatDeps extends AnswerDeps {
  reply: ReplyRunner;
}

function defaultDeps(): { chat: ChatDeps; practice: PracticeDeps } {
  const {
    USAGE_TABLE_NAME,
    USERS_TABLE_NAME,
    AI_KEYS_TABLE_NAME,
    PREFERENCES_TABLE_NAME,
    JOBS_TABLE_NAME,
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
    !JOBS_TABLE_NAME ||
    !CRAWL_LIMITS_PARAMETER ||
    !CHAT_CLIENT_IDS ||
    !CHAT_ORIGIN
  ) {
    throw new Error(
      'USAGE_TABLE_NAME, USERS_TABLE_NAME, AI_KEYS_TABLE_NAME, PREFERENCES_TABLE_NAME, JOBS_TABLE_NAME, CRAWL_LIMITS_PARAMETER, CHAT_CLIENT_IDS and CHAT_ORIGIN must be set',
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
  const now = () => new Date();
  const counts = (
    grantId: string,
    perMinute: number,
  ): Pick<AnswerDeps, 'countMinute' | 'countDay'> => ({
    countMinute: (userId, at) =>
      countMinuteCall(client, USAGE_TABLE_NAME, { userId, grantId, at }, perMinute),
    countDay: (userId, perDay, at) =>
      countDayCall(client, USAGE_TABLE_NAME, { userId, grantId, at }, perDay),
  });
  const allowTestProvider = ALLOW_TEST_AI_PROVIDER === 'true';
  const shared = {
    limits: ssmCrawlLimits(CRAWL_LIMITS_PARAMETER),
    isBeingDeleted: (userId: string) => account.isBeingDeleted(userId),
    clientIds: CHAT_CLIENT_IDS.split(','),
    origin: CHAT_ORIGIN,
    now,
  };
  const recorded: Pick<PracticeDeps, 'recordMetrics' | 'recordUsage' | 'logger'> = {
    recordMetrics: recordTaskMetrics,
    recordUsage: (userId, at, record) =>
      recordAiUsage(client, USAGE_TABLE_NAME, userId, at, record),
    logger,
  };
  const practice: PracticeDeps = {
    ...shared,
    ...counts(PRACTICE_COUNTER, PRACTICE_STEPS_PER_MINUTE),
    ...recorded,
    findKey: (userId) => findChatKey(userId, keys, allowTestProvider, 'practiceConsentAt'),
    jobs: new JobRepository(client, JOBS_TABLE_NAME),
    documents: documentsDeps.repo,
    profiles: profileDeps.profiles,
    readJson: documentsDeps.readJson,
    model: (key, step) =>
      chatModel(
        key,
        (saved) => decryptAiKey(kms, saved),
        (modelId) => stubPracticeSource(modelId, step),
      ),
    run: runChat,
  };
  const chat: ChatDeps = {
    ...shared,
    ...counts(CHAT_COUNTER, CHAT_MESSAGES_PER_MINUTE),
    findKey: (userId) => findChatKey(userId, keys, allowTestProvider),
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
      ...recorded,
      now,
    }),
  };
  return { chat, practice };
}

/** 429 with when more can be sent. */
function tooManyMessages(
  count: Extract<CallCount, { ok: false }>,
  perDay: number,
  seconds: number,
  requestId: string,
): HttpResponse {
  return count.limit === 'calls_per_day'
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
}

/** The chat's own part of an answer (`answerStream`). */
const chatKind = (
  reply: ReplyRunner,
): AnswerKind<ChatRequest, Accepted<ChatRequest>, ReplyEvent, ChatFailure> => ({
  name: 'Chat message',
  path: CHAT_MESSAGES_PATH,
  schema: chatRequest,
  perDay: (limits) => limits.chatMessagesPerDay,
  keyProblem: chatKeyProblem,
  tooMany: tooManyMessages,
  ready: async (accepted) => ({ ready: accepted }),
  reply: async function* ({ request, ...asked }, signal) {
    const { message, conversation, olderDropped } = request;
    if (olderDropped) yield { type: 'notice', notice: 'older_dropped' };
    yield* reply({ ...asked, message, conversation, signal });
  },
  failureProblem: (reason, requestId) =>
    reason === 'failed'
      ? problem(500, 'The answer stopped', {
          detail: 'Something went wrong while answering. Please send your message again.',
          code: 'chat-failed',
          requestId,
        })
      : chatFailureProblem(reason, requestId),
});

/** Answers one message on the stream `open` gives, by `CHAT_TIME_LIMIT_MS` at the latest. */
export const answer = (event: APIGatewayProxyEvent, open: Open, deps: ChatDeps): Promise<void> =>
  answerStream(event, open, deps, chatKind(deps.reply));

let deps: ReturnType<typeof defaultDeps> | undefined;

/** The route of `PRACTICE_PATH` in this API, whose stage is `/chat`. */
const PRACTICE_RESOURCE = PRACTICE_PATH.slice(PRACTICE_PATH.lastIndexOf('/'));

export const handler = awslambda.streamifyResponse(
  async (event: APIGatewayProxyEvent, stream, context: Context) => {
    logger.addContext(context);
    setRequestKeys({ apiRequestId: event.requestContext.requestId });
    deps ??= defaultDeps();
    const open: Open = (head) => awslambda.HttpResponseStream.from(stream, { ...head });
    if (event.resource === PRACTICE_RESOURCE) await answerPractice(event, open, deps.practice);
    else await answer(event, open, deps.chat);
  },
);

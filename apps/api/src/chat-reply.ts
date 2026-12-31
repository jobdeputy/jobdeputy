import type { AiKey, AiKeyRepository, AiUsageRecord } from '@jobdeputy/db';
import {
  type ChatFailure,
  type ChatResult,
  chatSystemPrompt,
  type ModelSource,
  type recordTaskMetrics,
  resolveModel,
  type runChat,
  stubChatSource,
} from '@jobdeputy/llm';
import { aiProvider, type createLogger } from '@jobdeputy/shared';
import type { ChatEvent, ChatTurn, ChatUsage } from '@jobdeputy/shared/chat';
import type { ChatKeyProblem } from './chat-problems.js';
import { type ChatCaller, type ChatToolDeps, chatTools, type ToolEvent } from './chat-tools.js';

/** What a reply may say. `usage` is the count so far; an `error` ends the answer. */
export type ReplyEvent =
  | Extract<ChatEvent, { type: 'text' }>
  | ToolEvent
  | { type: 'notice'; notice: 'partial' | 'cut_short' }
  | { type: 'usage'; usage: ChatUsage }
  | { type: 'error'; reason: ChatFailure };

export interface ReplyRequest extends ChatCaller {
  userId: string;
  /** The person's own key, still encrypted (`findChatKey`). */
  key: AiKey;
  message: string;
  conversation: ChatTurn[];
  /** Aborted when the message's time is up or the stream broke: stop all work, then say the rest. */
  signal: AbortSignal;
}

/** Writes the reply to one message, already checked and counted. */
export type ReplyRunner = (request: ReplyRequest) => AsyncIterable<ReplyEvent>;

/**
 * The key a chat answers with: the one the person chose for AI work (0036: the chat never uses
 * JobDeputy's own model, nor another key than the one chosen), once they agreed to the chat using
 * it. Read before anything runs.
 */
export async function findChatKey(
  userId: string,
  keys: Pick<AiKeyRepository, 'get' | 'getSettings'>,
  allowTestProvider: boolean,
  /** #1213: interview practice asks for an agreement of its own. */
  agreement: 'chatConsentAt' | 'practiceConsentAt' = 'chatConsentAt',
): Promise<{ key: AiKey } | ChatKeyProblem> {
  const provider = aiProvider((await keys.getSettings(userId))?.defaultSource, allowTestProvider);
  const key = provider && (await keys.get(userId, provider));
  if (!key) return { why: 'none' };
  // Last: a key that can't answer needs the person in Settings whatever they agree to.
  if (key.status === 'valid') return key[agreement] ? { key } : { why: 'no-agreement' };
  if (key.status === 'checking') return { why: 'checking' };
  return { why: 'invalid', ...(key.reason ? { reason: key.reason } : {}) };
}

/** The model behind the key. `decrypt` runs only for a real provider, just before its first call. */
export async function chatModel(
  key: AiKey,
  decrypt: (key: AiKey) => Promise<string>,
  /** What the pretend provider answers: the chat's, unless another is given. */
  stub: (modelId: string) => ModelSource = stubChatSource,
): Promise<ModelSource> {
  const { provider, modelId } = key;
  // Dev stacks only: `findChatKey` finds no such key elsewhere.
  if (provider === 'stub') return stub(modelId);
  return resolveModel({ source: 'own', provider, modelId, apiKey: await decrypt(key) });
}

export interface ChatReplyDeps {
  model: (key: AiKey) => Promise<ModelSource>;
  tools: ChatToolDeps;
  run: typeof runChat;
  recordMetrics: typeof recordTaskMetrics;
  /** Adds to the person's token use of the month (0009), as every run on their key does. */
  recordUsage: (userId: string, at: Date, record: AiUsageRecord) => Promise<void>;
  now: () => Date;
  logger: Pick<ReturnType<typeof createLogger>, 'error'>;
}

/**
 * The reply by the person's own model, with the chat's tools (`runChat`). What a tool gives the
 * browser (job addresses, a suggested change) goes out before the model says anything about it.
 */
export function modelReply(deps: ChatReplyDeps): ReplyRunner {
  return async function* ({ userId, key, message, conversation, signal, claims, requestId }) {
    const source = await deps.model(key);
    const at = deps.now();
    const fromTools: ToolEvent[] = [];
    const events = deps.run(
      {
        system: chatSystemPrompt({ today: at.toISOString().slice(0, 10) }),
        conversation,
        message,
        tools: chatTools({ claims, requestId }, deps.tools, (event) => fromTools.push(event)),
        signal,
      },
      source,
    );
    for await (const event of events) {
      yield* fromTools.splice(0);
      if (event.type === 'text' || event.type === 'notice') yield event;
      else if (event.type === 'usage') yield { type: 'usage', usage: tokens(event.usage) };
      else {
        const { result } = event;
        deps.recordMetrics(result);
        yield { type: 'usage', usage: tokens(result.usage) };
        if (event.type === 'error') yield { type: 'error', reason: event.reason };
        await countTokens(userId, at, result, deps);
      }
    }
  };
}

export const tokens = ({ inputTokens, outputTokens }: ChatUsage): ChatUsage => ({
  inputTokens,
  outputTokens,
});

/** Never fails the answer, which the person already has: a count that can't be written is logged. */
export async function countTokens(
  userId: string,
  at: Date,
  result: ChatResult,
  deps: Pick<ChatReplyDeps, 'recordUsage' | 'logger'>,
) {
  const { keySource, provider, modelId, task } = result;
  const { calls, inputTokens, outputTokens } = result.usage;
  // A request the provider refused used nothing.
  if (inputTokens + outputTokens === 0) return;
  try {
    await deps.recordUsage(userId, at, {
      ...{ keySource, provider, modelId, task },
      ...{ calls, inputTokens, outputTokens },
      runs: 1,
    });
  } catch (error) {
    deps.logger.error('Chat tokens not counted', {
      error: error instanceof Error ? error.name : typeof error,
    });
  }
}

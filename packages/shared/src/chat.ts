import { z } from 'zod';

/**
 * #857 (decision 0036): the in-app chat's contract, shared by its function and the web app
 * (docs/flows/chat.md). The web app sends a message with the conversation so far, which only the
 * browser keeps, and reads the answer as a stream of server-sent events.
 */

/**
 * `POST` here, under the API's own address. The chat has a REST API of its own (only those stream),
 * reached under `/chat`: no route of the HTTP API may start with it.
 */
export const CHAT_BASE_PATH = 'chat';
export const CHAT_MESSAGES_PATH = `/${CHAT_BASE_PATH}/messages`;

/** What the web app may read of an answer beside its body: when to try again, and the request's ID. */
export const CHAT_EXPOSED_HEADERS: readonly string[] = ['retry-after', 'x-amzn-requestid'];

export const CHAT_MESSAGE_MAX_CHARS = 2_000;
/** What is read of the conversation: its last exchanges (a person's turn and its answer). */
export const CHAT_MAX_EXCHANGES = 10;
/** Of the exchanges that are read, together. */
export const CHAT_CONVERSATION_MAX_CHARS = 24_000;
/** The turns a request may carry at all. The browser needs to send only the last exchanges. */
export const CHAT_MAX_TURNS = 200;

export const CHAT_MESSAGES_PER_MINUTE = 5;
/** The admin's `chatMessagesPerDay` (crawl limits) where it isn't set, for every tier. */
export const DEFAULT_CHAT_MESSAGES_PER_DAY = 50;
export const LOW_COST_CHAT_MESSAGES_PER_DAY = 10;

/**
 * One turn, text only. It comes from the browser, so it is untrusted: a role other than these two
 * (`system`, `tool`) and any other field (a tool call, a permission) is refused.
 */
const chatTurn = z.strictObject({
  role: z.enum(['user', 'assistant']),
  text: z.string().min(1),
});
export type ChatTurn = z.infer<typeof chatTurn>;

/** The last `CHAT_MAX_EXCHANGES` exchanges; each starts at a person's turn. */
function lastExchanges(turns: ChatTurn[]): ChatTurn[] {
  const starts = turns.flatMap((turn, i) => (turn.role === 'user' ? [i] : []));
  return turns.slice(starts.at(-CHAT_MAX_EXCHANGES) ?? 0);
}

/**
 * The body of `POST /chat/messages`. Past a limit it is refused, never cut, but for exchanges older
 * than the last ten: those are dropped, and `olderDropped` says so.
 */
export const chatRequest = z
  .strictObject({
    message: z
      .string()
      .trim()
      .min(1, 'Write a message first.')
      .max(
        CHAT_MESSAGE_MAX_CHARS,
        `A message can be at most ${CHAT_MESSAGE_MAX_CHARS} characters.`,
      ),
    conversation: z
      .array(chatTurn)
      .max(CHAT_MAX_TURNS, `Send at most ${CHAT_MAX_TURNS} turns of the conversation.`)
      .refine(
        (turns) => turns.every((turn, i) => turn.role === 'user' || turns[i - 1]?.role === 'user'),
        'Each answer must follow a message.',
      )
      .default([]),
  })
  .transform(({ message, conversation }, ctx) => {
    const kept = lastExchanges(conversation);
    if (kept.reduce((sum, turn) => sum + turn.text.length, 0) > CHAT_CONVERSATION_MAX_CHARS) {
      ctx.addIssue({
        code: 'custom',
        path: ['conversation'],
        message: `The last ${CHAT_MAX_EXCHANGES} exchanges can be at most ${CHAT_CONVERSATION_MAX_CHARS} characters. Send fewer of them.`,
      });
      return z.NEVER;
    }
    return { message, conversation: kept, olderDropped: kept.length < conversation.length };
  });
export type ChatRequest = z.output<typeof chatRequest>;

/** What the web app says beside an answer. */
export const CHAT_NOTICES = [
  /** Exchanges older than the last ten were not read. */
  'older_dropped',
  /** The answer stopped early (time, tokens or model calls): the best so far. */
  'partial',
  /** The model reached its longest answer. */
  'cut_short',
] as const;

export const chatUsage = z.object({
  inputTokens: z.number().int().min(0),
  outputTokens: z.number().int().min(0),
});
export type ChatUsage = z.infer<typeof chatUsage>;

/** One event of the answer. The last is always `done` or `error`; a stream without one was cut. */
export const chatEvent = z.discriminatedUnion('type', [
  z.object({ type: z.literal('text'), text: z.string() }),
  z.object({ type: z.literal('notice'), notice: z.enum(CHAT_NOTICES) }),
  z.object({
    type: z.literal('error'),
    /** As the API's problem answers (`problem` in http.ts). */
    problem: z.looseObject({
      title: z.string(),
      status: z.number(),
      detail: z.string().optional(),
      code: z.string().optional(),
      requestId: z.string().optional(),
    }),
  }),
  z.object({ type: z.literal('done'), usage: chatUsage }),
]);
export type ChatEvent = z.infer<typeof chatEvent>;

/** The event as sent: one `data:` line (JSON has no line breaks of its own), then an empty one. */
export function encodeChatEvent(event: ChatEvent): string {
  return `data: ${JSON.stringify(event)}\n\n`;
}

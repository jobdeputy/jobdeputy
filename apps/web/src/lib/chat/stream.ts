import { type ChatEvent, type ChatTurn, chatEvent } from '@jobdeputy/shared/chat';
import { DEFAULT_RETRY_AFTER_SECONDS } from '@/lib/api/client.ts';
import type { ChatProblem } from './conversation.ts';

/**
 * #857: one message to the in-app chat and its answer, read as it arrives (docs/flows/chat.md). The
 * browser's `EventSource` can't send a `POST`, so the stream is read here. Every way it can go wrong
 * is a `ChatFailed` with the endpoint's `code`, or one of these where it gave none:
 *
 * - `signed-out`: no session, or API Gateway refused the token (a bare 401 or 403);
 * - `account-deleted`, `invalid`, `offline`, `unknown`;
 * - `cut-off`: the answer ended without saying so.
 */
export class ChatFailed extends Error {
  constructor(readonly problem: ChatProblem) {
    super(problem.code);
    this.name = 'ChatFailed';
  }
}

/** The address, and how requests are made (the test build has its own). */
export interface ChatEndpoint {
  url: string;
  fetch: typeof fetch;
}

/** Sends `message` and gives each event of its answer; ends after `done`, else throws `ChatFailed`. */
export function sendMessage(
  endpoint: ChatEndpoint,
  { message, conversation, ...rest }: Asking & { message: string; conversation: ChatTurn[] },
): AsyncGenerator<ChatEvent> {
  return readAnswer(endpoint, {
    ...rest,
    body: { message, conversation },
    read: chatEventOf,
    minuteLimit: 'chat-minute-limit',
  });
}

interface Asking {
  accessToken: () => Promise<string | null>;
  signal: AbortSignal;
  now?: () => number;
}

const chatEventOf = (value: unknown) => chatEvent.safeParse(value).data;

/** What every answer's events have: `error` or `done` is the last. */
type AnswerEvent = { type: string } | { type: 'error'; problem: { code?: string | undefined } };

/**
 * Sends `body` and gives each event of its answer, as `read` checks it; ends after `done`, else
 * throws `ChatFailed`. The chat's, and interview practice's (#1213), which answers the same way.
 */
export async function* readAnswer<E extends AnswerEvent>(
  { url, fetch: request }: ChatEndpoint,
  {
    accessToken,
    body,
    read,
    minuteLimit,
    signal,
    now = Date.now,
  }: Asking & {
    body: unknown;
    read: (value: unknown) => E | undefined;
    /** What API Gateway's own throttle is called: it gives no `code`. */
    minuteLimit: string;
  },
): AsyncGenerator<E> {
  let response: Response;
  try {
    const token = await accessToken();
    signal.throwIfAborted();
    if (!token) throw new ChatFailed({ code: 'signed-out' });
    response = await request(url, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal,
    });
  } catch (error) {
    signal.throwIfAborted();
    throw error instanceof ChatFailed ? error : new ChatFailed({ code: 'offline' });
  }
  if (!response.ok) throw new ChatFailed(await refusal(response, now(), minuteLimit));
  if (!response.body) throw new ChatFailed({ code: 'cut-off' });
  try {
    for await (const event of readEvents(response.body, read)) {
      if ('problem' in event) {
        throw new ChatFailed({ code: event.problem.code ?? 'unknown' });
      }
      yield event;
      if (event.type === 'done') return;
    }
  } catch (error) {
    signal.throwIfAborted();
    // The connection dropped under the answer.
    throw error instanceof ChatFailed ? error : new ChatFailed({ code: 'cut-off' });
  }
  throw new ChatFailed({ code: 'cut-off' });
}

/**
 * The events of a stream, whole ones only, however its bytes were cut on the way (inside a letter,
 * a line or the gap between two). One that doesn't read, or of a kind not known here, is passed over.
 */
export async function* readEvents<E = ChatEvent>(
  body: ReadableStream<Uint8Array<ArrayBuffer>>,
  read: (value: unknown) => E | undefined = chatEventOf as (value: unknown) => E | undefined,
): AsyncGenerator<E> {
  // A reader, not `for await`: Safari's streams can't be iterated.
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let rest = '';
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return;
      rest += decoder.decode(value, { stream: true });
      const whole = rest.split('\n\n');
      rest = whole.pop() ?? '';
      for (const each of whole) {
        const event = eventOf(each, read);
        if (event) yield event;
      }
    }
  } finally {
    // Left early (Stop, an error): the rest is not wanted.
    reader.cancel().catch(() => undefined);
  }
}

function eventOf<E>(text: string, read: (value: unknown) => E | undefined): E | undefined {
  if (!text.startsWith('data:')) return undefined;
  try {
    return read(JSON.parse(text.slice('data:'.length)));
  } catch {
    return undefined;
  }
}

/** Why the message was refused: the problem's own code, or what the bare status means. */
async function refusal(response: Response, now: number, minuteLimit: string): Promise<ChatProblem> {
  const body = (await response.json().catch(() => null)) as {
    code?: unknown;
    resetAt?: unknown;
    retryAfter?: unknown;
  } | null;
  const at = (seconds: number) => new Date(now + seconds * 1000).toISOString();
  const until =
    typeof body?.resetAt === 'string' && !Number.isNaN(Date.parse(body.resetAt))
      ? body.resetAt
      : typeof body?.retryAfter === 'number'
        ? at(body.retryAfter)
        : undefined;
  if (typeof body?.code === 'string') return { code: body.code, ...(until ? { until } : {}) };
  switch (response.status) {
    case 400:
      return { code: 'invalid' };
    // API Gateway's own, with no problem of ours: no token, an old one, or a forged one.
    case 401:
    case 403:
      return { code: 'signed-out' };
    case 410:
      return { code: 'account-deleted' };
    // Its throttle, everyone together: a moment is enough.
    case 429:
      return { code: minuteLimit, until: at(DEFAULT_RETRY_AFTER_SECONDS) };
    default:
      return { code: 'unknown' };
  }
}

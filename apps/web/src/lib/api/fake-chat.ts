import { type ChatEvent, chatRequest, encodeChatEvent } from '@jobdeputy/shared/chat';
import type { ChatEndpoint } from '../chat/stream.ts';
import type { AiKey, AiSettings } from './ai.ts';
import type { ApiClient } from './client.ts';

/**
 * #857: the test build's in-app chat, beside its API (`fake.ts`): the same contract and refusals as
 * apps/api/src/chat.ts, and a canned answer in several parts. Two switches in the tab's storage
 * (screenshots, e2e): whether the site has the chat at all, as `/config.json` says it (off, as in
 * prod, unless set), and how the next answers go (`FakeAnswer`).
 */
const ON_KEY = 'jobdeputy.fake-chat.on';
const ANSWER_KEY = 'jobdeputy.fake-chat.answer';

export const fakeChatOn = () => globalThis.sessionStorage?.getItem(ON_KEY) === '1';

/**
 * How an answer goes: whole when unset. `slow` holds after its first parts until it is stopped;
 * `cut-off` ends without its end; `signed-out` is API Gateway's own 401; `thinking` says nothing;
 * a notice's name comes with that notice; anything else is a problem's `code`: a refusal's before
 * the answer, a provider's in the middle of it.
 */
export type FakeAnswer =
  | 'slow'
  | 'cut-off'
  | 'signed-out'
  | 'thinking'
  | 'partial'
  | 'cut_short'
  | (string & {});

const REFUSALS: Readonly<Record<string, number>> = {
  'chat-needs-own-key': 422,
  'chat-key-checking': 422,
  'chat-key-invalid': 422,
  'chat-needs-agreement': 422,
  'chat-minute-limit': 429,
  'chat-daily-limit': 429,
  'cost-paused': 429,
};

/** The canned answer: a list, bold, and a link to one of the app's own pages. */
export const fakeAnswerParts = (origin: string): string[] => [
  'Two jobs fit you best',
  ' today:\n\n1. **Senior Backend',
  ' Engineer** at Acme: you have 5 of its 6 main skills.\n',
  '2. **Platform Engineer** at Globex: it asks for Kubernetes, which isn’t on your profile.\n\n',
  `Both are open to applications. See them in ${origin}/mat`,
  'ches.',
];

export function createFakeChat({
  api,
  delay = 120,
  answer = () => globalThis.sessionStorage?.getItem(ANSWER_KEY) ?? null,
  now = Date.now,
}: {
  /** The API's fake: the person's key and its agreement are there. */
  api: ApiClient;
  /** Between two parts of an answer. */
  delay?: number;
  answer?: () => FakeAnswer | null;
  now?: () => number;
}): ChatEndpoint {
  const refuse = (code: string, status = REFUSALS[code] ?? 500) => {
    const more =
      code === 'chat-minute-limit'
        ? { retryAfter: 30 }
        : code === 'chat-daily-limit'
          ? { resetAt: new Date(Math.ceil((now() + 1) / 86_400_000) * 86_400_000).toISOString() }
          : {};
    return Response.json({ title: code, status, code, ...more }, { status });
  };

  /** Why the person's key can't answer, as `findChatKey` says it. */
  async function keyProblem(): Promise<string | null> {
    const [{ keys }, { defaultSource }] = await Promise.all([
      api.request<{ keys: AiKey[] }>('GET', '/me/ai-keys'),
      api.request<AiSettings>('GET', '/me/ai-settings'),
    ]);
    const key = keys.find((each) => each.provider === defaultSource);
    if (!key) return 'chat-needs-own-key';
    if (key.status === 'checking') return 'chat-key-checking';
    if (key.status === 'invalid') return 'chat-key-invalid';
    return key.chatConsentAt ? null : 'chat-needs-agreement';
  }

  return {
    url: 'https://api.jobdeputy.example/chat/messages',
    async fetch(_url, init) {
      const signal = init?.signal ?? undefined;
      const wait = () =>
        new Promise<void>((resolve, reject) => {
          const timer = setTimeout(resolve, delay);
          signal?.addEventListener('abort', () => {
            clearTimeout(timer);
            reject(signal.reason);
          });
        });
      await wait();
      const how: string | null = answer();
      if (how === 'signed-out') return Response.json({ message: 'Unauthorized' }, { status: 401 });
      // The endpoint's own check: a request over its limits is refused here too.
      const checked = chatRequest.safeParse(JSON.parse(String(init?.body)));
      if (!checked.success)
        return Response.json({ title: 'Invalid', status: 400 }, { status: 400 });
      const problem = how && how in REFUSALS ? how : await keyProblem();
      if (problem) return refuse(problem);

      const encoder = new TextEncoder();
      const parts = fakeAnswerParts(globalThis.location?.origin ?? '');
      const text = parts.map((part): ChatEvent => ({ type: 'text', text: part }));
      const done: ChatEvent = { type: 'done', usage: { inputTokens: 900, outputTokens: 80 } };
      const events: ChatEvent[] =
        how === null
          ? [...text, done]
          : how === 'slow' || how === 'cut-off'
            ? text.slice(0, 3)
            : how === 'thinking'
              ? [{ type: 'notice', notice: 'cut_short' }, done]
              : how === 'partial' || how === 'cut_short'
                ? [...text.slice(0, 4), { type: 'notice', notice: how }, done]
                : [
                    ...text.slice(0, 3),
                    { type: 'error', problem: { title: how, status: 503, code: how } },
                  ];
      const body = new ReadableStream<Uint8Array<ArrayBuffer>>({
        async start(controller) {
          try {
            for (const event of events) {
              await wait();
              controller.enqueue(encoder.encode(encodeChatEvent(event)));
            }
            // Held until the reader leaves.
            while (how === 'slow') await wait();
            controller.close();
          } catch (error) {
            controller.error(error);
          }
        },
      });
      return new Response(body, { headers: { 'content-type': 'text/event-stream' } });
    },
  };
}

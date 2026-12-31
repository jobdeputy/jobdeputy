import { type ChatEvent, chatEvent } from '@jobdeputy/shared/chat';
import { type PracticeEvent, practiceEvent } from '@jobdeputy/shared/practice';
import { expect } from 'vitest';
import { callApi, THROTTLE_TRIES, waitFor } from './stack.js';

/** #857: talks to the deployed in-app chat, for the tests that send it a message. */

/** Where the chat is, and the web app's origin, from the stack's outputs. */
export function chatAddress(outputs: Record<string, string>): { url: string; origin: string } {
  const { ChatUrl: url = '', ChatOrigin: origin = '' } = outputs;
  expect(url).toMatch(/^https:\/\/.+\/chat\/messages$/);
  return { url, origin };
}

/** Sends a message as a browser on the web app's origin does; again while the gateway throttles. */
export async function sendChat(
  { url, origin }: { url: string; origin: string },
  token: string | undefined,
  body: unknown = { message: 'Hello' },
): Promise<Response> {
  for (let attempt = 1; ; attempt += 1) {
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        origin,
        'content-type': 'application/json',
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify(body),
    });
    // The gateway's own refusal, never the app's (a problem, which tests check).
    const throttled =
      res.status === 429 && res.headers.get('content-type') !== 'application/problem+json';
    if (!throttled || attempt >= THROTTLE_TRIES) return res;
    await res.body?.cancel();
    await new Promise((resolve) => setTimeout(resolve, 400 * attempt));
  }
}

/** Reads the answer as it comes: each event, and when it arrived. */
export const readChat = (res: Response): Promise<{ event: ChatEvent; at: number }[]> =>
  readStream(res, chatEvent.parse);

/** #1213: interview practice, a second route of the chat's API. */
export const practiceAddress = (outputs: Record<string, string>) => {
  const { url, origin } = chatAddress(outputs);
  return { url: url.replace(/messages$/, 'practice'), origin };
};
export const readPractice = async (res: Response): Promise<PracticeEvent[]> =>
  (await readStream(res, practiceEvent.parse)).map(({ event }) => event);

async function readStream<Event>(
  res: Response,
  parse: (value: unknown) => Event,
): Promise<{ event: Event; at: number }[]> {
  const events: { event: Event; at: number }[] = [];
  const decoder = new TextDecoder();
  let text = '';
  for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
    text += decoder.decode(chunk, { stream: true });
    const whole = text.split('\n\n');
    text = whole.pop() ?? '';
    for (const line of whole) {
      const event = parse(JSON.parse(line.replace(/^data: /, '')));
      events.push({ event, at: Date.now() });
    }
  }
  expect(text).toBe('');
  return events;
}

/** What an answer said, in one piece. */
export const chatText = (events: { event: ChatEvent }[]): string =>
  events.flatMap(({ event }) => (event.type === 'text' ? [event.text] : [])).join('');

/**
 * Gives the account a key of the dev-only `stub` provider and chooses it for AI work. No provider
 * is ever called: the stub's answers are in packages/llm `chat-stub.ts`. With the agreement that the
 * chat may use it, unless `chatConsent` is false.
 */
export async function useStubKey(
  api: string,
  token: string,
  { chatConsent = true }: { chatConsent?: boolean } = {},
): Promise<void> {
  const saved = await callApi(api, 'PUT', 'me/ai-keys/stub', token, {
    // Built from repeated letters, so no secret scanner mistakes it for a real key.
    apiKey: `stub-chat-${'x'.repeat(8)}-valid`,
    modelId: 'stub-model',
    consent: true,
    // Left out when not agreed, as the page left it out before the chat existed.
    ...(chatConsent ? { chatConsent } : {}),
  });
  expect(saved.status, JSON.stringify(saved.body)).toBe(202);
  await waitFor(
    async () => {
      const res = await callApi(api, 'GET', 'me/ai-keys', token);
      return res.body.keys?.[0]?.status === 'valid' ? true : undefined;
    },
    { timeoutMs: 90_000 },
  );
  const chosen = await callApi(api, 'PUT', 'me/ai-settings', token, {
    defaultSource: 'stub',
    version: 0,
  });
  expect(chosen.status, JSON.stringify(chosen.body)).toBe(200);
}

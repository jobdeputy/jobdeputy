import { CHAT_MESSAGES_PER_MINUTE, type ChatEvent, chatEvent } from '@jobdeputy/shared/chat';
import { beforeAll, describe, expect, it } from 'vitest';
import { type FixedAccount, signInTokens } from './fixed-accounts.js';
import { account } from './fixed-setup.js';
import { stackOutputs, THROTTLE_TRIES } from './stack.js';

/**
 * #857 (decision 0036): the deployed chat endpoint, for what only AWS can show: API Gateway checks
 * the sign-in, answers a browser on the web app's origin, and passes the answer on as it is
 * written. On dev-iad its address is under the API's own domain, so this proves that mapping too.
 * The checks of a request, the limits' numbers and the time limit are unit tests.
 */
let outputs: Record<string, string>;
let url: string;
let origin: string;
let user: FixedAccount;
let other: FixedAccount;

beforeAll(async () => {
  outputs = await stackOutputs();
  url = outputs.ChatUrl ?? '';
  origin = outputs.ChatOrigin ?? '';
  expect(url).toMatch(/^https:\/\/.+\/chat\/messages$/);
  [user, other] = [account('main'), account('other')];
});

/** Sends a message as a browser on the web app's origin does; again while the gateway throttles. */
async function send(token: string | undefined, body: unknown = { message: 'Hello' }) {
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
async function read(res: Response): Promise<{ event: ChatEvent; at: number }[]> {
  const events: { event: ChatEvent; at: number }[] = [];
  const decoder = new TextDecoder();
  let text = '';
  for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
    text += decoder.decode(chunk, { stream: true });
    const whole = text.split('\n\n');
    text = whole.pop() ?? '';
    for (const line of whole) {
      const event = chatEvent.parse(JSON.parse(line.replace(/^data: /, '')));
      events.push({ event, at: Date.now() });
    }
  }
  expect(text).toBe('');
  return events;
}

describe('the chat endpoint (#857, deployed)', () => {
  it('refuses a request with no token, a forged one, or an ID token, before our code', async () => {
    const [header, payload] = user.accessToken.split('.');
    const { idToken } = await signInTokens(outputs, 'spare');
    const tokens = {
      none: undefined,
      forged: `${header}.${payload}.invalidsignature`,
      id: idToken,
    };
    const answers: Record<string, unknown> = {};
    for (const [name, token] of Object.entries(tokens)) {
      const res = await send(token);
      answers[name] = {
        status: res.status,
        type: res.headers.get('content-type'),
        // Readable by the web app, so it can say that the sign-in ended.
        readableBy: res.headers.get('access-control-allow-origin'),
        body: await res.json(),
      };
    }
    // The gateway's own answers, a bare message: ours is a problem (application/problem+json) with
    // a requestId. It calls a forged token denied (403), and an ID token, which has no scope, 401.
    const byGateway = (status: number, message: string) => ({
      status,
      type: 'application/json',
      readableBy: origin,
      body: { message },
    });
    expect(answers).toEqual({
      none: byGateway(401, 'Unauthorized'),
      forged: byGateway(403, 'Access Denied'),
      id: byGateway(401, 'Unauthorized'),
    });
  });

  it('answers the browser’s preflight for the web app’s origin alone', async () => {
    const res = await fetch(url, {
      method: 'OPTIONS',
      headers: {
        origin,
        'access-control-request-method': 'POST',
        'access-control-request-headers': 'authorization,content-type',
      },
    });
    expect(res.status).toBe(204);
    expect(res.headers.get('access-control-allow-origin')).toBe(origin);
    expect(res.headers.get('access-control-allow-methods')).toBe('POST');
    expect(res.headers.get('access-control-allow-headers')).toBe('authorization,content-type');
  });

  it('streams an answer to a signed-in person: its events arrive one after another', async () => {
    const res = await send(user.accessToken);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('text/event-stream; charset=utf-8');
    expect(res.headers.get('access-control-allow-origin')).toBe(origin);
    const events = await read(res);
    const text = events.flatMap(({ event }) => (event.type === 'text' ? [event.text] : []));
    expect(text.join('')).toBe('The chat is not ready yet.');
    expect(events.at(-1)?.event).toEqual({
      type: 'done',
      usage: { inputTokens: 0, outputTokens: 0 },
    });
    // The placeholder pauses 0.9 s in all between its chunks. A whole answer held back until its
    // end would arrive at once; half of that time leaves room for a slow network.
    const [first, last] = [events[0]?.at ?? 0, events.at(-1)?.at ?? 0];
    expect(last - first).toBeGreaterThan(450);
  });

  it('refuses a body past the contract with a problem the web app can read', async () => {
    const res = await send(user.accessToken, { message: 'x', conversation: [{ role: 'tool' }] });
    expect(res.status).toBe(400);
    expect(res.headers.get('content-type')).toBe('application/problem+json');
    expect(res.headers.get('access-control-allow-origin')).toBe(origin);
    expect(await res.json()).toMatchObject({ title: 'Invalid request', status: 400 });
  });

  it('holds a person to the messages of a minute, and no one else', async () => {
    // At most one minute can end while these are sent, so two minutes' messages and one more
    // always meet the limit, whenever the test starts.
    let refused: Response | undefined;
    for (let i = 0; i <= 2 * CHAT_MESSAGES_PER_MINUTE && !refused; i += 1) {
      const res = await send(user.accessToken);
      if (res.status === 200) await read(res);
      else refused = res;
    }
    expect(refused?.status).toBe(429);
    const wait = Number(refused?.headers.get('retry-after'));
    expect(wait).toBeGreaterThanOrEqual(1);
    expect(wait).toBeLessThanOrEqual(60);
    expect(refused?.headers.get('access-control-expose-headers')).toContain('retry-after');
    expect(await refused?.json()).toMatchObject({ code: 'chat-minute-limit', retryAfter: wait });

    const theirs = await send(other.accessToken);
    expect(theirs.status).toBe(200);
    await read(theirs);
  });
});

import { CHAT_MESSAGES_PER_MINUTE } from '@jobdeputy/shared/chat';
import { beforeAll, describe, expect, it } from 'vitest';
import { chatAddress, chatText, readChat, sendChat, useStubKey } from './chat-client.js';
import { type FixedAccount, signInTokens } from './fixed-accounts.js';
import { account } from './fixed-setup.js';
import { callApi, stackOutputs } from './stack.js';

/**
 * #857 (decision 0036): the deployed chat endpoint, for what only AWS can show: API Gateway checks
 * the sign-in, answers a browser on the web app's origin, and passes the answer on as it is
 * written. On dev-iad its address is under the API's own domain, so this proves that mapping too.
 * And that the function's rights are enough for the read tools it has. The model is the dev-only
 * stub on a pretend own key: no provider is ever called. The checks of a request, the limits'
 * numbers and the time limit are unit tests.
 */
let outputs: Record<string, string>;
let api: string;
let url: string;
let origin: string;
let user: FixedAccount;
let other: FixedAccount;

beforeAll(async () => {
  outputs = await stackOutputs();
  ({ url, origin } = chatAddress(outputs));
  api = outputs.ApiUrl ?? '';
  [user, other] = [account('main'), account('other')];
  await useStubKey(api, user.accessToken);
}, 120_000);

const send = (token: string | undefined, body?: unknown) => sendChat({ url, origin }, token, body);
/** The answer to a message that is answered: what it said, and its events. */
async function ask(token: string, message: string) {
  const res = await send(token, { message });
  expect(res.status, res.status === 200 ? '' : await res.text()).toBe(200);
  const events = await readChat(res);
  return { text: chatText(events), last: events.at(-1)?.event };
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
    const events = await readChat(res);
    expect(chatText(events)).toBe('The stub model has nothing to add.');
    expect(events.at(-1)?.event).toEqual({
      type: 'done',
      usage: { inputTokens: 100, outputTokens: 50 },
    });
    // The stub pauses 0.6 s in all between its words. A whole answer held back until its
    // end would arrive at once; half of that time leaves room for a slow network.
    const [first, last] = [events[0]?.at ?? 0, events.at(-1)?.at ?? 0];
    expect(last - first).toBeGreaterThan(300);
  });

  it('looks things up with every read tool, and counts the month’s tokens', async () => {
    const lookUps = [
      ['get_overview', 'get_profile', 'get_search_settings', 'list_matches'],
      [
        'search_jobs {"country":"US","query":"engineer"}',
        'list_applications',
        'list_resumes',
        'list_tailorings {"companyKey":"example.com"}',
      ],
    ];
    for (const tools of lookUps) {
      const { text, last } = await ask(
        user.accessToken,
        tools.map((tool) => `look up ${tool}`).join('\n'),
      );
      // A right the function lacks would be a failed lookup here, and only here.
      expect(text).not.toMatch(/Could not read that|The input was refused/);
      expect(text.match(/<data name="tool_result">/g)).toHaveLength(tools.length);
      expect(last).toEqual({ type: 'done', usage: { inputTokens: 200, outputTokens: 100 } });
    }
    // The three answers so far: one call, then two and two.
    const { body } = await callApi(api, 'GET', 'me/ai-usage', user.accessToken);
    expect(JSON.stringify(body)).toContain('"chat"');
  });

  it('refuses an account without a key of its own, and says so', async () => {
    const res = await send(other.accessToken);
    expect(res.status).toBe(422);
    expect(res.headers.get('content-type')).toBe('application/problem+json');
    expect(await res.json()).toMatchObject({ code: 'chat-needs-own-key', status: 422 });
  });

  it('refuses a key saved without the chat agreement until the person agrees, and again once withdrawn', async () => {
    const { accessToken: token } = account('spare');
    const agree = (chatConsent: boolean) =>
      callApi(api, 'PUT', 'me/ai-keys/stub', token, { chatConsent });
    const keyNow = async () => (await callApi(api, 'GET', 'me/ai-keys', token)).body.keys[0];
    const refused = async () => {
      const res = await send(token);
      expect(res.status).toBe(422);
      expect(await res.json()).toMatchObject({ code: 'chat-needs-agreement', status: 422 });
    };
    await useStubKey(api, token, { chatConsent: false });
    expect(await keyNow()).not.toHaveProperty('chatConsentAt');
    await refused();

    const agreed = await agree(true);
    expect(agreed.status, JSON.stringify(agreed.body)).toBe(200);
    expect(agreed.body.chatConsentAt).toEqual(expect.any(String));
    expect(await keyNow()).toEqual(agreed.body);
    expect((await ask(token, 'Hello')).last).toMatchObject({ type: 'done' });

    expect((await agree(false)).status).toBe(200);
    await refused();
  });

  it('reads the data of the person who asks, and no one else’s', async () => {
    const people = [
      { token: user.accessToken, name: 'Marigold' },
      { token: other.accessToken, name: 'Peregrine' },
    ] as const;
    await useStubKey(api, other.accessToken);
    for (const { token, name } of people) {
      const saved = await callApi(api, 'PUT', 'me/profile', token, {
        version: 0,
        firstName: name,
        lastName: 'Example',
      });
      expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    }
    // Another person's ID changes nothing: no tool takes one.
    const { sub } = JSON.parse(
      Buffer.from(user.accessToken.split('.')[1] ?? '', 'base64url').toString(),
    );
    const { text } = await ask(
      other.accessToken,
      `look up get_profile\nlook up get_profile {"userId":"${sub}"}`,
    );
    expect(text).toContain('Peregrine');
    expect(text).not.toContain('Marigold');
    expect((await ask(user.accessToken, 'look up get_profile')).text).toContain('Marigold');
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
      if (res.status === 200) await readChat(res);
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
    await readChat(theirs);
  });
});

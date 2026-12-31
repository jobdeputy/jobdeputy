import { Writable } from 'node:stream';
import type { AiKey, CallCount } from '@jobdeputy/db';
import type { ChatFailure } from '@jobdeputy/llm';
import { type ChatEvent, chatEvent, DEFAULT_CRAWL_LIMITS, MONITOR_GROUP } from '@jobdeputy/shared';
import type { APIGatewayProxyEvent } from 'aws-lambda';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReplyRequest, ReplyRunner } from '../src/chat-reply.js';

// Lambda's own global, which the module's handler is wrapped with as it loads.
vi.hoisted(() => {
  (globalThis as Record<string, unknown>).awslambda = { streamifyResponse: (fn: unknown) => fn };
});
const { answer } = await import('../src/chat.js');
const { CHAT_HAND_OVER_MS, CHAT_TIME_LIMIT_MS } = await import('../src/answer-stream.js');
type ChatDeps = Parameters<typeof answer>[2];

const NOW = new Date('2026-12-23T10:00:20Z');
const USER = '11111111-1111-4111-8111-111111111111';
const KEY = { userId: USER, provider: 'openai', modelId: 'm', status: 'valid' } as AiKey;
const COUNTED = [`minute ${USER}`, `day ${USER} 50`];

/** What the browser gets: the status and headers, and each write. */
class Sent {
  head: { statusCode: number; headers: Record<string, string> } | undefined;
  readonly writes: string[] = [];
  readonly out: Writable;
  constructor(write?: (done: () => void) => void) {
    this.out = new Writable({
      highWaterMark: write ? 1 : 16_384,
      write: (chunk, _encoding, done) => {
        this.writes.push(String(chunk));
        if (write) write(done);
        else done();
      },
    });
  }
  open = (head: { statusCode: number; headers: Record<string, string> }) => {
    this.head = head;
    return this.out;
  };
  get events(): ChatEvent[] {
    return this.writes
      .join('')
      .split('\n\n')
      .filter(Boolean)
      .map((line) => chatEvent.parse(JSON.parse(line.replace(/^data: /, ''))));
  }
  get body() {
    return JSON.parse(this.writes.join(''));
  }
}

const event = (body: unknown, claims: Record<string, unknown> = {}): APIGatewayProxyEvent =>
  ({
    httpMethod: 'POST',
    body: typeof body === 'string' ? body : JSON.stringify(body),
    isBase64Encoded: false,
    requestContext: {
      requestId: 'req-1',
      authorizer: { claims: { sub: USER, username: 'u', client_id: 'web', ...claims } },
    },
  }) as unknown as APIGatewayProxyEvent;

const hello: ReplyRunner = async function* () {
  yield { type: 'text', text: 'Hel' };
  yield { type: 'usage', usage: { inputTokens: 5, outputTokens: 1 } };
  yield { type: 'text', text: 'lo' };
  yield { type: 'usage', usage: { inputTokens: 5, outputTokens: 2 } };
};

/** The dependencies, with every call that matters noted in order. */
function fake(over: Partial<ChatDeps> = {}) {
  const calls: string[] = [];
  const asked: ReplyRequest[] = [];
  const reply = over.reply ?? hello;
  const deps: ChatDeps = {
    limits: async () => DEFAULT_CRAWL_LIMITS,
    isBeingDeleted: async () => false,
    clientIds: ['web', 'tests'],
    origin: 'https://site.example',
    now: () => NOW,
    ...over,
    findKey: async (userId) => (over.findKey ? over.findKey(userId) : { key: KEY }),
    countMinute: async (userId, at) => {
      calls.push(`minute ${userId}`);
      return over.countMinute ? over.countMinute(userId, at) : { ok: true };
    },
    countDay: async (userId, perDay, at) => {
      calls.push(`day ${userId} ${perDay}`);
      return over.countDay ? over.countDay(userId, perDay, at) : { ok: true };
    },
    reply: (request) => {
      calls.push('reply');
      asked.push(request);
      return reply(request);
    },
  };
  return { deps, calls, asked };
}

let logged: string[];
beforeEach(() => {
  logged = [];
  // Every way a logger can write: the console's own streams, and the console.
  for (const stream of [process.stdout, process.stderr]) {
    vi.spyOn(stream, 'write').mockImplementation((chunk) => logged.push(String(chunk)) > 0);
  }
  for (const level of ['log', 'info', 'warn', 'error', 'debug'] as const) {
    vi.spyOn(console, level).mockImplementation((...args) => void logged.push(args.join(' ')));
  }
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('POST /chat/messages (#857)', () => {
  it('counts the message, then streams the reply and ends with done and the usage', async () => {
    const { deps, calls, asked } = fake();
    const sent = new Sent();
    await answer(event({ message: 'Hi' }), sent.open, deps);
    expect(calls).toEqual([...COUNTED, 'reply']);
    expect(asked[0]).toMatchObject({
      ...{ userId: USER, key: KEY, requestId: 'req-1', message: 'Hi', conversation: [] },
      claims: { sub: USER },
    });
    expect(sent.head).toEqual({
      statusCode: 200,
      headers: {
        'content-type': 'text/event-stream; charset=utf-8',
        'cache-control': 'no-store',
        'access-control-allow-origin': 'https://site.example',
        'access-control-expose-headers': 'retry-after,x-amzn-requestid',
      },
    });
    expect(sent.events).toEqual([
      { type: 'text', text: 'Hel' },
      { type: 'text', text: 'lo' },
      { type: 'done', usage: { inputTokens: 5, outputTokens: 2 } },
    ]);
    // Each event as it comes, not together.
    expect(sent.writes).toHaveLength(3);
    expect(sent.out.writableEnded).toBe(true);
  });

  it('says that older exchanges were dropped, before the answer', async () => {
    const conversation = Array.from({ length: 11 }, () => [
      { role: 'user', text: 'q' },
      { role: 'assistant', text: 'a' },
    ]).flat();
    const { deps, asked } = fake();
    const sent = new Sent();
    await answer(event({ message: 'Hi', conversation }), sent.open, deps);
    expect(sent.events[0]).toEqual({ type: 'notice', notice: 'older_dropped' });
    expect(asked[0]?.conversation).toHaveLength(20);
  });

  it.each([
    [{ why: 'none' } as const, 'chat-needs-own-key', 'OpenAI or Anthropic key'],
    [{ why: 'checking' } as const, 'chat-key-checking', 'still being checked'],
    [{ why: 'invalid', reason: 'no-credit' } as const, 'chat-key-invalid', 'no credit or quota'],
    [{ why: 'invalid' } as const, 'chat-key-invalid', 'Check or replace your key'],
    [{ why: 'no-agreement' } as const, 'chat-needs-agreement', 'Agree to that first'],
  ])(
    'refuses without a key it may answer with (%o), counted in the minute alone',
    async (...args) => {
      const [found, code, words] = args;
      const { deps, calls } = fake({ findKey: async () => found });
      const sent = new Sent();
      await answer(event({ message: 'Hi' }), sent.open, deps);
      expect(sent.head?.statusCode).toBe(422);
      expect(sent.body).toMatchObject({ code, requestId: 'req-1' });
      expect(sent.body.detail).toContain(words);
      expect(calls).toEqual([`minute ${USER}`]);
    },
  );

  it.each([
    ['no JSON', '{', 400],
    ['no message', {}, 400],
    ['a message too long', { message: 'x'.repeat(2001) }, 400],
    ['a tool result', { message: 'x', conversation: [{ role: 'tool', text: '{}' }] }, 400],
  ])('refuses %s with a problem, uncounted', async (_, body, status) => {
    const { deps, calls } = fake();
    const sent = new Sent();
    await answer(event(body), sent.open, deps);
    expect(sent.head?.statusCode).toBe(status);
    expect(sent.head?.headers).toMatchObject({
      'content-type': 'application/problem+json',
      'access-control-allow-origin': 'https://site.example',
    });
    expect(sent.body).toMatchObject({ status, requestId: 'req-1' });
    expect(sent.out.writableEnded).toBe(true);
    expect(calls).toEqual([]);
  });

  it.each([
    ['another client of the pool', { client_id: 'extension' }],
    ['no client', { client_id: undefined }],
    ['no person', { sub: undefined }],
    ['the monitor', { 'cognito:groups': MONITOR_GROUP }],
  ])('refuses the token of %s', async (_, claims) => {
    const { deps, calls } = fake();
    const sent = new Sent();
    await answer(event({ message: 'Hi' }, claims), sent.open, deps);
    expect(sent.head?.statusCode).toBe(401);
    expect(calls).toEqual([]);
  });

  it('refuses a person whose account is being deleted, uncounted', async () => {
    const { deps, calls } = fake({ isBeingDeleted: async () => true });
    const sent = new Sent();
    await answer(event({ message: 'Hi' }), sent.open, deps);
    expect(sent.head?.statusCode).toBe(410);
    expect(calls).toEqual([]);
  });

  it('refuses every message while paused', async () => {
    const { deps, calls } = fake({
      limits: async () => ({ ...DEFAULT_CRAWL_LIMITS, costMode: 'paused' }),
    });
    const sent = new Sent();
    await answer(event({ message: 'Hi' }), sent.open, deps);
    expect(sent.head?.statusCode).toBe(429);
    expect(sent.body.code).toBe('cost-paused');
    expect(calls).toEqual([]);
  });

  it.each<[string, Extract<CallCount, { ok: false }>, string, Record<string, unknown>, string[]]>([
    [
      'a minute',
      { ok: false, limit: 'calls_per_minute', retryAfter: 40 },
      '40',
      {
        code: 'chat-minute-limit',
        retryAfter: 40,
        detail: 'You can send 5 messages a minute. Try again in 40 seconds.',
      },
      [`minute ${USER}`],
    ],
    [
      'a day',
      { ok: false, limit: 'calls_per_day', resetAt: '2026-12-24T00:00:00.000Z' },
      '50380',
      {
        code: 'chat-daily-limit',
        resetAt: '2026-12-24T00:00:00.000Z',
        detail:
          "You've sent today's 50 messages. You can send more after 2026-12-24T00:00:00.000Z.",
      },
      COUNTED,
    ],
  ])('past the messages of %s, says when more can be sent and runs no reply', async (...args) => {
    const [, count, retryAfter, body, counted] = args;
    const { deps, calls } = fake({
      [count.limit === 'calls_per_day' ? 'countDay' : 'countMinute']: async () => count,
    });
    const sent = new Sent();
    await answer(event({ message: 'Hi' }), sent.open, deps);
    expect(sent.head?.statusCode).toBe(429);
    expect(sent.head?.headers['retry-after']).toBe(retryAfter);
    expect(sent.body).toMatchObject(body);
    expect(calls).toEqual(counted);
  });

  it('answers 500 when counting fails, and runs no reply', async () => {
    const { deps, calls } = fake({
      countDay: async () => {
        throw new Error('table gone');
      },
    });
    const sent = new Sent();
    await answer(event({ message: 'Hi' }), sent.open, deps);
    expect(sent.head?.statusCode).toBe(500);
    expect(JSON.stringify(sent.body)).not.toContain('table gone');
    expect(calls).toEqual(COUNTED);
  });

  it('ends a reply that fails with an error, keeping what was sent; the message stays counted', async () => {
    const { deps, calls } = fake({
      reply: async function* () {
        yield { type: 'text', text: 'Half' };
        throw new Error('provider down');
      },
    });
    const sent = new Sent();
    await answer(event({ message: 'Hi' }), sent.open, deps);
    expect(calls).toEqual([...COUNTED, 'reply']);
    expect(sent.events).toEqual([
      { type: 'text', text: 'Half' },
      {
        type: 'error',
        problem: expect.objectContaining({ status: 500, code: 'chat-failed', requestId: 'req-1' }),
      },
    ]);
    expect(sent.writes.join('')).not.toContain('provider down');
    expect(sent.out.writableEnded).toBe(true);
  });
});

describe('a provider that fails (#857)', () => {
  it.each<[ChatFailure, string]>([
    ['rejected', 'chat-key-rejected'],
    ['model-not-found', 'chat-model-not-found'],
    ['no-credit', 'chat-no-credit'],
    ['model-refused', 'chat-model-refused'],
    ['no-tool-use', 'chat-no-tool-use'],
    ['busy', 'chat-busy'],
    ['too-long', 'chat-too-long'],
    ['unavailable', 'chat-unavailable'],
  ])('ends the answer with a problem of its own: %s', async (reason, code) => {
    const { deps } = fake({
      reply: async function* () {
        yield { type: 'text', text: 'Half' };
        yield { type: 'error', reason };
      },
    });
    const sent = new Sent();
    await answer(event({ message: 'Hi' }), sent.open, deps);
    expect(sent.events).toEqual([
      { type: 'text', text: 'Half' },
      { type: 'error', problem: expect.objectContaining({ code, requestId: 'req-1' }) },
    ]);
    const [, last] = sent.events;
    expect(last?.type === 'error' && last.problem.detail).toMatch(/\w.*\.$/);
    expect(logged.join('\n')).toContain(`"reason":"${reason}"`);
  });
});

describe('the time limit (#857)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  /** Runs until the answer ends, and says after how many (fake) milliseconds it did. */
  async function timed(run: Promise<void>): Promise<number> {
    const start = Date.now();
    let ended: number | undefined;
    void run.then(() => {
      ended = Date.now() - start;
    });
    for (let i = 0; i < 120 && ended === undefined; i += 1) await vi.advanceTimersByTimeAsync(500);
    if (ended === undefined) throw new Error('The answer never ended');
    return ended;
  }

  it('is under the function’s 60 seconds', () => {
    expect(CHAT_TIME_LIMIT_MS).toBe(55_000);
  });

  /** Answers until it is told to stop, then says how it ended, as `runChat` does. */
  const handsOver: ReplyRunner = async function* ({ signal }) {
    yield { type: 'text', text: 'Half' };
    if (!signal.aborted) await new Promise((resolve) => signal.addEventListener('abort', resolve));
    yield { type: 'usage', usage: { inputTokens: 9, outputTokens: 3 } };
    yield { type: 'notice', notice: 'partial' };
    yield { type: 'usage', usage: { inputTokens: 9, outputTokens: 4 } };
  };

  it('takes in what a stopped reply still says: its counts, and one notice', async () => {
    const { deps } = fake({ reply: handsOver });
    const sent = new Sent();
    const stoppedAt = CHAT_TIME_LIMIT_MS - CHAT_HAND_OVER_MS;
    expect(await timed(answer(event({ message: 'Hi' }), sent.open, deps))).toBe(stoppedAt);
    expect(sent.events).toEqual([
      { type: 'text', text: 'Half' },
      { type: 'notice', notice: 'partial' },
      { type: 'done', usage: { inputTokens: 9, outputTokens: 4 } },
    ]);
  });

  it('says it once when a reply that said it never ends', async () => {
    const { deps } = fake({
      reply: async function* (request) {
        yield* handsOver(request);
        await new Promise(() => {});
      },
    });
    const sent = new Sent();
    expect(await timed(answer(event({ message: 'Hi' }), sent.open, deps))).toBe(55_000);
    expect(sent.events.filter((e) => e.type === 'notice')).toHaveLength(1);
    expect(sent.events.at(-1)).toEqual({
      type: 'done',
      usage: { inputTokens: 9, outputTokens: 4 },
    });
  });

  it('says it for a reply that fails as it is stopped', async () => {
    const { deps } = fake({
      reply: async function* ({ signal }) {
        yield { type: 'text', text: 'Half' };
        await new Promise((_, reject) =>
          signal.addEventListener('abort', () => reject(new Error('aborted'))),
        );
      },
    });
    const sent = new Sent();
    await timed(answer(event({ message: 'Hi' }), sent.open, deps));
    expect(sent.events.map((e) => e.type)).toEqual(['text', 'notice', 'done']);
  });

  it('ends a slow reply at 55 seconds, as partial, and tells it to stop', async () => {
    const { deps, asked } = fake({
      reply: async function* () {
        for (;;) {
          await new Promise((resolve) => setTimeout(resolve, 10_000));
          yield { type: 'text', text: '.' };
          yield { type: 'usage', usage: { inputTokens: 9, outputTokens: 3 } };
        }
      },
    });
    const sent = new Sent();
    expect(await timed(answer(event({ message: 'Hi' }), sent.open, deps))).toBe(55_000);
    expect(sent.events).toEqual([
      ...Array.from({ length: 5 }, () => ({ type: 'text', text: '.' })),
      { type: 'notice', notice: 'partial' },
      { type: 'done', usage: { inputTokens: 9, outputTokens: 3 } },
    ]);
    expect(asked[0]?.signal.aborted).toBe(true);
    expect(sent.out.writableEnded).toBe(true);
  });

  it('ends a reply that never answers, and one that ignores being stopped', async () => {
    const { deps } = fake({
      reply: () => ({
        [Symbol.asyncIterator]: () => ({
          next: () => new Promise(() => {}),
          return: () => new Promise(() => {}),
        }),
      }),
    });
    const sent = new Sent();
    expect(await timed(answer(event({ message: 'Hi' }), sent.open, deps))).toBe(55_000);
    expect(sent.events.at(-1)?.type).toBe('done');
  });

  it('counts the time before the reply too', async () => {
    const { deps, calls } = fake({
      isBeingDeleted: () => new Promise((resolve) => setTimeout(() => resolve(false), 30_000)),
      reply: async function* () {
        await new Promise((resolve) => setTimeout(resolve, 30_000));
        yield { type: 'text', text: 'late' };
      },
    });
    const sent = new Sent();
    expect(await timed(answer(event({ message: 'Hi' }), sent.open, deps))).toBe(55_000);
    expect(calls).toContain('reply');
    expect(sent.events[0]).toEqual({ type: 'notice', notice: 'partial' });

    const stuck = new Sent();
    const { deps: never } = fake({ isBeingDeleted: () => new Promise(() => {}) });
    expect(await timed(answer(event({ message: 'Hi' }), stuck.open, never))).toBe(54_000);
    expect(stuck.head?.statusCode).toBe(503);
  });

  it('does not wait past it for a reader that stopped reading', async () => {
    const { deps } = fake();
    const sent = new Sent(() => {});
    const ms = await timed(answer(event({ message: 'Hi' }), sent.open, deps));
    expect(ms).toBe(CHAT_TIME_LIMIT_MS - CHAT_HAND_OVER_MS);
  });

  it.each<[string, Error | undefined, boolean]>([
    ['breaks', new Error('gone'), false],
    ['breaks while it is waited for', new Error('gone'), true],
    ['closes', undefined, false],
  ])('stops at once when the reader’s connection %s, and still counts', async (...args) => {
    const [, error, slow] = args;
    let ended = false;
    const { deps, asked } = fake({
      reply: async function* (request) {
        yield* handsOver(request);
        ended = true;
      },
    });
    const sent = new Sent(slow ? () => {} : undefined);
    const run = answer(event({ message: 'Hi' }), sent.open, deps);
    await vi.advanceTimersByTimeAsync(10);
    sent.out.destroy(error);
    expect(await timed(run)).toBeLessThan(1_000);
    expect(asked[0]?.signal.aborted).toBe(true);
    // Read to its end, where the reply records its tokens; nothing more is sent.
    expect(ended).toBe(true);
    expect(logged.join('\n')).toContain('"outputTokens":4');
    expect(sent.writes).toHaveLength(1);
  });
});

describe('what is logged (#857)', () => {
  const SECRETS = ['my-message-text', 'my-earlier-text', 'an-earlier-answer', 'the-reply-text'];
  const conversation = [
    { role: 'user', text: SECRETS[1] },
    { role: 'assistant', text: SECRETS[2] },
  ];
  const ask = { message: SECRETS[0], conversation };
  const quoting: ReplyRunner = async function* ({ message, conversation: turns }) {
    yield { type: 'text', text: SECRETS[3] as string };
    // As a provider's error may: the whole request in it.
    throw Object.assign(new Error(JSON.stringify({ message, turns })), { request: turns });
  };
  const says: ReplyRunner = async function* () {
    yield { type: 'text', text: SECRETS[3] as string };
  };

  it.each<[string, unknown, Partial<ChatDeps>]>([
    ['an answer', ask, { reply: says }],
    ['a reply whose error quotes the message', ask, { reply: quoting }],
    ['a refused body', { ...ask, other: SECRETS[0] }, {}],
    ['a body that is not JSON', `{"message":"${SECRETS[0]}"`, {}],
    ['a role that is not one', { message: 'x', conversation: [{ role: SECRETS[1] }] }, {}],
    [
      'a limit',
      ask,
      { countMinute: async () => ({ ok: false, limit: 'calls_per_minute', retryAfter: 1 }) },
    ],
    [
      'a failed count',
      ask,
      {
        countDay: async () => {
          throw new Error('down');
        },
      },
    ],
  ])('never the message, the conversation or the reply: %s', async (_, body, over) => {
    const { deps } = fake(over);
    await answer(event(body), new Sent().open, deps);
    const lines = logged.join('\n');
    // Something is logged, so an empty log can't pass.
    expect(lines).toMatch(/Chat message/);
    for (const secret of SECRETS) expect(lines).not.toContain(secret);
  });
});

import { CHAT_NOTICES, type ChatEvent, encodeChatEvent } from '@jobdeputy/shared/chat';
import { describe, expect, it, vi } from 'vitest';
import { readEvents, sendMessage } from '../src/lib/chat/stream.ts';

/** #857: the web app's reader of the chat's stream (docs/flows/chat.md, The answer). */
const EVENTS: ChatEvent[] = [
  { type: 'text', text: 'Résumés: 2 – नमस्ते 🐼\n\ndata: not an event' },
  { type: 'notice', notice: 'cut_short' },
  { type: 'text', text: ' and more.' },
  { type: 'done', usage: { inputTokens: 5, outputTokens: 7 } },
];

/** A body whose bytes arrive in these pieces; `fails` once they have. */
function bodyOf(pieces: Uint8Array[], fails = false) {
  return new ReadableStream<Uint8Array<ArrayBuffer>>({
    start(controller) {
      for (const piece of pieces) controller.enqueue(new Uint8Array(piece));
      if (fails) controller.error(new TypeError('connection lost'));
      else controller.close();
    },
  });
}
const bytes = (text: string) => new TextEncoder().encode(text);
const streamed = (events: ChatEvent[]) => bytes(events.map(encodeChatEvent).join(''));

async function all(events: AsyncIterable<ChatEvent>) {
  const read: ChatEvent[] = [];
  for await (const event of events) read.push(event);
  return read;
}

describe('reading the stream', () => {
  it('gives the same events however the bytes were cut', async () => {
    const whole = streamed(EVENTS);
    for (const size of [1, 2, 3, 7, 64, whole.length]) {
      const pieces = Array.from({ length: Math.ceil(whole.length / size) }, (_, i) =>
        whole.slice(i * size, (i + 1) * size),
      );
      expect(await all(readEvents(bodyOf(pieces))), `${size} bytes at a time`).toEqual(EVENTS);
    }
  });

  it('passes over what it doesn’t know, and an event cut off at the end', async () => {
    const text = `: a comment\n\ndata: {"type":"card"}\n\ndata: {broken\n\n${encodeChatEvent({ type: 'text', text: 'Hi' })}data: {"type":"te`;
    expect(await all(readEvents(bodyOf([bytes(text)])))).toEqual([{ type: 'text', text: 'Hi' }]);
  });

  it('goes on past a kind of event newer than this page, and a change that isn’t one', async () => {
    const sent = [
      { type: 'something-new', links: [1] },
      { type: 'change', change: { kind: 'delete-account' } },
      { type: 'change', change: { kind: 'stage', jobId: 'x', before: 'new', after: 'offer' } },
      { type: 'links', links: ['https://jobs.example/1'] },
      { type: 'done', usage: { inputTokens: 1, outputTokens: 1 } },
    ].map((event) => `data: ${JSON.stringify(event)}\n\n`);
    const read = await all(readEvents(bodyOf([bytes(sent.join(''))])));
    expect(read.map((event) => event.type)).toEqual(['links', 'done']);
  });

  it('knows every notice of the contract', async () => {
    const events = CHAT_NOTICES.map((notice): ChatEvent => ({ type: 'notice', notice }));
    expect(await all(readEvents(bodyOf([streamed(events)])))).toEqual(events);
  });
});

const NOW = Date.parse('2026-12-23T10:00:00Z');

function send(
  answer: () => Promise<Response>,
  { token = 'token-1' as string | null, signal = new AbortController().signal } = {},
) {
  const fetch = vi.fn(answer);
  const events = sendMessage(
    { url: 'https://api.example/chat/messages', fetch },
    {
      accessToken: async () => token,
      message: 'Hello',
      conversation: [{ role: 'user', text: 'Hi' }],
      signal,
      now: () => NOW,
    },
  );
  return { fetch, events };
}
const problem = (status: number, body?: object) => async () =>
  new Response(body ? JSON.stringify(body) : 'Not JSON', { status });

describe('sending a message', () => {
  it('posts it with the person’s token and the conversation, and nothing else', async () => {
    const { fetch, events } = send(async () => new Response(bodyOf([streamed(EVENTS)])));
    expect(await all(events)).toEqual(EVENTS);
    expect(fetch).toHaveBeenCalledWith('https://api.example/chat/messages', {
      method: 'POST',
      headers: { authorization: 'Bearer token-1', 'content-type': 'application/json' },
      body: JSON.stringify({ message: 'Hello', conversation: [{ role: 'user', text: 'Hi' }] }),
      signal: expect.any(AbortSignal),
    });
  });

  it.each([
    ['its code', problem(422, { code: 'chat-needs-own-key' }), { code: 'chat-needs-own-key' }],
    [
      'when to try again, in seconds',
      problem(429, { code: 'chat-minute-limit', retryAfter: 30 }),
      { code: 'chat-minute-limit', until: '2026-12-23T10:00:30.000Z' },
    ],
    [
      'when to try again, as a time',
      problem(429, { code: 'chat-daily-limit', resetAt: '2026-12-24T00:00:00.000Z' }),
      { code: 'chat-daily-limit', until: '2026-12-24T00:00:00.000Z' },
    ],
    ['a time that isn’t one', problem(429, { code: 'x', resetAt: 'soon' }), { code: 'x' }],
    ['a bare 401', problem(401, { message: 'Unauthorized' }), { code: 'signed-out' }],
    ['a bare 403', problem(403), { code: 'signed-out' }],
    ['a 400', problem(400, { title: 'Invalid' }), { code: 'invalid' }],
    ['a closed account', problem(410), { code: 'account-deleted' }],
    [
      'the gateway’s own throttle',
      problem(429, { message: 'Too Many Requests' }),
      { code: 'chat-minute-limit', until: '2026-12-23T10:00:05.000Z' },
    ],
    ['anything else', problem(500), { code: 'unknown' }],
    ['no connection', () => Promise.reject(new TypeError('Load failed')), { code: 'offline' }],
  ])('says why it was refused: %s', async (_, answer, expected) => {
    await expect(all(send(answer).events)).rejects.toMatchObject({ problem: expected });
  });

  it('is not sent without a session', async () => {
    const { fetch, events } = send(problem(500), { token: null });
    await expect(all(events)).rejects.toMatchObject({ problem: { code: 'signed-out' } });
    expect(fetch).not.toHaveBeenCalled();
  });

  it('keeps what came before a failure in the middle', async () => {
    const failure: ChatEvent = {
      type: 'error',
      problem: { title: 'x', status: 503, code: 'chat-busy' },
    };
    for (const [body, code] of [
      [bodyOf([streamed([{ type: 'text', text: 'Two' }, failure])]), 'chat-busy'],
      [bodyOf([streamed([{ type: 'text', text: 'Two' }])]), 'cut-off'],
    ] as const) {
      const read: ChatEvent[] = [];
      const reading = (async () => {
        for await (const event of send(async () => new Response(body)).events) read.push(event);
      })();
      await expect(reading).rejects.toMatchObject({ problem: { code } });
      expect(read).toEqual([{ type: 'text', text: 'Two' }]);
    }
    const dropped = send(async () => new Response(bodyOf([], true)));
    await expect(all(dropped.events)).rejects.toMatchObject({ problem: { code: 'cut-off' } });
  });

  it('ends as stopped, never as a failure, once it is stopped', async () => {
    const control = new AbortController();
    const { events } = send(
      async () => {
        control.abort();
        throw new DOMException('Aborted', 'AbortError');
      },
      { signal: control.signal },
    );
    await expect(all(events)).rejects.toMatchObject({ name: 'AbortError' });
  });
});

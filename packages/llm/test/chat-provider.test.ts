import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import {
  type ChatRunEvent,
  type ChatTool,
  chatSystemPrompt,
  type OwnKeyProvider,
  resolveModel,
  runChat,
} from '../src/index.js';

// runChat with the real Strands and provider code: only the network is faked.
// Imported as an app does, so Strands' own logs are set up too (logging.ts).

const KEY = `sk-test-${'k'.repeat(16)}`;
const SECRETS = {
  key: KEY,
  message: 'message-marker',
  turn: 'turn-marker',
  reply: 'reply-marker',
  input: 'input-marker',
  result: 'result-marker',
};

const run = vi.fn(async () => `Nurse ${SECRETS.result}`);
const tool: ChatTool<{ query: z.ZodString; limit: z.ZodDefault<z.ZodNumber> }> = {
  name: 'search_jobs',
  description: 'Searches jobs.',
  inputSchema: { query: z.string(), limit: z.number().default(5) },
  run,
};

type Body = Record<string, unknown> & { messages: { role: string; content: unknown }[] };
let bodies: Body[];
let signals: (AbortSignal | null | undefined)[];
let logged: string[];

/** Answers each request with the next of these. */
function network(...answers: (() => Response)[]) {
  vi.stubGlobal('fetch', async (_url: unknown, init?: RequestInit) => {
    bodies.push(JSON.parse(String(init?.body ?? '{}')));
    signals.push(init?.signal);
    const next = answers.shift();
    if (!next) throw new Error('one request too many');
    return next();
  });
}

const sse = (events: unknown[], open = false) => {
  const text = events
    .map((e) => {
      const type = (e as { type?: string }).type;
      return `${type ? `event: ${type}\n` : ''}data: ${JSON.stringify(e)}\n\n`;
    })
    .join('');
  const body = new ReadableStream({
    start(controller) {
      controller.enqueue(new TextEncoder().encode(text));
      if (!open) controller.close();
    },
  });
  return () => new Response(body, { headers: { 'content-type': 'text/event-stream' } });
};
const refusal = (status: number, error: Record<string, unknown>) => () =>
  new Response(JSON.stringify({ type: 'error', error }), {
    status,
    headers: { 'content-type': 'application/json' },
  });

const claude = {
  start: {
    type: 'message_start',
    message: { role: 'assistant', content: [], usage: { input_tokens: 70 } },
  },
  block: (index: number, content_block: unknown, ...deltas: unknown[]) => [
    { type: 'content_block_start', index, content_block },
    ...deltas.map((delta) => ({ type: 'content_block_delta', index, delta })),
    { type: 'content_block_stop', index },
  ],
  end: (stop_reason: string) => [
    { type: 'message_delta', delta: { stop_reason }, usage: { output_tokens: 9 } },
    { type: 'message_stop' },
  ],
};
const claudeText = (text: string) =>
  claude.block(0, { type: 'text', text: '' }, { type: 'text_delta', text });

const gpt = (delta: unknown, finish_reason: string | null = null) => ({
  choices: [{ index: 0, delta, finish_reason }],
});
const gptUsage = { choices: [], usage: { prompt_tokens: 70, completion_tokens: 9 } };
const gptCall = (index: number, id: string, args: string) => [
  gpt({
    tool_calls: [{ index, id, type: 'function', function: { name: 'search_jobs', arguments: '' } }],
  }),
  gpt({ tool_calls: [{ index, function: { arguments: args } }] }),
];

async function chat(provider: OwnKeyProvider, modelId: string, signal?: AbortSignal) {
  const events: ChatRunEvent[] = [];
  const source = resolveModel({ source: 'own', provider, modelId, apiKey: KEY });
  const request = {
    system: chatSystemPrompt({ today: '2026-12-23' }),
    conversation: [
      { role: 'user' as const, text: SECRETS.turn },
      { role: 'assistant' as const, text: 'Hello.' },
    ],
    message: SECRETS.message,
    tools: [tool],
    signal: signal ?? new AbortController().signal,
  };
  for await (const event of runChat(request, source)) events.push(event);
  const end = events.at(-1);
  if (end?.type !== 'done' && end?.type !== 'error') throw new Error('no last event');
  return { events, end, text: events.map((e) => (e.type === 'text' ? e.text : '')).join('') };
}

beforeEach(() => {
  bodies = [];
  signals = [];
  logged = [];
  run.mockClear();
  for (const level of ['debug', 'info', 'log', 'warn', 'error'] as const)
    vi.spyOn(console, level).mockImplementation((...args) => void logged.push(args.join(' ')));
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('the request runChat sends', () => {
  it.each([
    ['gpt-5.4-nano', undefined],
    ['gpt-6-luna', 'none'],
  ])('streams with the tools for OpenAI’s %s (reasoning_effort: %s)', async (modelId, effort) => {
    const twoCalls = [
      gpt({ role: 'assistant', content: null }),
      ...gptCall(0, 'c1', `{"query":"${SECRETS.input}"}`),
      ...gptCall(1, 'c2', '{"query":"second"}'),
      gpt({}, 'tool_calls'),
      gptUsage,
    ];
    network(
      sse(twoCalls),
      sse(twoCalls),
      sse([gpt({ role: 'assistant', content: 'Two.' }), gpt({}, 'stop'), gptUsage]),
    );
    const { text, end } = await chat('openai', modelId);
    expect(text).toBe('Two.');
    // Both calls of one reply run: Strands' own loop would keep the last alone.
    expect(run.mock.calls).toHaveLength(4);
    expect(run).toHaveBeenCalledWith({ query: SECRETS.input, limit: 5 });
    expect(end.result.usage).toMatchObject({ calls: 3, toolCalls: 4, inputTokens: 210 });

    const [first, second, third] = bodies;
    expect(first).toMatchObject({
      model: modelId,
      stream: true,
      stream_options: { include_usage: true },
      max_completion_tokens: 2_000,
      tools: [
        {
          type: 'function',
          function: {
            name: 'search_jobs',
            parameters: { type: 'object', required: ['query'], additionalProperties: false },
          },
        },
      ],
    });
    for (const body of bodies) expect(body.reasoning_effort).toBe(effort);
    expect(first).not.toHaveProperty('tool_choice');
    expect(second?.messages.map(({ role }) => role)).toEqual([
      ...['system', 'user', 'assistant', 'user'],
      ...['assistant', 'tool', 'tool'],
    ]);
    expect(third).toMatchObject({ tool_choice: 'none', tools: first?.tools });
    // The note that this is the last call comes after the results it stands beside.
    expect(third?.messages.slice(-3).map(({ role }) => role)).toEqual(['tool', 'tool', 'user']);
  });

  it('streams with the tools for Claude, and sends its thinking back whole', async () => {
    const thinkThenCall = (id: string) => [
      claude.start,
      ...claude.block(
        0,
        { type: 'thinking', thinking: '' },
        { type: 'signature_delta', signature: `sig-${id}` },
      ),
      ...claude.block(1, { type: 'redacted_thinking', data: 'hidden' }),
      ...claude.block(
        2,
        { type: 'tool_use', id, name: 'search_jobs', input: {} },
        { type: 'input_json_delta', partial_json: '{"query":' },
        { type: 'input_json_delta', partial_json: '"nurse"}' },
      ),
      ...claude.end('tool_use'),
    ];
    network(
      sse(thinkThenCall('t1')),
      sse(thinkThenCall('t2')),
      sse([claude.start, ...claudeText('One.'), ...claude.end('end_turn')]),
    );
    const { text, end } = await chat('anthropic', 'claude-haiku-4-5');
    expect(text).toBe('One.');
    expect(end.result.usage).toMatchObject({ calls: 3, inputTokens: 210, outputTokens: 27 });

    const [first, second, third] = bodies;
    expect(first).toMatchObject({ stream: true, max_tokens: 2_000 });
    expect(first).toMatchObject({
      tools: [{ name: 'search_jobs', input_schema: { type: 'object' } }],
    });
    expect(first).not.toHaveProperty('tool_choice');
    expect(second?.messages.slice(-2)).toEqual([
      {
        role: 'assistant',
        content: [
          { type: 'thinking', thinking: '', signature: 'sig-t1' },
          { type: 'redacted_thinking', data: 'hidden' },
          { type: 'tool_use', id: 't1', name: 'search_jobs', input: { query: 'nurse' } },
        ],
      },
      {
        role: 'user',
        content: [expect.objectContaining({ type: 'tool_result', tool_use_id: 't1' })],
      },
    ]);
    // What Claude's prefix check compares is the same in each request: only `tool_choice` differs.
    expect(third).toMatchObject({ tool_choice: { type: 'none' }, tools: first?.tools });
    expect(third?.system).toEqual(first?.system);
    expect(third?.messages.slice(0, second?.messages.length)).toEqual(second?.messages);
  });

  it.each([
    ['anthropic', [claude.start, ...claudeText('Half').slice(0, 2)]],
    ['openai', [gpt({ role: 'assistant', content: 'Half' })]],
  ] as const)('ends the HTTP request to %s when the caller stops', async (provider, events) => {
    network(sse([...events], true));
    const stop = new AbortController();
    setTimeout(() => stop.abort(), 100);
    const { text, end } = await chat(provider, 'a-model', stop.signal);
    expect(text).toBe('Half');
    expect(end.result).toMatchObject({ status: 'partial', usage: { estimated: true } });
    expect(signals[0]?.aborted).toBe(true);
    expect(bodies).toHaveLength(1);
  });
});

describe('a provider that fails', () => {
  it.each([
    ['rejected', 401, { message: 'bad key' }],
    ['model-not-found', 404, { message: 'no such model' }],
    ['no-credit', 429, { message: 'You exceeded your quota', code: 'insufficient_quota' }],
    ['busy', 429, { message: 'Slow down' }],
    ['model-refused', 400, { message: 'Bad value' }],
    ['model-refused', 400, { message: "Invalid schema for function 'x': 'y' is not supported" }],
    ['no-tool-use', 400, { message: 'Function tools are not supported for this model' }],
    ['no-tool-use', 404, { message: 'This model is only supported in v1/responses' }],
    ['too-long', 400, { message: 'over', code: 'context_length_exceeded' }],
    ['unavailable', 500, { message: 'oops' }],
  ])(
    'gives the reason %s for %i %o, asks once, and costs no tokens',
    async (reason, status, error) => {
      network(refusal(status, error));
      const { end } = await chat('openai', 'gpt-6.1-terra');
      expect(end).toMatchObject({
        type: 'error',
        reason,
        result: { status: 'failed', reason, usage: { calls: 1, inputTokens: 0 } },
      });
      expect(bodies).toHaveLength(1);
    },
  );

  it('is unavailable when the reply breaks off, and keeps what was written', async () => {
    network(sse([claude.start, ...claudeText('Half')]));
    const { end, text } = await chat('anthropic', 'claude-haiku-4-5');
    expect(text).toBe('Half');
    expect(end).toMatchObject({ type: 'error', reason: 'unavailable' });
    expect(end.result.usage).toMatchObject({ estimated: true });
  });
});

describe('nothing a person wrote or read is logged', () => {
  const quoted = Object.values(SECRETS).join(' ');
  const claudeCall = [
    claude.start,
    ...claude.block(
      0,
      { type: 'tool_use', id: 't', name: 'search_jobs', input: {} },
      { type: 'input_json_delta', partial_json: `{"query":"${SECRETS.input}"}` },
    ),
    ...claude.end('tool_use'),
  ];
  /** A tool call Strands can't place: its adapter warns with the whole of it. */
  const misplaced = gpt({ tool_calls: [{ function: { arguments: SECRETS.input } }] });

  it.each<[string, OwnKeyProvider, (() => Response)[], (() => Promise<string>)?]>([
    ['a refusal that quotes it', 'openai', [refusal(400, { message: quoted })]],
    ['a rejected key', 'anthropic', [refusal(401, { message: quoted })]],
    ['a busy provider', 'openai', [refusal(429, { message: quoted })]],
    ['too long a text', 'anthropic', [refusal(400, { message: `prompt is too long ${quoted}` })]],
    [
      'a misplaced tool call',
      'openai',
      [sse([misplaced, gpt({ content: 'Hello' }), gpt({}, 'stop'), gptUsage])],
    ],
    [
      'an input that is not JSON',
      'openai',
      [
        sse([...gptCall(0, 'c', SECRETS.input), gpt({}, 'tool_calls'), gptUsage]),
        refusal(500, { message: quoted }),
      ],
    ],
    [
      'a tool that fails',
      'anthropic',
      [
        sse(claudeCall),
        sse([claude.start, ...claudeText('Sorry'), { type: 'error', error: quoted }]),
      ],
      async () => {
        throw Object.assign(new Error(quoted), { name: quoted });
      },
    ],
  ])('%s', async (_, provider, answers, tool_) => {
    if (tool_) run.mockImplementationOnce(tool_);
    network(...answers);
    // Never throws, so there is no error to hold it either; the last event carries no text.
    const { end } = await chat(provider, 'a-model');
    const said = `${logged.join('\n')}\n${JSON.stringify(end)}`;
    for (const [what, secret] of Object.entries(SECRETS)) expect(said, what).not.toContain(secret);
  });
});

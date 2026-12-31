import type { AiKeyError } from '@jobdeputy/shared';
import type { ContentBlock, ModelStreamEvent, ToolSpec } from '@strands-agents/sdk';
import {
  ContextWindowOverflowError,
  Message,
  ModelThrottledError,
  ReasoningBlock,
  TextBlock,
  ToolResultBlock,
  ToolUseBlock,
} from '@strands-agents/sdk';
import { z } from 'zod';
import { CHAT_DATA_RULES, CHAT_LAST_CALL, type ChatPrompt } from './chat-prompt.js';
import { invalidReason } from './key-check.js';
import type { ModelSource } from './models.js';
import { dataBlock, neutralise } from './prompt.js';
import { MAX_TURNS, type ResultBase, type TaskUsage } from './task.js';
import { untilAborted } from './until-aborted.js';

// #857 (decision 0036): one message of the in-app chat, answered on the person's own key with
// tools that only read (the caller's, `apps/api/src/chat-tools.ts`). The loop is here and not Strands' `Agent`, which can't keep these limits: it
// offers every tool on every call, and drops all but the last of several tool calls that OpenAI
// streams in one reply (`streamAggregated` keeps one call at a time).

/** Decision 0036, "Limits". */
export const CHAT_LIMITS = {
  /** Model calls per message (0002: 3). The last may call no tool, so it can only answer. */
  modelCalls: MAX_TURNS,
  /** Tool calls per message. */
  toolCalls: 4,
  /** Output tokens per model call; a model that thinks spends them on that too. */
  maxTokens: 2_000,
  /** Input plus output tokens per message. */
  totalTokens: 40_000,
  /**
   * What the model reads of one tool result, about 2,700 tokens. Results are read again by each
   * later call. Four of them after the longest conversation (24,000 characters) still leave room
   * for an answer within `totalTokens`; when less is left, each is cut further to fit.
   */
  toolResultChars: 8_000,
  /** A backstop: the endpoint's own signal comes first (55 seconds from the request). */
  timeoutMs: 55_000,
} as const;

/** One earlier turn of the conversation, as the browser sent it: text only, and untrusted. */
export interface ChatRunTurn {
  role: 'user' | 'assistant';
  text: string;
}

/** A tool the model may call. It must only read (0036): nothing asks the person first. */
export interface ChatTool<Shape extends z.ZodRawShape = z.ZodRawShape> {
  name: string;
  description: string;
  inputSchema: Shape;
  /** Gets only input that passed `inputSchema`, with no other field. */
  run(input: z.output<z.ZodObject<Shape>>): Promise<string>;
}

export interface ChatRunRequest {
  /** From `chatSystemPrompt`. */
  system: ChatPrompt;
  conversation: readonly ChatRunTurn[];
  message: string;
  /** #1213: untrusted text the message is about, each in a data block of its own before it. */
  data?: readonly { name: string; text: string }[];
  // biome-ignore lint/suspicious/noExplicitAny: each tool has its own input; it is checked before `run`
  tools: readonly ChatTool<any>[];
  signal: AbortSignal;
}

/** Why there is no (whole) answer from the provider. The caller puts it in words. */
export type ChatFailure =
  | Exclude<AiKeyError, 'check-failed'>
  /** The model can't call tools the way JobDeputy asks (Chat Completions for OpenAI). */
  | 'no-tool-use'
  /** The provider says to slow down. */
  | 'busy'
  /** More text than the model can read. */
  | 'too-long'
  /** The provider failed, couldn't be reached, or its answer broke off. */
  | 'unavailable';

export type ChatPartialReason =
  /** The model still asked for a tool on its last call. */
  | 'turn-limit'
  /** The message's tokens were used up, so something wasn't looked up or answered. */
  | 'token-limit'
  /** One reply reached `maxTokens`. */
  | 'output-limit'
  | 'timeout'
  /** The caller's signal. */
  | 'cancelled'
  /** The provider's model declined to answer. */
  | 'refused'
  /** The model ended without writing anything. */
  | 'no-answer';

export interface ChatRunUsage extends TaskUsage {
  /** Tool calls that count towards the limit, refused ones too. */
  toolCalls: number;
  /**
   * Some tokens are our estimate: a provider reports a call's count only at its end, which a call
   * that was stopped never reaches.
   */
  estimated: boolean;
}

/** `rejectedOutputs` counts the tool calls that were refused (unknown tool, bad input, too many). */
export type ChatResult = Omit<ResultBase, 'usage' | 'rejectedFields'> & { usage: ChatRunUsage } & (
    | { status: 'ok' }
    | { status: 'partial'; reason: ChatPartialReason }
    | { status: 'failed'; reason: ChatFailure }
  );

/** Always ends with one `done` or `error`. */
export type ChatRunEvent =
  | { type: 'text'; text: string }
  | { type: 'notice'; notice: 'partial' | 'cut_short' }
  /** The count so far, after each model call. */
  | { type: 'usage'; usage: ChatRunUsage }
  | { type: 'done'; result: ChatResult }
  /** What was written before it stays. */
  | { type: 'error'; reason: ChatFailure; result: ChatResult };

const TOOL_NAME = /^[A-Za-z0-9_-]{1,64}$/;

/**
 * Answers one message (decision 0036), within `CHAT_LIMITS` and with no retries. Never throws for
 * what a provider, a tool or the model does: that ends in the last event. Logs no key, message,
 * reply, tool input or tool result. Pass the last event's `result` to `recordTaskMetrics`.
 */
export async function* runChat(
  request: ChatRunRequest,
  source: ModelSource,
): AsyncGenerator<ChatRunEvent, void, undefined> {
  // 0036: the chat never uses JobDeputy's own model.
  if (source.keySource !== 'own') throw new Error('the chat needs the person’s own key');
  const tools = toolTable(request.tools);
  const toolSpecs = [...tools.values()].map(({ spec }) => spec);
  const system = `${request.system.text}\n\n${request.system.dataRules ?? CHAT_DATA_RULES}`;
  const messages = conversation(request);

  const started = Date.now();
  const timeout = AbortSignal.timeout(CHAT_LIMITS.timeoutMs);
  const over = new AbortController();
  const signal = AbortSignal.any([request.signal, timeout, over.signal]);

  const usage: ChatRunUsage = {
    calls: 0,
    toolCalls: 0,
    inputTokens: 0,
    outputTokens: 0,
    estimated: false,
  };
  let refusedCalls = 0;
  const base = () => ({
    task: request.system.task ?? 'chat',
    promptVersion: request.system.version,
    keySource: source.keySource,
    provider: source.provider,
    modelId: source.modelId,
    usage: { ...usage },
    rejectedOutputs: refusedCalls,
    durationMs: Date.now() - started,
  });
  const partial = (reason: ChatPartialReason): ChatRunEvent[] => [
    { type: 'notice', notice: reason === 'output-limit' ? 'cut_short' : 'partial' },
    { type: 'done', result: { ...base(), status: 'partial', reason } },
  ];
  const stopped = () => partial(timeout.aborted ? 'timeout' : 'cancelled');
  const tokensLeft = () => CHAT_LIMITS.totalTokens - usage.inputTokens - usage.outputTokens;

  /** What the next call reads, about: counted by the provider so far, estimated for the rest. */
  let nextInput = estimateTokens(system, toolSpecs, messages);
  let wrote = false;

  try {
    while (true) {
      if (signal.aborted) return yield* stopped();
      if (nextInput + CHAT_LIMITS.maxTokens > tokensLeft()) return yield* partial('token-limit');

      const lookupsLeft =
        usage.calls < CHAT_LIMITS.modelCalls - 1 && usage.toolCalls < CHAT_LIMITS.toolCalls;
      // A lookup needs a second call to answer from it, which reads everything again.
      const roomForLookup =
        2 * (nextInput + CHAT_LIMITS.maxTokens) + CHAT_LIMITS.maxTokens + LOOKUP_MIN_TOKENS <=
        tokensLeft();
      const last = toolSpecs.length > 0 && !(lookupsLeft && roomForLookup);
      const outOfTokens = last && lookupsLeft;
      if (last) messages.push(withLastCallNote(messages.pop()));

      const reply = new Reply();
      usage.calls += 1;
      try {
        const model = source.create({
          maxTokens: CHAT_LIMITS.maxTokens,
          signal,
          ...(last ? { noToolCalls: true } : {}),
        });
        const stream = model.stream(messages, {
          systemPrompt: system,
          cancelSignal: signal,
          ...(toolSpecs.length > 0 ? { toolSpecs } : {}),
        });
        let first = true;
        for await (const event of untilAborted(stream, signal)) {
          const text = reply.add(event);
          if (text === '') continue;
          // What an earlier call wrote ("Let me look.") is a paragraph of its own.
          if (first && wrote) yield { type: 'text', text: '\n\n' };
          first = false;
          wrote = true;
          yield { type: 'text', text };
        }
        if (reply.stopReason === undefined) throw new Error('the reply broke off');
      } catch (error) {
        if (!signal.aborted) {
          // A refused request costs nothing; a reply that broke off does.
          if (reply.started) count(usage, reply, nextInput);
          const reason = failureOf(error);
          log('Chat model call failed', { reason, error: errorName(error) });
          yield { type: 'error', reason, result: { ...base(), status: 'failed', reason } };
          return;
        }
      }
      const read = count(usage, reply, nextInput);
      yield { type: 'usage', usage: { ...usage } };
      if (signal.aborted) return yield* stopped();

      if (reply.stopReason === 'maxTokens') return yield* partial('output-limit');
      if (REFUSALS.has(reply.stopReason ?? '')) return yield* partial('refused');
      const calls = reply.toolCalls();
      if (calls.length === 0) {
        if (!wrote) return yield* partial('no-answer');
        // Answered, but it would have been allowed to look something up.
        if (outOfTokens) return yield* partial('token-limit');
        yield { type: 'done', result: { ...base(), status: 'ok' } };
        return;
      }
      // Asked for all the same: nothing runs, and there is no further call.
      if (last || toolSpecs.length === 0) {
        return yield* partial(outOfTokens ? 'token-limit' : 'turn-limit');
      }

      const allowed = CHAT_LIMITS.toolCalls - usage.toolCalls;
      usage.toolCalls += Math.min(calls.length, allowed);
      const work = Promise.all(
        calls.map((call, i) => (i < allowed ? lookUp(call, tools) : refuse(NO_LOOKUPS_LEFT))),
      );
      const found = await orAborted(work, signal);
      if (found === undefined) return yield* stopped();
      refusedCalls += found.filter((f) => f.refused).length;

      // The answer to come must fit too: its input so far, its output, and these results.
      const room = tokensLeft() - read - 2 * CHAT_LIMITS.maxTokens;
      const maxBytes = Math.max(0, Math.floor((room * BYTES_PER_TOKEN) / found.length));
      const results = new Message({
        role: 'user',
        content: calls.map(
          ({ id }, i) =>
            new ToolResultBlock({
              toolUseId: id,
              status: found[i]?.failed ? 'error' : 'success',
              content: [new TextBlock(resultText(found[i], maxBytes))],
            }),
        ),
      });
      messages.push(new Message({ role: 'assistant', content: reply.content() }), results);
      nextInput = read + estimateTokens(results);
    }
  } finally {
    // Also when the caller stops reading: nothing goes on behind it.
    over.abort();
  }
}

/** What must be left for tool results before a tool is offered: a short one each. */
const LOOKUP_MIN_TOKENS = 2_000;

/** Provider stop reasons that mean the model, or a filter, declined. */
const REFUSALS = new Set(['refusal', 'contentFiltered', 'guardrailIntervened']);

/**
 * Tokens of text not yet counted by a provider, on the high side: 3 bytes each. English is about 4
 * characters a token, JSON about 3, and scripts such as Devanagari have 3 bytes a character.
 */
const BYTES_PER_TOKEN = 3;

function estimateTokens(...parts: unknown[]): number {
  const text = parts.map((part) => (typeof part === 'string' ? part : JSON.stringify(part)));
  return Math.ceil(Buffer.byteLength(text.join('')) / BYTES_PER_TOKEN);
}

/** Adds a call's tokens to `usage`. Returns what the next call reads again: its input and output. */
function count(usage: ChatRunUsage, reply: Reply, estimatedInput: number): number {
  const input = reply.usage?.inputTokens ?? estimatedInput;
  const output = reply.usage?.outputTokens ?? estimateTokens(reply.written);
  usage.inputTokens += input;
  usage.outputTokens += output;
  if (!reply.usage) usage.estimated = true;
  return input + output;
}

/**
 * The conversation as plain text turns, never as tool calls or results. It comes from the browser,
 * so a turn can't forge a data block either. Blank turns are left out: Anthropic refuses them.
 */
function conversation({ conversation: turns, message, data = [] }: ChatRunRequest): Message[] {
  const said = (text: string) => new TextBlock(neutralise(text.trim()));
  return [
    ...turns
      .filter(({ text }) => text.trim() !== '')
      .map(({ role, text }) => new Message({ role, content: [said(text)] })),
    ...(message.trim() === ''
      ? []
      : [
          new Message({
            role: 'user',
            content: [
              ...data.map(({ name, text }) => new TextBlock(dataBlock(name, text))),
              said(message),
            ],
          }),
        ]),
  ];
}

function withLastCallNote(message: Message | undefined): Message {
  return new Message({
    role: 'user',
    content: [...(message?.content ?? []), new TextBlock(CHAT_LAST_CALL)],
  });
}

interface ToolCall {
  id: string;
  name: string;
  /** JSON, as the model wrote it. */
  input: string;
}

interface Thinking {
  type: 'thinking';
  text: string;
  signature?: string;
  redacted?: Uint8Array;
}

type Part = { type: 'text'; text: string } | Thinking | ({ type: 'tool' } & ToolCall);

/** One model reply, put together from its stream. */
class Reply {
  /** The provider began to answer, so the call is paid for. */
  started = false;
  stopReason: string | undefined;
  usage: { inputTokens: number; outputTokens: number } | undefined;
  /** All it wrote, to estimate a stopped call's tokens. */
  written = '';
  private readonly parts: Part[] = [];
  private open: Part | undefined;

  /** Takes in one event, and returns the text it adds to the answer. */
  add(event: ModelStreamEvent): string {
    this.started = true;
    switch (event.type) {
      case 'modelContentBlockStartEvent':
        // Also ends the one before: OpenAI's tool calls have no end of their own until the last.
        this.open = undefined;
        if (event.start?.type === 'toolUseStart') {
          const { toolUseId: id, name } = event.start;
          this.begin({ type: 'tool', id, name, input: '' });
        }
        return '';
      case 'modelContentBlockStopEvent':
        this.open = undefined;
        return '';
      case 'modelMessageStopEvent':
        this.stopReason = event.stopReason;
        return '';
      case 'modelMetadataEvent':
        if (event.usage) this.usage = event.usage;
        return '';
      case 'modelContentBlockDeltaEvent':
        return this.delta(event.delta);
      default:
        return '';
    }
  }

  private delta(
    delta: Extract<ModelStreamEvent, { type: 'modelContentBlockDeltaEvent' }>['delta'],
  ): string {
    switch (delta.type) {
      case 'textDelta': {
        const part =
          this.open?.type === 'text' ? this.open : this.begin({ type: 'text', text: '' });
        part.text += delta.text;
        this.written += delta.text;
        return delta.text;
      }
      case 'toolUseInputDelta':
        if (this.open?.type === 'tool') this.open.input += delta.input;
        this.written += delta.input;
        return '';
      case 'reasoningContentDelta': {
        const part =
          this.open?.type === 'thinking'
            ? this.open
            : this.begin<Thinking>({ type: 'thinking', text: '' });
        part.text += delta.text ?? '';
        if (delta.signature) part.signature = delta.signature;
        if (delta.redactedContent) part.redacted = delta.redactedContent;
        this.written += delta.text ?? '';
        return '';
      }
      default:
        return '';
    }
  }

  private begin<P extends Part>(part: P): P {
    this.parts.push(part);
    this.open = part;
    return part;
  }

  toolCalls(): ToolCall[] {
    return this.parts.filter((part) => part.type === 'tool');
  }

  /**
   * The reply to send back with its tools' results, whole and in order: Claude refuses a request
   * that leaves out some of its thinking, also when the text of it is empty.
   */
  content(): ContentBlock[] {
    return this.parts.flatMap((part): ContentBlock[] => {
      if (part.type === 'tool') {
        const { id: toolUseId, name } = part;
        return [new ToolUseBlock({ toolUseId, name, input: parseInput(part.input) ?? {} })];
      }
      if (part.type === 'thinking') {
        const { text, signature, redacted } = part;
        return [
          new ReasoningBlock({
            text,
            ...(signature ? { signature } : {}),
            ...(redacted ? { redactedContent: redacted } : {}),
          }),
        ];
      }
      return part.text.trim() === '' ? [] : [new TextBlock(part.text)];
    });
  }
}

interface KnownTool {
  spec: ToolSpec;
  input: z.ZodObject;
  run: ChatTool['run'];
}

function toolTable(tools: ChatRunRequest['tools']): Map<string, KnownTool> {
  const table = new Map<string, KnownTool>();
  for (const tool of tools) {
    const { name, description } = tool;
    if (!TOOL_NAME.test(name) || table.has(name)) throw new Error(`invalid tool name: ${name}`);
    const input = z.strictObject(tool.inputSchema as z.ZodRawShape);
    // `input`: what the model may leave out (a default) is not listed as required.
    const { $schema: _, ...inputSchema } = z.toJSONSchema(input, { io: 'input' });
    const spec = { name, description, inputSchema } as ToolSpec;
    table.set(name, { spec, input, run: (value) => tool.run(value) });
  }
  return table;
}

/** What a tool call came to. `text` is the tool's own unless it `failed`: then it is ours. */
interface Found {
  text: string;
  failed: boolean;
  /** The tool never ran. */
  refused: boolean;
}

const NO_LOOKUPS_LEFT = 'Not looked up: no lookups are left for this message.';

const refuse = (text: string): Found => ({ text, failed: true, refused: true });

/** Runs one tool call, if the tool is on the list and its input passes. Never throws. */
async function lookUp(call: ToolCall, tools: Map<string, KnownTool>): Promise<Found> {
  const tool = tools.get(call.name);
  if (!tool) return refuse('There is no tool with that name.');
  const value = parseInput(call.input);
  if (!value) return refuse('The input was not a JSON object.');
  try {
    const input = await tool.input.safeParseAsync(value);
    if (!input.success) return refuse(inputProblem(input.error));
    return { text: await tool.run(input.data), failed: false, refused: false };
  } catch (error) {
    log('Chat tool failed', { tool: tool.spec.name, error: errorName(error) });
    return { text: 'Could not read that.', failed: true, refused: false };
  }
}

/** The model's input, or undefined when it isn't a JSON object. No input at all is an empty one. */
function parseInput(json: string): Record<string, never> | undefined {
  try {
    const value: unknown = JSON.parse(json.trim() || '{}');
    const isObject = typeof value === 'object' && value !== null && !Array.isArray(value);
    return isObject ? (value as Record<string, never>) : undefined;
  } catch {
    return undefined;
  }
}

/** For the model only, never a log: it can name what the model wrote. */
function inputProblem(error: z.ZodError): string {
  const [issue] = error.issues;
  const where = issue?.path.length ? ` (${issue.path.join('.')})` : '';
  return `The input was refused${where}: ${issue?.message ?? 'not valid'}`.slice(0, 300);
}

/** A tool result as the model reads it: a data block, at most `toolResultChars` and `maxBytes`. */
function resultText(found: Found | undefined, maxBytes: number): string {
  const text = found?.text ?? '';
  let shown = text.slice(0, CHAT_LIMITS.toolResultChars);
  for (let bytes = Buffer.byteLength(shown); bytes > maxBytes; bytes = Buffer.byteLength(shown)) {
    shown = shown.slice(0, Math.floor((shown.length * maxBytes) / bytes));
  }
  // Never half of a character that takes two.
  shown = shown.replace(/[\uD800-\uDBFF]$/, '');
  const block = dataBlock('tool_result', shown);
  return shown.length < text.length
    ? `${block}\nShortened: only the first ${shown.length} of ${text.length} characters are shown.`
    : block;
}

/** The work's result, or undefined as soon as the signal aborts. */
async function orAborted<T>(work: Promise<T>, signal: AbortSignal): Promise<T | undefined> {
  let stop = () => {};
  const aborted = new Promise<undefined>((resolve) => {
    stop = () => resolve(undefined);
  });
  signal.addEventListener('abort', stop, { once: true });
  if (signal.aborted) stop();
  try {
    return await Promise.race([aborted, work]);
  } finally {
    signal.removeEventListener('abort', stop);
  }
}

/**
 * How a provider says that a model can't use tools here. OpenAI's pages say it of gpt-6.1-terra
 * ("Tool calling requires the Responses API", 2026-12-23) without giving the error, so this reads
 * the wording; one it doesn't know is `model-refused`.
 */
const TOOLS = /\btools?\b|\bfunction(?:s|[ _-]call\w*)?\b|tool_choice/i;
const UNSUPPORTED = /not support|n['’]t support|unsupported|only supported|not available/i;
/** Our own mistake in a tool's schema, not the model's limit. */
const BAD_SCHEMA = /invalid schema|input_schema/i;
const OTHER_API = /v1\/responses|responses api|not a chat model/i;

function failureOf(error: unknown): ChatFailure {
  // Strands makes these two from the provider's message; the second keeps no status.
  if (error instanceof ContextWindowOverflowError) return 'too-long';
  const reason = invalidReason(error);
  if (reason === 'model-refused' || reason === 'model-not-found') {
    const text = error instanceof Error ? error.message : '';
    const noTools = TOOLS.test(text) && UNSUPPORTED.test(text) && !BAD_SCHEMA.test(text);
    if (noTools || OTHER_API.test(text)) return 'no-tool-use';
  }
  if (reason && reason !== 'check-failed') return reason;
  return error instanceof ModelThrottledError ? 'busy' : 'unavailable';
}

/** An error's class, never its message: that can quote the conversation, or a tool's input. */
function errorName(error: unknown): string {
  const name = error instanceof Error ? error.name : typeof error;
  return /^\w{1,64}$/.test(name) ? name : 'Error';
}

function log(message: string, detail: Record<string, string>): void {
  console.warn(JSON.stringify({ message, ...detail }));
}

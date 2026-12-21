import type { Message, ModelStreamEvent, StreamOptions } from '@strands-agents/sdk';
import {
  Agent,
  MaxTokensError,
  Model,
  ModelError,
  StructuredOutputError,
} from '@strands-agents/sdk';
import type { z } from 'zod';
import type { KeySource, ModelSource } from './models.js';
import { DATA_RULES } from './prompt.js';

/** Decision 0002: at most 3 model calls per task call, whatever the other limits say. */
export const MAX_TURNS = 3;

/** Upper bounds a task's own limits must stay within. */
export const LIMIT_BOUNDS = { maxTokens: 4_000, totalTokens: 60_000, timeoutMs: 120_000 } as const;

export interface TaskLimits {
  /** Output tokens per model call (the provider stops there). */
  maxTokens: number;
  /** Input plus output tokens across the task call; checked between calls. */
  totalTokens: number;
  /** Wall-clock limit for the whole task call. */
  timeoutMs: number;
}

/** A task is a versioned prompt, a strict zod schema, and its limits (decision 0009). */
export interface Task<I, O> {
  readonly name: string;
  readonly version: number;
  readonly system: string;
  readonly schema: z.ZodType<O>;
  readonly limits: TaskLimits;
  /** Builds the user message. Untrusted text must go through dataBlock(). */
  prompt(input: I): string;
}

const TASK_NAME = /^[a-z][a-z0-9-]{0,31}$/;

export function defineTask<I, O>(task: Task<I, O>): Task<I, O> {
  if (!TASK_NAME.test(task.name)) throw new Error(`invalid task name: ${task.name}`);
  if (!Number.isInteger(task.version) || task.version < 1)
    throw new Error(`invalid version: ${task.version}`);
  for (const key of Object.keys(LIMIT_BOUNDS) as (keyof TaskLimits)[]) {
    const value = task.limits[key];
    if (!Number.isInteger(value) || value < 1 || value > LIMIT_BOUNDS[key]) {
      throw new Error(`${task.name}: limit ${key}=${value} outside 1..${LIMIT_BOUNDS[key]}`);
    }
  }
  return task;
}

/** `relevance@v1`: stored with every result, so results can be compared per prompt version. */
export function promptVersion(task: Task<unknown, unknown>): string {
  return `${task.name}@v${task.version}`;
}

export type PartialReason =
  | 'turn-limit'
  | 'token-limit'
  /** #550: one reply was cut off at maxTokens; the same input would end the same way. */
  | 'output-limit'
  | 'timeout'
  | 'cancelled'
  | 'no-structured-output';

export interface TaskUsage {
  calls: number;
  inputTokens: number;
  outputTokens: number;
}

interface ResultBase {
  task: string;
  promptVersion: string;
  keySource: KeySource;
  provider: string;
  modelId: string;
  usage: TaskUsage;
  /** Replies that were not valid output (prompt-injection rule 7 counts these). */
  rejectedOutputs: number;
  /**
   * #550: which fields made those replies invalid (`experience[].title: too_small`), so a run that
   * failed can be explained from its log. Field names and codes only, never what the model wrote.
   */
  rejectedFields?: string[];
  durationMs: number;
}

export type TaskResult<O> =
  | (ResultBase & { status: 'ok'; output: O })
  | (ResultBase & { status: 'partial'; reason: PartialReason });

const NOT_JSON = 'not JSON';
const CUT_OFF = 'cut off at the output limit';

/**
 * The stream, ended as soon as the signal aborts, whatever the provider does: Strands' Anthropic
 * model never passes the signal on, so a stalled reply would outlive the call's timeout (#550).
 */
async function* untilAborted<T>(stream: AsyncIterable<T>, signal?: AbortSignal): AsyncIterable<T> {
  if (!signal) {
    yield* stream;
    return;
  }
  let stop = () => {};
  const aborted = new Promise<never>((_, reject) => {
    stop = () => reject(new Error('The model call was stopped'));
  });
  // Handled in the race; an abort after the stream ended must not be an unhandled rejection.
  aborted.catch(() => {});
  signal.addEventListener('abort', stop, { once: true });
  if (signal.aborted) stop();
  const iterator = stream[Symbol.asyncIterator]();
  let ended = false;
  try {
    while (true) {
      const next = await Promise.race([iterator.next(), aborted]);
      if (next.done) {
        ended = true;
        return;
      }
      yield next.value;
    }
  } finally {
    signal.removeEventListener('abort', stop);
    // Not awaited: a stalled stream may never answer.
    if (!ended) void Promise.resolve(iterator.return?.()).catch(() => {});
  }
}

/** At most this many rejected fields are kept for the log (a broken or cut-off reply always is). */
const REJECTED_FIELDS_MAX = 10;

/** Counts every model call and its tokens, whatever way the call ends. */
class MeteredModel extends Model {
  readonly usage: TaskUsage = { calls: 0, inputTokens: 0, outputTokens: 0 };
  /** Why replies were not valid output (ResultBase.rejectedFields). */
  readonly rejected = new Set<string>();
  /** The last reply's tool input so far: '' when it wrote none (plain text, reasoning). */
  private reply = '';
  /** The last reply filled in the schema tool, but not with JSON. */
  notJson = false;

  constructor(
    private readonly inner: Model,
    private readonly schema: z.ZodType,
  ) {
    super();
  }

  private check(reply: string): void {
    this.notJson = false;
    let value: unknown;
    try {
      value = JSON.parse(reply);
    } catch {
      this.notJson = true;
      this.reject(NOT_JSON);
      return;
    }
    for (const { path, code } of this.schema.safeParse(value).error?.issues ?? []) {
      const field = path.map((p) => (typeof p === 'number' ? '[]' : `.${String(p)}`)).join('');
      this.reject(`${field.replace(/^\./, '') || 'reply'}: ${code}`);
    }
  }

  /** The reply was cut off: named only when it was filling in the fields, not writing text. */
  cutOff(): void {
    if (this.reply !== '') this.reject(CUT_OFF);
  }

  private reject(why: string): void {
    const whole = why === NOT_JSON || why === CUT_OFF;
    if (whole || this.rejected.size < REJECTED_FIELDS_MAX) this.rejected.add(why);
  }

  override get modelId(): string | undefined {
    return this.inner.modelId;
  }

  updateConfig(config: never): void {
    this.inner.updateConfig(config);
  }

  getConfig() {
    return this.inner.getConfig();
  }

  async *stream(messages: Message[], options?: StreamOptions): AsyncIterable<ModelStreamEvent> {
    this.usage.calls += 1;
    this.reply = '';
    for await (const event of untilAborted(
      this.inner.stream(messages, options),
      options?.cancelSignal,
    )) {
      if (event.type === 'modelMetadataEvent' && event.usage) {
        this.usage.inputTokens += event.usage.inputTokens ?? 0;
        this.usage.outputTokens += event.usage.outputTokens ?? 0;
      }
      if (event.type === 'modelContentBlockDeltaEvent' && event.delta.type === 'toolUseInputDelta')
        this.reply += event.delta.input;
      if (event.type === 'modelContentBlockStopEvent' && this.reply !== '') this.check(this.reply);
      yield event;
    }
  }
}

const PARTIAL_REASONS: Record<string, PartialReason> = {
  limitTurns: 'turn-limit',
  limitTotalTokens: 'token-limit',
  limitOutputTokens: 'token-limit',
};

/**
 * Runs one task call with fixed limits (decision 0002):
 * - at most MAX_TURNS model calls; invalid output goes back to the model while turns remain;
 * - at most maxTokens output per call, totalTokens across the call, and timeoutMs;
 * - the only tool is the schema tool (prompt-injection rule 2), and no retries: the queue owns
 *   them, and the caller stores the result so a retried message never repeats a finished call.
 * At a limit it returns `partial` with the reason; there is no output to keep, since only valid
 * output is ever returned. Provider errors (throttling, access) are thrown for the queue.
 */
export async function runTask<I, O>(
  task: Task<I, O>,
  input: I,
  source: ModelSource,
  options: { signal?: AbortSignal } = {},
): Promise<TaskResult<O>> {
  const started = Date.now();
  const model = new MeteredModel(source.create({ maxTokens: task.limits.maxTokens }), task.schema);
  const timeout = AbortSignal.timeout(task.limits.timeoutMs);
  const cancelSignal = options.signal ? AbortSignal.any([timeout, options.signal]) : timeout;
  const agent = new Agent({
    model,
    systemPrompt: `${task.system}\n\n${DATA_RULES}`,
    tools: [],
    structuredOutputSchema: task.schema,
    retryStrategy: null,
    printer: false,
  });

  const base = (): ResultBase => ({
    task: task.name,
    promptVersion: promptVersion(task),
    keySource: source.keySource,
    provider: source.provider,
    modelId: source.modelId,
    usage: { ...model.usage },
    rejectedOutputs: 0,
    ...(model.rejected.size > 0 ? { rejectedFields: [...model.rejected] } : {}),
    durationMs: Date.now() - started,
  });
  const partial = (reason: PartialReason): TaskResult<O> => {
    const result = base();
    return { ...result, rejectedOutputs: result.usage.calls, status: 'partial', reason };
  };

  try {
    const result = await agent.invoke(task.prompt(input), {
      cancelSignal,
      limits: {
        turns: MAX_TURNS,
        outputTokens: MAX_TURNS * task.limits.maxTokens,
        totalTokens: task.limits.totalTokens,
      },
    });
    const parsed =
      result.structuredOutput === undefined
        ? undefined
        : task.schema.safeParse(result.structuredOutput);
    if (parsed?.success) {
      const ok = base();
      return { ...ok, rejectedOutputs: ok.usage.calls - 1, status: 'ok', output: parsed.data };
    }
    if (cancelSignal.aborted) return partial(timeout.aborted ? 'timeout' : 'cancelled');
    return partial(PARTIAL_REASONS[result.stopReason] ?? 'no-structured-output');
  } catch (error) {
    if (cancelSignal.aborted) return partial(timeout.aborted ? 'timeout' : 'cancelled');
    if (error instanceof StructuredOutputError) return partial('no-structured-output');
    // #550: the model answered, but its reply was cut off or broken. The same input would end the
    // same way, so this is a result (counted and stored), not an error for the queue to repeat.
    if (error instanceof MaxTokensError) {
      model.cutOff();
      return partial('output-limit');
    }
    if (error instanceof ModelError && model.notJson) return partial('no-structured-output');
    throw error;
  }
}

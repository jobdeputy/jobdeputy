import { setTimeout as sleep } from 'node:timers/promises';
import type { Message, ModelStreamEvent, StreamOptions } from '@strands-agents/sdk';
import { Model } from '@strands-agents/sdk';
import type { ModelSource } from './models.js';

/** Strands' name for the schema tool that structured output asks the model to call. */
export const SCHEMA_TOOL = 'strands_structured_output';

/** One scripted reply: a call to a tool (the schema tool by default), plain text, or a hang. */
export type StubReply =
  | {
      tool: unknown;
      name?: string;
      /** Further calls in the same reply (the in-app chat's lookups, #857). */
      also?: { name: string; tool: unknown }[];
      tokens?: { input: number; output: number };
    }
  /**
   * `cutOff`: stopped at the output limit. `pauseMs`: written a word at a time with this pause
   * between them, so a deployed test can tell a stream from a whole answer.
   */
  | {
      text: string;
      cutOff?: boolean;
      pauseMs?: number;
      tokens?: { input: number; output: number };
    }
  | { hangMs: number };

const stopReasonOf = (reply: StubReply) =>
  'text' in reply ? (reply.cutOff ? 'maxTokens' : 'endTurn') : 'toolUse';

export type StubScript = (call: number, messages: Message[]) => StubReply;

/**
 * A scripted model for unit and integration tests: never calls a provider and costs nothing.
 * `calls` and `maxTokensSeen` let tests check what runTask asked for.
 */
export class StubModel extends Model {
  calls = 0;
  private config: { modelId: string; maxTokens?: number } = { modelId: 'stub' };

  constructor(private readonly script: StubScript) {
    super();
  }

  updateConfig(config: { modelId: string; maxTokens?: number }): void {
    Object.assign(this.config, config);
  }

  getConfig() {
    return this.config;
  }

  async *stream(messages: Message[], options?: StreamOptions): AsyncIterable<ModelStreamEvent> {
    const reply = this.script(this.calls++, messages);
    if ('hangMs' in reply) {
      await new Promise<void>((resolve) => {
        if (options?.cancelSignal?.aborted) return resolve();
        const timer = setTimeout(resolve, reply.hangMs);
        options?.cancelSignal?.addEventListener('abort', () => {
          clearTimeout(timer);
          resolve();
        });
      });
      if (options?.cancelSignal?.aborted) throw new Error('aborted');
      return;
    }
    const tokens = reply.tokens ?? { input: 100, output: 50 };
    yield { type: 'modelMessageStartEvent', role: 'assistant' };
    if ('text' in reply) {
      const parts = reply.pauseMs ? reply.text.split(/(?<= )/) : [reply.text];
      for (const [i, text] of parts.entries()) {
        if (i > 0) await sleep(reply.pauseMs, undefined, { signal: options?.cancelSignal });
        yield { type: 'modelContentBlockDeltaEvent', delta: { type: 'textDelta', text } };
      }
      yield { type: 'modelContentBlockStopEvent' };
    } else {
      const calls = [{ name: reply.name ?? SCHEMA_TOOL, tool: reply.tool }, ...(reply.also ?? [])];
      for (const [i, { name, tool }] of calls.entries()) {
        const toolUseId = `stub-${this.calls}${i > 0 ? `-${i}` : ''}`;
        yield {
          type: 'modelContentBlockStartEvent',
          start: { type: 'toolUseStart', name, toolUseId },
        };
        yield {
          type: 'modelContentBlockDeltaEvent',
          delta: { type: 'toolUseInputDelta', input: JSON.stringify(tool) },
        };
        yield { type: 'modelContentBlockStopEvent' };
      }
    }
    yield { type: 'modelMessageStopEvent', stopReason: stopReasonOf(reply) };
    yield {
      type: 'modelMetadataEvent',
      usage: {
        inputTokens: tokens.input,
        outputTokens: tokens.output,
        totalTokens: tokens.input + tokens.output,
      },
      metrics: { latencyMs: 1 },
    };
  }
}

/** A ModelSource backed by one StubModel, shared by every task call of the run. */
export function stubSource(
  script: StubScript,
): ModelSource & { model: StubModel; maxTokensSeen: number[] } {
  const model = new StubModel(script);
  const maxTokensSeen: number[] = [];
  return {
    keySource: 'platform',
    provider: 'stub',
    modelId: 'stub',
    model,
    maxTokensSeen,
    create: ({ maxTokens }) => {
      maxTokensSeen.push(maxTokens);
      return model;
    },
  };
}

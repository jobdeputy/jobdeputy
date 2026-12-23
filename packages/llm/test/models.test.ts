import { Message, type Model, TextBlock } from '@strands-agents/sdk';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { resolveModel } from '../src/models.js';

/** What the model sends to its provider: the real Strands and SDK code, with only the network faked. */
async function sent(provider: 'openai' | 'anthropic', modelId: string) {
  const bodies: Record<string, unknown>[] = [];
  vi.stubGlobal('fetch', async (_url: unknown, init?: RequestInit) => {
    bodies.push(JSON.parse(String(init?.body ?? '{}')));
    return new Response(JSON.stringify({ error: { message: 'no' } }), {
      status: 400,
      headers: { 'content-type': 'application/json' },
    });
  });
  const model: Model = resolveModel({
    source: 'own',
    provider,
    modelId,
    apiKey: `sk-test-${'x'.repeat(16)}`,
  }).create({ maxTokens: 100 });
  const messages = [new Message({ role: 'user', content: [new TextBlock('Hello')] })];
  await expect(async () => {
    for await (const _ of model.stream(messages)) {
      // The fake answers 400: only the request matters.
    }
  }).rejects.toThrow();
  return bodies[0];
}

describe('a person’s own model', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('asks a gpt-6 model for no reasoning, which its tool calls need (#979)', async () => {
    expect(await sent('openai', 'gpt-6-luna')).toMatchObject({
      model: 'gpt-6-luna',
      reasoning_effort: 'none',
      max_completion_tokens: 100,
    });
    expect(await sent('openai', 'gpt-6.1-terra')).toMatchObject({ reasoning_effort: 'none' });
  });

  it('sends no such setting to other models, which may refuse it', async () => {
    for (const modelId of ['gpt-5.4-nano', 'gpt-4o-mini', 'gpt-60'])
      expect(await sent('openai', modelId), modelId).not.toHaveProperty('reasoning_effort');
    expect(await sent('anthropic', 'claude-haiku-4-5')).not.toHaveProperty('reasoning_effort');
  });
});

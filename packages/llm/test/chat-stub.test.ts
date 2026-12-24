import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { type ChatRunEvent, runChat } from '../src/chat.js';
import { chatSystemPrompt } from '../src/chat-prompt.js';
import { CHAT_STUB_PAUSE_MS, stubChatSource } from '../src/chat-stub.js';

async function ask(message: string) {
  const events: ChatRunEvent[] = [];
  for await (const event of runChat(
    {
      system: chatSystemPrompt({ today: '2026-12-23' }),
      conversation: [],
      message,
      tools: [
        {
          name: 'find',
          description: 'Finds.',
          inputSchema: { id: z.string().optional() },
          run: async (input) => `found ${JSON.stringify(input)}`,
        },
      ],
      signal: new AbortController().signal,
    },
    stubChatSource('stub-model'),
  )) {
    events.push(event);
  }
  return {
    events,
    text: events.flatMap((e) => (e.type === 'text' ? [e.text] : [])),
  };
}

describe('the stub provider in the in-app chat (#857, dev stacks only)', () => {
  it('calls the tool a message names, and answers with what it found', async () => {
    const { events, text } = await ask('look up find {"id":"a"}');
    expect(text.join('')).toContain('found {"id":"a"}');
    expect(events.at(-1)).toMatchObject({
      type: 'done',
      result: { status: 'ok', provider: 'stub', usage: { calls: 2, toolCalls: 1 } },
    });
    expect((await ask('look up find')).text.join('')).toContain('found {}');
    const both = await ask('look up find {"id":"a"}\nlook up find {"id":"b"}');
    for (const id of ['a', 'b']) {
      expect(both.text.join('')).toContain(`found {"id":"${id}"}`);
    }
    expect(both.events.at(-1)).toMatchObject({ result: { usage: { calls: 2, toolCalls: 2 } } });
  });

  it('answers anything else a word at a time, with pauses', async () => {
    const started = Date.now();
    const { text } = await ask('Hello');
    expect(text.length).toBeGreaterThan(4);
    expect(text.join('')).toBe('The stub model has nothing to add.');
    // A timer may fire a little early.
    expect(Date.now() - started).toBeGreaterThan((text.length - 2) * CHAT_STUB_PAUSE_MS);
  });
});

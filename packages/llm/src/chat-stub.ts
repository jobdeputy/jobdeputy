import type { Message } from '@strands-agents/sdk';
import type { ModelSource } from './models.js';
import { StubModel } from './stub-model.js';

/** Between two words of an answer. */
export const CHAT_STUB_PAUSE_MS = 100;

/**
 * Dev stacks only (never prod): what the pretend `stub` provider (T08b2) answers in the in-app chat
 * (#857), so an integration test drives `runChat` and its tools without calling a provider.
 * - `look up <tool> <JSON input>`, one a line: calls those tools (the input may be left out), then
 *   answers with what they found, word for word.
 * - Any other message: one fixed sentence.
 */
export function stubChatSource(modelId: string): ModelSource {
  return {
    keySource: 'own',
    provider: 'stub',
    modelId,
    create: () =>
      new StubModel((_, messages) => {
        const last = messages.at(-1);
        const found = (last?.content ?? []).flatMap((block) =>
          block.type === 'toolResultBlock' ? block.content.map(textOf) : [],
        );
        if (found.length > 0) return { text: `Found: ${found.join('')}` };
        const asked = (last?.content ?? []).map(textOf).join('');
        const [first, ...also] = [...asked.matchAll(LOOK_UP)].map(([, name = '', input]) => ({
          name,
          tool: input ? JSON.parse(input) : {},
        }));
        if (first) return { ...first, also };
        return { text: 'The stub model has nothing to add.', pauseMs: CHAT_STUB_PAUSE_MS };
      }),
  };
}

const LOOK_UP = /^look up (\w+)(?:[ \t]+(\{.*\}))?$/gm;

const textOf = (block: Message['content'][number] | { type: string }): string =>
  block.type === 'textBlock' && 'text' in block ? String(block.text) : '';

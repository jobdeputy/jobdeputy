import { fireEvent, screen, within } from '@testing-library/react';
import { vi } from 'vitest';
import type { ApiClient } from '../src/lib/api/client.ts';
import { createFakeApi } from '../src/lib/api/fake.ts';
import { createFakeChat, type FakeAnswer } from '../src/lib/api/fake-chat.ts';
import { createFakeAuth } from '../src/lib/auth/fake.ts';
import type { ChatEndpoint } from '../src/lib/chat/stream.ts';
import { renderApp } from './render-app.tsx';

/** #857: the app with its chat open, for the tests of the chat (Chat, ChatCard). */

export function wide(matches: boolean) {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: matches && query === '(min-width: 1280px)',
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
}

// From repeated letters, so no secret scanner mistakes it for a real key.
export const KEY = `sk-test-${'x'.repeat(24)}1234`;
export const EMAIL = 'alex@example.com';
export const KEPT = `jobdeputy.chat:fake-id-${EMAIL}`;

export async function withKey(
  api: ApiClient,
  { apiKey = KEY, chatConsent = true, choose = true } = {},
) {
  await api.request('PUT', '/me/ai-keys/openai', {
    apiKey,
    modelId: 'gpt-6-luna',
    consent: true,
    chatConsent,
  });
  if (choose) await api.request('PUT', '/me/ai-settings', { defaultSource: 'openai', version: 0 });
}

/** The app of someone set up, on Today, its chat opened. */
export async function openChat({
  answer = null,
  setUp = (api) => withKey(api),
  chat,
  checkMs = 0,
  open = true,
}: {
  answer?: FakeAnswer | null;
  setUp?: (api: ApiClient) => Promise<unknown>;
  chat?: ChatEndpoint | null;
  checkMs?: number;
  open?: boolean;
} = {}) {
  const auth = createFakeAuth({ delay: 0, signedInAs: EMAIL });
  const api = createFakeApi({ delay: 0, crawlMs: 0, checkMs });
  await api.request('PUT', '/me/profile', { version: 0, firstName: 'Alex', lastName: 'Morgan' });
  await setUp(api);
  const how = { answer };
  const fake = createFakeChat({ api, delay: 0, answer: () => how.answer });
  const endpoint = chat === undefined ? { ...fake, fetch: vi.fn(fake.fetch) } : chat;
  window.history.replaceState(null, '', '/today');
  const view = await renderApp(auth, {}, api, { chat: async () => endpoint });
  // The menu's own (the header has one by the same name, from the larger screens).
  if (open) fireEvent.click(await menuChat());
  return { api, auth, how, fetch: endpoint?.fetch as ReturnType<typeof vi.fn>, ...view };
}

/**
 * The chat's button in the phone's menu bar, the last of the menu's "Ask deputy" buttons (the side
 * menu, from 768px, has its own; #1219: one name for the chat everywhere). The test page has no
 * CSS, so both are there.
 */
export const barChat = (hidden = false) =>
  within(screen.getByRole('navigation', { name: 'Primary', hidden }))
    .getAllByRole('button', { name: 'Ask deputy', hidden })
    .at(-1) as HTMLElement;
export const menuChat = async () => {
  await screen.findByRole('navigation', { name: 'Primary' });
  return barChat();
};

export const panel = () => screen.getByRole('dialog', { name: 'Ask deputy' });
export const box = () => within(panel()).findByRole('textbox', { name: 'Your message' });

export async function ask(message: string) {
  const field = await box();
  fireEvent.change(field, { target: { value: message } });
  fireEvent.keyDown(field, { key: 'Enter' });
}

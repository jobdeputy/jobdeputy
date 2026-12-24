import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { problemWords } from '../src/components/chat/words.ts';
import { copy } from '../src/copy/index.ts';
import { setChatConsent } from '../src/lib/api/ai.ts';
import type { ApiClient } from '../src/lib/api/client.ts';
import { createFakeApi } from '../src/lib/api/fake.ts';
import { createFakeChat, type FakeAnswer } from '../src/lib/api/fake-chat.ts';
import { createFakeAuth } from '../src/lib/auth/fake.ts';
import type { ChatEndpoint } from '../src/lib/chat/stream.ts';
import { ANSWER_LIMIT_MS } from '../src/lib/chat/use-chat.ts';
import { renderApp } from './render-app.tsx';

/** #857: the in-app chat's button, its panel and each of its states (docs/flows/chat.md). */

beforeEach(() => {
  // The panel over the page, as on a phone; `wide` puts it beside.
  wide(false);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  sessionStorage.clear();
  localStorage.clear();
  window.history.replaceState(null, '', '/');
});

function wide(matches: boolean) {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: matches && query === '(min-width: 1280px)',
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
}

// From repeated letters, so no secret scanner mistakes it for a real key.
const KEY = `sk-test-${'x'.repeat(24)}1234`;
const EMAIL = 'alex@example.com';
const KEPT = `jobdeputy.chat:fake-id-${EMAIL}`;

async function withKey(api: ApiClient, { apiKey = KEY, chatConsent = true, choose = true } = {}) {
  await api.request('PUT', '/me/ai-keys/openai', {
    apiKey,
    modelId: 'gpt-6-luna',
    consent: true,
    chatConsent,
  });
  if (choose) await api.request('PUT', '/me/ai-settings', { defaultSource: 'openai', version: 0 });
}

/** The app of someone set up, on Today, its chat opened. */
async function openChat({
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
  const api = createFakeApi({ delay: 0, checkMs });
  await api.request('PUT', '/me/profile', { version: 0, firstName: 'Alex', lastName: 'Morgan' });
  await setUp(api);
  const how = { answer };
  const fake = createFakeChat({ api, delay: 0, answer: () => how.answer });
  const endpoint = chat === undefined ? { ...fake, fetch: vi.fn(fake.fetch) } : chat;
  window.history.replaceState(null, '', '/today');
  const view = await renderApp(auth, {}, api, { chat: async () => endpoint });
  if (open) fireEvent.click(await screen.findByRole('button', { name: 'Chat' }));
  return { api, auth, how, fetch: endpoint?.fetch as ReturnType<typeof vi.fn>, ...view };
}

const panel = () => screen.getByRole('dialog', { name: 'Chat' });
const box = () => within(panel()).findByRole('textbox', { name: 'Your message' });

async function ask(message: string) {
  const field = await box();
  fireEvent.change(field, { target: { value: message } });
  fireEvent.keyDown(field, { key: 'Enter' });
}
const sent = (fetch: ReturnType<typeof vi.fn>, call: number) =>
  JSON.parse(fetch.mock.calls[call]?.[1].body);

describe('where the chat is', () => {
  it('is nowhere on a site without it (prod)', async () => {
    const { auth } = await openChat({ chat: null, open: false });
    const asked = vi.spyOn(auth, 'userId');
    await act(async () => {});
    expect(screen.queryByRole('button', { name: 'Chat' })).toBeNull();
    expect(asked).not.toHaveBeenCalled();
  });

  it('opens from the menu over the page, and gives the focus back', async () => {
    await openChat();
    const button = document.querySelector('[data-chat-entry]') as HTMLElement;
    expect(button.closest('nav')?.getAttribute('aria-label')).toBe('Primary');
    expect(button.getAttribute('aria-expanded')).toBe('true');
    // Straight to the box, once the key is known to work.
    const field = await box();
    await waitFor(() => expect(document.activeElement).toBe(field));
    fireEvent.keyDown(field, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(button));
    expect(button.getAttribute('aria-expanded')).toBe('false');
  });

  it('stands beside the page on a wide screen, which makes room for it', async () => {
    wide(true);
    await openChat();
    const beside = screen.getByRole('complementary', { name: 'Chat' });
    const room = () => document.documentElement.style.getPropertyValue('--chat-width');
    expect(room()).toBe('400px');
    // The page stays in use.
    expect(screen.getByRole('heading', { level: 1 })).toBeTruthy();
    await within(beside).findByRole('textbox');
    fireEvent.keyDown(within(beside).getByRole('textbox'), { key: 'Escape' });
    expect(screen.queryByRole('complementary', { name: 'Chat' })).toBeNull();
    expect(room()).toBe('');
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Chat' }));
  });
});

describe('before a key can answer', () => {
  it.each([
    ['no key', async () => {}, 'Add your own AI key to chat.', 'Add your key'],
    [
      'a key that isn’t chosen',
      (api: ApiClient) => withKey(api, { choose: false }),
      'To chat, choose your own key as your AI model.',
      'Choose your key',
    ],
    [
      'a key that failed its check',
      async (api: ApiClient) => {
        await withKey(api);
        await withKey(api, { apiKey: `${KEY}-wrong`, choose: false });
      },
      `Your OpenAI key doesn’t work. ${copy.aiPage.keys.reasons.rejected}`,
      'Fix your key',
    ],
  ])('says the one next step: %s', async (_, setUp, line, action) => {
    const { fetch } = await openChat({ setUp });
    expect(await within(panel()).findByText(line)).toBeTruthy();
    expect(within(panel()).queryByRole('textbox')).toBeNull();
    // The ready asks work all the same: plain links.
    const asks = within(panel()).getByRole('list', { name: 'Go straight to it' });
    expect(
      within(asks)
        .getAllByRole('link')
        .map((link) => [link.textContent, link.getAttribute('href')]),
    ).toEqual([
      ['What should I apply to today?', '/matches'],
      ['What is waiting on me?', '/today'],
      ['Tailor my résumé', '/matches'],
    ]);
    fireEvent.click(within(panel()).getByRole('link', { name: action }));
    await waitFor(() => expect(window.location.pathname).toBe('/settings/ai'));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(fetch).not.toHaveBeenCalled();
  });

  it('waits for a key that is being checked', async () => {
    await openChat({ checkMs: 60_000 });
    const line = 'Your OpenAI key is being checked. You can chat as soon as it’s ready.';
    expect(await within(panel()).findByText(line)).toBeTruthy();
    expect(within(panel()).queryByRole('textbox')).toBeNull();
  });

  it('asks for the agreement, in the words of the key’s form, then chats', async () => {
    const { api } = await openChat({ setUp: (at) => withKey(at, { chatConsent: false }) });
    const tick = await within(panel()).findByRole('checkbox', {
      name: copy.aiPage.keys.form.consentWithChat.replace('{provider}', 'OpenAI'),
    });
    expect((tick as HTMLInputElement).checked).toBe(false);
    fireEvent.click(within(panel()).getByRole('button', { name: 'Start chatting' }));
    expect((await within(panel()).findByRole('alert')).textContent).toBe(
      'Tick this to chat: what you write goes to OpenAI.',
    );
    fireEvent.click(tick);
    fireEvent.click(within(panel()).getByRole('button', { name: 'Start chatting' }));
    expect(await box()).toBeTruthy();
    const { keys } = await api.request<{ keys: object[] }>('GET', '/me/ai-keys');
    expect(keys).toEqual([expect.objectContaining({ chatConsentAt: expect.any(String) })]);
  });

  it('says when the key couldn’t be read, and reads it again', async () => {
    let down = true;
    await openChat({
      setUp: async (api) => {
        await withKey(api);
        const { request } = api;
        api.request = (method, path, ...rest) =>
          down && path === '/me/ai-keys'
            ? Promise.reject(new Error('down'))
            : request(method, path, ...rest);
      },
    });
    expect(await within(panel()).findByText(/Your chat didn’t load/)).toBeTruthy();
    down = false;
    fireEvent.click(within(panel()).getByRole('button', { name: 'Try again' }));
    expect(await box()).toBeTruthy();
  });
});

describe('a conversation', () => {
  it('shows the answer as it arrives, whole at the end, and reads it out once', async () => {
    const { fetch } = await openChat();
    await ask('  What should I apply to?  ');
    expect(((await box()) as HTMLTextAreaElement).value).toBe('');
    expect(within(panel()).getByText('What should I apply to?')).toBeTruthy();
    const link = await within(panel()).findByRole('link', { name: 'Jobs for you' });
    expect(link.getAttribute('href')).toBe('/matches');
    await within(panel()).findByRole('button', { name: 'Send' });
    expect(sent(fetch, 0)).toEqual({ message: 'What should I apply to?', conversation: [] });
    await waitFor(() =>
      expect(
        within(panel())
          .getAllByRole('status')
          .some((status) =>
            status.textContent?.includes('today:\n1. Senior Backend Engineer at Acme'),
          ),
      ).toBe(true),
    );
    // The next message carries what was said.
    await ask('And after that?');
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
    expect(sent(fetch, 1).conversation).toEqual([
      { role: 'user', text: 'What should I apply to?' },
      { role: 'assistant', text: expect.stringContaining('Two jobs fit you best today:') },
    ]);
  });

  it('stops where it is told to, and goes on from there', async () => {
    const { how } = await openChat({ answer: 'slow' });
    await ask('Hello');
    await within(panel()).findByText('Senior Backend Engineer');
    fireEvent.click(within(panel()).getByRole('button', { name: 'Stop' }));
    expect(within(panel()).getAllByText('You stopped this answer.')).toBeTruthy();
    expect(within(panel()).getByText('Senior Backend Engineer')).toBeTruthy();
    expect(within(panel()).queryByRole('button', { name: 'Try again' })).toBeNull();
    how.answer = null;
    await ask('Go on');
    expect(await within(panel()).findByRole('link', { name: 'Jobs for you' })).toBeTruthy();
  });

  it('keeps a half answer when it breaks off, and asks it again in its place', async () => {
    const { how, fetch } = await openChat({ answer: 'chat-busy' });
    await ask('Hello');
    const failed = await within(panel()).findByText(/This answer isn’t complete\./);
    expect(failed.textContent).toBe(
      'This answer isn’t complete. Your AI provider is busy. Try again in a minute.',
    );
    expect(within(panel()).getByText('Senior Backend Engineer')).toBeTruthy();
    how.answer = null;
    fireEvent.click(within(panel()).getByRole('button', { name: 'Try again' }));
    await within(panel()).findByRole('link', { name: 'Jobs for you' });
    expect(within(panel()).queryByText(/This answer isn’t complete/)).toBeNull();
    expect(within(panel()).getAllByText('Hello')).toHaveLength(1);
    expect(sent(fetch, 1)).toEqual({ message: 'Hello', conversation: [] });
  });

  it('asks for the agreement again when it was taken back elsewhere', async () => {
    const { api } = await openChat();
    await box();
    await setChatConsent(api, 'openai', false);
    await ask('Hello');
    expect(await within(panel()).findByRole('button', { name: 'Start chatting' })).toBeTruthy();
    expect(within(panel()).getByText(copy.chat.problems['chat-needs-agreement'])).toBeTruthy();
    // The message is still there.
    expect(within(panel()).getByText('Hello')).toBeTruthy();
  });

  it('signs in again when the session has ended', async () => {
    const { auth } = await openChat({ answer: 'signed-out' });
    const again = vi.spyOn(auth, 'signInAgain').mockResolvedValue();
    await ask('Hello');
    fireEvent.click(await within(panel()).findByRole('button', { name: 'Sign in again' }));
    expect(again).toHaveBeenCalledOnce();
  });

  it('gives up on an answer that never ends', async () => {
    const limits: (() => void)[] = [];
    const timers = globalThis.setTimeout;
    vi.spyOn(globalThis, 'setTimeout').mockImplementation(((run: () => void, ms?: number) => {
      if (ms === ANSWER_LIMIT_MS) limits.push(run);
      return timers(run, ms === ANSWER_LIMIT_MS ? 2 ** 30 : ms);
    }) as typeof setTimeout);
    await openChat({ answer: 'slow' });
    await ask('Hello');
    await within(panel()).findByText('Senior Backend Engineer');
    act(() => limits[0]?.());
    expect(await within(panel()).findByText(/The answer was cut off\. Try again\./)).toBeTruthy();
    vi.restoreAllMocks();
  });

  it('counts near the longest message, and takes no more', async () => {
    await openChat();
    const field = (await box()) as HTMLTextAreaElement;
    expect(field.maxLength).toBe(2_000);
    fireEvent.change(field, { target: { value: 'x'.repeat(1_799) } });
    expect(within(panel()).queryByText(/characters? left/)).toBeNull();
    fireEvent.change(field, { target: { value: 'x'.repeat(1_999) } });
    expect(within(panel()).getByText('1 character left')).toBeTruthy();
    fireEvent.change(field, { target: { value: 'x'.repeat(2_000) } });
    expect(within(panel()).getByText(/longest a message can be: 2,000 characters/)).toBeTruthy();
  });

  it('sends nothing empty, nor on Shift and Enter, nor while a word is being picked', async () => {
    const { fetch } = await openChat();
    const field = await box();
    fireEvent.change(field, { target: { value: '   ' } });
    fireEvent.keyDown(field, { key: 'Enter' });
    fireEvent.click(within(panel()).getByRole('button', { name: 'Send' }));
    fireEvent.change(field, { target: { value: 'नौकरी' } });
    fireEvent.keyDown(field, { key: 'Enter', shiftKey: true });
    fireEvent.keyDown(field, { key: 'Enter', isComposing: true });
    fireEvent.keyDown(field, { key: 'Enter', keyCode: 229 });
    expect(fetch).not.toHaveBeenCalled();
  });

  it('says once that older messages are left out', async () => {
    const { fetch } = await openChat();
    for (let count = 1; count <= 12; count += 1) {
      await ask(`Question ${count}`);
      await within(panel()).findByRole('button', { name: 'Stop' });
      await within(panel()).findByRole('button', { name: 'Send' });
    }
    expect(sent(fetch, 11).conversation).toHaveLength(20);
    expect(within(panel()).getAllByText(copy.chat.notices.older_dropped)).toHaveLength(1);
  });

  it.each([
    ['partial', copy.chat.notices.partial],
    ['cut_short', copy.chat.notices.cut_short],
    ['thinking', copy.chat.problems.empty],
  ])('says in plain words how the answer ended: %s', async (answer, words) => {
    await openChat({ answer });
    await ask('Hello');
    expect((await within(panel()).findAllByText(words)).length).toBeGreaterThan(0);
  });
});

describe('where the conversation lives', () => {
  it('is this tab, for this person: it comes back after a reload, and goes with New conversation', async () => {
    const { unmount } = await openChat();
    await ask('Remember me');
    await within(panel()).findByRole('link', { name: 'Jobs for you' });
    expect(Object.keys(localStorage).filter((key) => key.includes('chat'))).toEqual([]);
    unmount();
    // Another person's, left in the tab.
    sessionStorage.setItem('jobdeputy.chat:someone-else', '[]');
    await openChat();
    expect(within(panel()).getByText('Remember me')).toBeTruthy();
    expect(sessionStorage.getItem('jobdeputy.chat:someone-else')).toBeNull();
    fireEvent.click(within(panel()).getByRole('button', { name: 'New conversation' }));
    expect(within(panel()).queryByText('Remember me')).toBeNull();
    expect(within(panel()).getByText(copy.chat.greeting)).toBeTruthy();
    expect(sessionStorage.getItem(KEPT)).toBeNull();
  });

  it('is gone at sign-out, also with an answer on its way', async () => {
    await openChat({ answer: 'slow' });
    await ask('Remember me');
    await within(panel()).findByText('Senior Backend Engineer');
    expect(sessionStorage.getItem(KEPT)).toContain('Remember me');
    fireEvent.click(within(panel()).getByRole('button', { name: 'Close chat' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    fireEvent.click(screen.getAllByRole('link', { name: 'Settings' })[0] as HTMLElement);
    fireEvent.click(await screen.findByRole('button', { name: 'Sign out' }));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Chat' })).toBeNull());
    expect(sessionStorage.getItem(KEPT)).toBeNull();
    await act(() => new Promise((done) => setTimeout(done, 20)));
    expect(sessionStorage.getItem(KEPT)).toBeNull();
  });

  it('is gone when the app opens with nobody signed in', async () => {
    sessionStorage.setItem(KEPT, '[]');
    await renderApp(createFakeAuth({ delay: 0 }));
    expect(sessionStorage.getItem(KEPT)).toBeNull();
  });
});

describe('the words for each problem', () => {
  const NOW = Date.parse('2026-12-23T10:00:00Z');

  it('has its own for every code the endpoint gives (docs/flows/chat.md)', () => {
    const codes = [
      'chat-needs-own-key',
      'chat-key-checking',
      'chat-key-invalid',
      'chat-needs-agreement',
      'chat-minute-limit',
      'chat-daily-limit',
      'cost-paused',
      'chat-key-rejected',
      'chat-model-not-found',
      'chat-no-credit',
      'chat-model-refused',
      'chat-no-tool-use',
      'chat-too-long',
      'chat-busy',
      'chat-unavailable',
      'chat-failed',
      'account-deleted',
    ];
    const until = '2026-12-23T10:00:30.000Z';
    const said = codes.map((code) => problemWords({ code, until }, NOW).words);
    expect(new Set(said).size).toBe(codes.length);
    for (const words of said) {
      expect(words).not.toBe(copy.chat.problems.unknown);
      expect(words).not.toContain('{');
    }
  });

  it('says one safe sentence for any other, never the code or the endpoint’s text', () => {
    for (const code of ['new-code', 'toString', '__proto__', '']) {
      expect(problemWords({ code }, NOW)).toEqual({
        words: copy.chat.problems.unknown,
        step: 'retry',
      });
    }
  });

  it('says when a limit ends', () => {
    const minute = { code: 'chat-minute-limit', until: '2026-12-23T10:00:30.000Z' };
    expect(problemWords(minute, NOW).words).toContain('Try again in 30 seconds.');
    expect(problemWords(minute, NOW + 60_000).words).toContain('You can try again now.');
    const day = { code: 'chat-daily-limit', until: '2026-12-24T00:00:00.000Z' };
    const time = new Date(day.until).toLocaleTimeString(undefined, {
      hour: 'numeric',
      minute: '2-digit',
    });
    expect(problemWords(day, NOW)).toEqual({
      words: `You’ve sent today’s messages. You can send more from ${time}.`,
      step: 'none',
    });
    expect(problemWords({ code: day.code }, NOW).words).toContain(time);
    expect(problemWords(day, NOW + 86_400_000).step).toBe('retry');
  });
});

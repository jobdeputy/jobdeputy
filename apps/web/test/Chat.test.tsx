import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { problemWords } from '../src/components/chat/words.ts';
import { copy } from '../src/copy/index.ts';
import { setChatConsent } from '../src/lib/api/ai.ts';
import type { ApiClient } from '../src/lib/api/client.ts';
import { createFakeApi } from '../src/lib/api/fake.ts';
import { createFakeChat } from '../src/lib/api/fake-chat.ts';
import { createFakeAuth } from '../src/lib/auth/fake.ts';
import { ANSWER_LIMIT_MS } from '../src/lib/chat/use-chat.ts';
import { navigate } from '../src/lib/router.ts';
import { chooseFromAccountMenu } from './account-menu.ts';
import {
  ask,
  barChat,
  box,
  EMAIL,
  KEPT,
  KEY,
  menuChat,
  openChat,
  panel,
  withKey,
} from './open-chat.tsx';
import { renderApp } from './render-app.tsx';

/** #857: the in-app chat's place in the menu, its page and each of its states (docs/flows/chat.md). */

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  sessionStorage.clear();
  localStorage.clear();
  window.history.replaceState(null, '', '/');
});

const sent = (fetch: ReturnType<typeof vi.fn>, call: number) =>
  JSON.parse(fetch.mock.calls[call]?.[1].body);

describe('where the chat is', () => {
  it('is nowhere on a site without it (prod), and its address opens the first page', async () => {
    const { auth } = await openChat({ chat: null, open: false });
    const asked = vi.spyOn(auth, 'userId');
    await act(async () => {});
    expect(screen.queryByRole('link', { name: 'Ask deputy' })).toBeNull();
    act(() => navigate('/ask'));
    await waitFor(() => expect(window.location.pathname).toBe('/dashboard'));
    expect(screen.queryByRole('region', { name: 'Ask deputy' })).toBeNull();
    expect(asked).not.toHaveBeenCalled();
  });

  it('says so when the site couldn’t be read, and stays to read it again (#1217)', async () => {
    let down = true;
    const auth = createFakeAuth({ delay: 0, signedInAs: EMAIL });
    const api = createFakeApi({ delay: 0, checkMs: 0 });
    await api.request('PUT', '/me/profile', { version: 0, firstName: 'Alex', lastName: 'Morgan' });
    window.history.replaceState(null, '', '/ask');
    const chat = async () => {
      if (down) throw new Error('down');
      return createFakeChat({ api, delay: 0 });
    };
    await renderApp(auth, {}, api, { chat });
    const again = await screen.findByRole('button', { name: 'Try again' }, { timeout: 12_000 });
    expect(window.location.pathname).toBe('/ask');
    down = false;
    fireEvent.click(again);
    await screen.findByRole('button', { name: 'Show me how to get a key' });
  }, 15_000);

  it('is a page of the app, marked in the menu, where writing starts at once (#1217)', async () => {
    await openChat();
    expect(window.location.pathname).toBe('/ask');
    expect(document.title).toBe('Ask deputy · JobDeputy');
    expect(barChat().getAttribute('aria-current')).toBe('page');
    expect(screen.queryByRole('dialog')).toBeNull();
    const title = await screen.findByRole('heading', { level: 1, name: /What can I help/ });
    expect(title.textContent).toBe('What can I help you with, Alex?');
    const field = await box();
    await waitFor(() => expect(document.activeElement).toBe(field));
    fireEvent.click(screen.getByRole('link', { name: 'Résumés' }));
    expect(barChat().getAttribute('aria-current')).toBeNull();
    expect(screen.queryByRole('region', { name: 'Ask deputy' })).toBeNull();
  });

  it('keeps what is written, and an answer on its way, while another page is open', async () => {
    const { how } = await openChat({ answer: 'slow' });
    await ask('Hello');
    fireEvent.change(await box(), { target: { value: 'And then' } });
    fireEvent.click(screen.getByRole('link', { name: 'Résumés' }));
    how.answer = null;
    await waitFor(() => expect(sessionStorage.getItem(KEPT)).toContain('Senior Backend Engineer'));
    fireEvent.click(barChat());
    expect(((await box()) as HTMLTextAreaElement).value).toBe('And then');
    expect(within(panel()).getByText('Senior Backend Engineer')).toBeTruthy();
    expect(within(panel()).getByRole('button', { name: 'Stop' })).toBeTruthy();
  });

  it('is named Ask deputy everywhere; a small phone’s bar shows Ask alone (the app walk)', async () => {
    await openChat({ open: false });
    const bar = await menuChat();
    expect(bar.textContent).toBe('Ask deputy');
    // Below 380px "deputy" is read out but not shown, so the bar's places fit on one line.
    const rest = within(bar).getByText('deputy', { exact: false });
    expect(rest.className).toContain('max-[379px]:sr-only');
    expect(within(bar).getByText('Ask').className).not.toContain('max-[379px]:sr-only');
  });
});

describe('before a key can answer', () => {
  it.each([
    ['no key', async () => {}, copy.chat.noKey.line, 'I already have a key'],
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
      ['What is waiting on me?', '/dashboard'],
      ['Tailor my résumé', '/matches'],
    ]);
    fireEvent.click(within(panel()).getByRole('link', { name: action }));
    await waitFor(() => expect(window.location.pathname).toBe('/settings/ai'));
    expect(screen.queryByRole('region', { name: 'Ask deputy' })).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
  });

  it('with no key, shows how to get one, for each AI service (#1217)', async () => {
    await openChat({ setUp: async () => {} });
    await screen.findByRole('heading', { level: 1, name: 'Add your AI key to use your deputy' });
    // The services are named only in the guide.
    expect(panel().textContent).not.toMatch(/OpenAI|Anthropic/);
    const show = within(panel()).getByRole('button', { name: 'Show me how to get a key' });
    fireEvent.click(show);
    expect(document.activeElement?.textContent).toBe('How to get your AI key');
    const keyPage = () => within(panel()).getByRole('link', { name: /^Open the key page/ });
    expect(keyPage().getAttribute('href')).toBe('https://platform.openai.com/api-keys');
    expect(keyPage().getAttribute('rel')).toBe('noopener noreferrer');
    const anthropic = within(panel()).getByRole('button', { name: /^Anthropic/ });
    fireEvent.click(anthropic);
    expect(anthropic.getAttribute('aria-pressed')).toBe('true');
    expect(keyPage().getAttribute('href')).toBe('https://platform.claude.com/keys/api-keys');
    expect(within(panel()).getByText('Choose Create key')).toBeTruthy();
    // Saved is not enough: the chat works on the key that is chosen.
    expect(within(panel()).getByText('Choose it as your AI model')).toBeTruthy();
    const add = within(panel()).getByRole('link', { name: 'I have my key: add it' });
    expect(add.getAttribute('href')).toBe('/settings/ai');
    fireEvent.click(within(panel()).getByRole('button', { name: 'Back' }));
    expect(document.activeElement?.textContent).toBe('Show me how to get a key');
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
        screen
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

  it('starts from a question pressed (#1217)', async () => {
    const { fetch } = await openChat();
    await box();
    const starters = within(panel()).getByRole('list', { name: 'Try asking' });
    expect(within(starters).getAllByRole('button')).toHaveLength(4);
    fireEvent.click(within(starters).getByRole('button', { name: 'What is waiting on me?' }));
    await within(panel()).findByRole('link', { name: 'Jobs for you' });
    expect(sent(fetch, 0)).toEqual({ message: 'What is waiting on me?', conversation: [] });
    expect(within(panel()).queryByRole('list', { name: 'Try asking' })).toBeNull();
  });

  it('copies an answer, says when it can’t, and asks again in its place (#1217)', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText }, onLine: true });
    const { fetch } = await openChat();
    await ask('Hello');
    const copyIt = await within(panel()).findByRole('button', { name: 'Copy this answer' });
    fireEvent.click(copyIt);
    await within(panel()).findByText('Copied.');
    expect(writeText).toHaveBeenCalledWith(expect.stringContaining('1. Senior Backend Engineer'));
    writeText.mockRejectedValue(new Error('refused'));
    fireEvent.click(copyIt);
    await within(panel()).findByText('That didn’t copy. Select the text instead.');
    fireEvent.click(within(panel()).getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
    expect(sent(fetch, 1)).toEqual({ message: 'Hello', conversation: [] });
    expect(within(panel()).getAllByText('Hello')).toHaveLength(1);
  });

  it('keeps a whole answer when asking it again gives nothing (#1217)', async () => {
    const { how } = await openChat();
    await ask('Hello');
    const again = () => within(panel()).findByRole('button', { name: 'Try again' });
    await again();
    how.answer = 'chat-daily-limit';
    fireEvent.click(await again());
    expect(await within(panel()).findByText(/You can send more from/)).toBeTruthy();
    expect(within(panel()).getByText('Senior Backend Engineer')).toBeTruthy();
    expect(within(panel()).queryByText(/isn’t complete/)).toBeNull();
    expect(sessionStorage.getItem(KEPT)).toContain('Senior Backend Engineer');
    // A new message goes on from it, and what went wrong is no longer said.
    how.answer = null;
    await ask('Go on');
    await waitFor(() =>
      expect(within(panel()).getAllByText('Senior Backend Engineer')).toHaveLength(2),
    );
    expect(within(panel()).queryByText(/You can send more from/)).toBeNull();
    // Stopped at once: the same.
    fireEvent.click(await again());
    fireEvent.click(within(panel()).getByRole('button', { name: 'Stop' }));
    expect(within(panel()).getAllByText('Senior Backend Engineer')).toHaveLength(2);
  });

  it('asked again by finger, leaves the keyboard closed (#1217)', async () => {
    vi.stubGlobal('matchMedia', (media: string) => ({
      matches: media === '(pointer: coarse)',
      media,
      addEventListener: () => {},
      removeEventListener: () => {},
    }));
    await openChat();
    await ask('Hello');
    fireEvent.click(await within(panel()).findByRole('button', { name: 'Try again' }));
    expect(document.activeElement).toBe(within(panel()).getByRole('heading', { level: 1 }));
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
  it('is this tab, for this person: it comes back after a reload, and goes with New chat', async () => {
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
    fireEvent.click(within(panel()).getByRole('button', { name: 'New chat' }));
    expect(within(panel()).queryByText('Remember me')).toBeNull();
    expect(await within(panel()).findByRole('list', { name: 'Try asking' })).toBeTruthy();
    expect(sessionStorage.getItem(KEPT)).toBeNull();
  });

  it('is gone at sign-out, also with an answer on its way', async () => {
    await openChat({ answer: 'slow' });
    await ask('Remember me');
    await within(panel()).findByText('Senior Backend Engineer');
    expect(sessionStorage.getItem(KEPT)).toContain('Remember me');
    await chooseFromAccountMenu('Sign out');
    await waitFor(() => expect(screen.queryByRole('link', { name: 'Ask deputy' })).toBeNull());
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

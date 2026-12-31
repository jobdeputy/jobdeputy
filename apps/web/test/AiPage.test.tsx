import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AiPage } from '../src/components/settings/ai-page.tsx';
import { createFakeApi } from '../src/lib/api/fake.ts';
import { ApiContext } from '../src/lib/api/index.ts';
import { createFakeAuth } from '../src/lib/auth/fake.ts';
import { ChatContext } from '../src/lib/chat/service.ts';
import { chooseFromAccountMenu } from './account-menu.ts';
import { DASHBOARD_TITLE, renderApp } from './render-app.tsx';

afterEach(() => {
  cleanup();
  window.history.replaceState(null, '', '/');
});

type FakeApi = ReturnType<typeof createFakeApi>;

// Built from repeated letters, so no secret scanner mistakes them for real keys.
const OPENAI_KEY = `sk-test-${'x'.repeat(24)}1234`;
const WRONG_KEY = `sk-wrong-${'y'.repeat(24)}9876`;

async function renderPage(
  api: FakeApi = createFakeApi({ delay: 0, checkMs: 0 }),
  { chat = false }: { chat?: boolean } = {},
) {
  const queries = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={queries}>
      <ApiContext.Provider value={api}>
        <ChatContext.Provider
          value={async () => (chat ? { url: 'https://chat.example', fetch } : null)}
        >
          <AiPage checkEvery={20} />
        </ChatContext.Provider>
      </ApiContext.Provider>
    </QueryClientProvider>,
  );
  await screen.findByRole('group', { name: /Every search/ });
  return api;
}

const option = (name: RegExp) => screen.getByRole('radio', { name });
const card = (provider: string) =>
  screen.getByRole('listitem', { name: new RegExp(`^${provider}`) });

async function addKey(provider: 'OpenAI' | 'Anthropic', apiKey: string) {
  fireEvent.click(within(card(provider)).getByRole('button', { name: `Add key for ${provider}` }));
  fireEvent.change(screen.getByLabelText('API key'), { target: { value: apiKey } });
  fireEvent.click(screen.getByRole('checkbox', { name: new RegExp(`to ${provider}`) }));
  fireEvent.click(screen.getByRole('button', { name: 'Save key' }));
  await waitFor(() => expect(screen.queryByRole('button', { name: 'Save key' })).toBeNull());
}

describe('Your own AI key (#197, #848)', () => {
  it('starts on the free model, with no key saved: a key can’t be chosen before it is added', async () => {
    await renderPage();
    expect(option(/JobDeputy’s free model/)).toHaveProperty('checked', true);
    expect(option(/Your OpenAI key/)).toHaveProperty('disabled', true);
    expect(option(/Your Anthropic key/)).toHaveProperty('disabled', true);
    expect(within(card('OpenAI')).getByText('Not connected')).toBeTruthy();
    expect(within(card('OpenAI')).getByText('Model gpt-6-luna')).toBeTruthy();
  });

  it('adds a key with consent, checks it, and lets it be chosen; it shows only the last 4', async () => {
    await renderPage();
    fireEvent.click(within(card('OpenAI')).getByRole('button', { name: 'Add key for OpenAI' }));
    // Tried empty: the key's and the consent's reasons, and nothing sent.
    fireEvent.click(screen.getByRole('button', { name: 'Save key' }));
    expect(await screen.findByText('Paste your OpenAI key.')).toBeTruthy();
    expect(screen.getByText(/Tick this to save the key/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await addKey('OpenAI', OPENAI_KEY);
    await waitFor(() => expect(within(card('OpenAI')).getByText('Ready')).toBeTruthy());
    expect(within(card('OpenAI')).getByText(/Ending 1234/)).toBeTruthy();
    expect(document.body.textContent).not.toContain(OPENAI_KEY);
    // Now it can run the AI.
    await waitFor(() => expect(option(/Your OpenAI key/)).toHaveProperty('disabled', false));
    fireEvent.click(option(/Your OpenAI key/));
    expect(await screen.findByText('Saved. Your deputy now uses your OpenAI key.')).toBeTruthy();
    expect(option(/Your OpenAI key/)).toHaveProperty('checked', true);
  });

  it('says why a key doesn’t work, and keeps it from being chosen', async () => {
    await renderPage();
    await addKey('OpenAI', WRONG_KEY);
    await waitFor(() => expect(within(card('OpenAI')).getByText('Doesn’t work')).toBeTruthy());
    expect(within(card('OpenAI')).getByText(/rejected this key/)).toBeTruthy();
    expect(option(/Your OpenAI key/)).toHaveProperty('disabled', true);
  });

  it('removes a key after asking, and the default goes back to the free model', async () => {
    const api = await renderPage();
    await addKey('OpenAI', OPENAI_KEY);
    await waitFor(() => expect(option(/Your OpenAI key/)).toHaveProperty('disabled', false));
    fireEvent.click(option(/Your OpenAI key/));
    await screen.findByText(/now uses your OpenAI key/);
    fireEvent.click(within(card('OpenAI')).getByRole('button', { name: 'Remove for OpenAI' }));
    // Asked first; keeping it changes nothing.
    fireEvent.click(await screen.findByRole('button', { name: 'Keep key' }));
    expect(within(card('OpenAI')).getByText(/Ending 1234/)).toBeTruthy();
    fireEvent.click(within(card('OpenAI')).getByRole('button', { name: 'Remove for OpenAI' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Remove key' }));
    await waitFor(() => expect(within(card('OpenAI')).getByText('Not connected')).toBeTruthy());
    await waitFor(() => expect(option(/JobDeputy’s free model/)).toHaveProperty('checked', true));
    // The earlier "now uses your OpenAI key" no longer holds, so it is gone.
    expect(screen.queryByText(/now uses your OpenAI key/)).toBeNull();
    expect(await api.request('GET', '/me/ai-settings')).toMatchObject({
      defaultSource: 'platform',
    });
  });

  it('shows what is saved when the choice changed elsewhere', async () => {
    const api = await renderPage();
    // Another tab picks no AI meanwhile.
    await api.request('PUT', '/me/ai-settings', { defaultSource: 'none', version: 0 });
    fireEvent.click(option(/Without AI/));
    // This tab's own pick is the same one; then the free model, from the stale version.
    fireEvent.click(option(/JobDeputy’s free model/));
    expect(await screen.findByText(/changed elsewhere/)).toBeTruthy();
    await waitFor(() => expect(option(/Without AI/)).toHaveProperty('checked', true));
  });

  it('says when the day’s key checks are used up', async () => {
    const api = await renderPage();
    await addKey('OpenAI', OPENAI_KEY);
    // The rest of the day's 5 saves and checks.
    for (let i = 0; i < 4; i += 1) await api.request('POST', '/me/ai-keys/openai/check');
    await waitFor(() => expect(within(card('OpenAI')).getByText('Ready')).toBeTruthy());
    fireEvent.click(within(card('OpenAI')).getByRole('button', { name: 'Check again for OpenAI' }));
    expect(await screen.findByText(/save or check keys 5 times a day/)).toBeTruthy();
  });

  const own = () => screen.getByText('Use your own key').closest('details') as HTMLDetailsElement;

  it('says first that nobody needs a key, and keeps the rest closed until it is opened (#848)', async () => {
    await renderPage();
    expect(screen.getByText(/You don’t need one: JobDeputy’s own AI does the work/)).toBeTruthy();
    expect(own().open).toBe(false);
    fireEvent.click(screen.getByText('Use your own key'));
    await waitFor(() => expect(own().open).toBe(true));
  });

  it.each([
    [
      'a saved key',
      (api: FakeApi) =>
        api.request('PUT', '/me/ai-keys/openai', {
          apiKey: OPENAI_KEY,
          modelId: 'gpt-6-luna',
          consent: true,
        }),
    ],
    [
      'another choice',
      (api: FakeApi) =>
        api.request('PUT', '/me/ai-settings', { defaultSource: 'none', version: 0 }),
    ],
  ])('is open for someone with %s, and stays open once it is gone (#848)', async (what, set) => {
    const api = createFakeApi({ delay: 0, checkMs: 0 });
    await set(api);
    await renderPage(api);
    expect(own().open).toBe(true);
    if (what === 'a saved key') {
      fireEvent.click(within(card('OpenAI')).getByRole('button', { name: 'Remove for OpenAI' }));
      fireEvent.click(await screen.findByRole('button', { name: 'Remove key' }));
      await waitFor(() => expect(within(card('OpenAI')).getByText('Not connected')).toBeTruthy());
    } else {
      fireEvent.click(option(/JobDeputy’s free model/));
      await screen.findByText(/now uses JobDeputy’s free model/);
    }
    expect(own().open).toBe(true);
  });

  it('is in Settings, at its own address, named in the tab', async () => {
    const auth = createFakeAuth({ delay: 0, signedInAs: 'new@example.com' });
    const api = createFakeApi({ delay: 0, checkMs: 0 });
    await api.request('PUT', '/me/profile', { version: 0, firstName: 'Alex', lastName: 'Morgan' });
    await renderApp(auth, {}, api);
    await screen.findByRole('heading', { level: 1, name: DASHBOARD_TITLE });
    await chooseFromAccountMenu('Settings');
    fireEvent.click(await screen.findByRole('link', { name: /^Your own AI key/ }));
    const title = await screen.findByRole('heading', { level: 1, name: 'Your own AI key' });
    await waitFor(() => expect(document.activeElement).toBe(title));
    expect(window.location.pathname).toBe('/settings/ai');
    expect(document.title).toBe('Your own AI key · JobDeputy');
    // #1216: the link above its title says it is in Settings.
    expect(within(screen.getByRole('main')).getByRole('link', { name: 'Settings' })).toBeTruthy();
  });

  it('says, in its own words, a key that won’t be taken, before sending it', async () => {
    await renderPage();
    fireEvent.click(within(card('OpenAI')).getByRole('button', { name: 'Add key for OpenAI' }));
    const key = screen.getByLabelText('API key');
    const save = () => fireEvent.click(screen.getByRole('button', { name: 'Save key' }));
    fireEvent.change(key, { target: { value: `sk-ant-${'z'.repeat(30)}` } });
    save();
    expect(await screen.findByText(/This is an Anthropic key/)).toBeTruthy();
    fireEvent.change(key, { target: { value: `pk-${'z'.repeat(30)}` } });
    expect(await screen.findByText('OpenAI keys start with sk-.')).toBeTruthy();
    fireEvent.change(key, { target: { value: 'sk-short' } });
    expect(await screen.findByText(/20 to 300 characters/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Model'), { target: { value: '' } });
    expect(await screen.findByText(/Write the model as OpenAI names it/)).toBeTruthy();
  });

  it('offers Check again for a check that never finished, and blocks it while one runs', async () => {
    const button = () =>
      within(card('OpenAI')).getByRole('button', { name: 'Check again for OpenAI' });
    // A check that never answers: it runs while the page watches, then has stalled.
    await renderPage(createFakeApi({ delay: 0, checkMs: 24 * 60 * 60_000 }));
    await addKey('OpenAI', OPENAI_KEY);
    await waitFor(() => expect(within(card('OpenAI')).getByText('Being checked now')).toBeTruthy());
    expect(button().getAttribute('aria-disabled')).toBe('true');
    // 11 minutes later by the page's own clock (past the queue's retries).
    const later = Date.now() + 11 * 60_000;
    const clock = vi.spyOn(Date, 'now').mockReturnValue(later);
    try {
      await waitFor(() =>
        expect(within(card('OpenAI')).getByText(/The check didn’t finish/)).toBeTruthy(),
      );
      expect(within(card('OpenAI')).getByText('Check didn’t finish')).toBeTruthy();
      expect(button().getAttribute('aria-disabled')).toBeNull();
    } finally {
      clock.mockRestore();
    }
  });

  it('saves only the newest of picks made while one saves (arrow keys through the group)', async () => {
    const api = await renderPage(createFakeApi({ delay: 30, checkMs: 0 }));
    fireEvent.click(option(/Without AI/));
    // Moved on before that one is saved: to the free model, then back to keyword filtering.
    fireEvent.click(option(/JobDeputy’s free model/));
    fireEvent.click(option(/Without AI/));
    expect(await screen.findByText(/now uses keywords, without AI/)).toBeTruthy();
    expect(await api.request('GET', '/me/ai-settings')).toEqual({
      defaultSource: 'none',
      version: 1,
    });
  });

  // #857: today's words and today's request, to the letter, where there is no chat (prod).
  const TODAY =
    'Send my job data and profile, including my whole résumé and what I write about my jobs (to tailor it), to OpenAI with this key. It leaves JobDeputy’s Region.';
  const WITH_CHAT =
    'Send my job data and profile, including my whole résumé and what I write about my jobs (to tailor it), and my chat messages and applications (to answer them), to OpenAI with this key. It leaves JobDeputy’s Region.';

  it.each([
    ['without the chat', false, TODAY, {}],
    ['with the chat', true, WITH_CHAT, { chatConsent: true }],
  ])(
    'asks for the agreement and sends it with the key, %s (#857)',
    async (_, chat, words, sent) => {
      const api = createFakeApi({ delay: 0, checkMs: 0 });
      const request = vi.spyOn(api, 'request');
      await renderPage(api, { chat });
      fireEvent.click(within(card('OpenAI')).getByRole('button', { name: 'Add key for OpenAI' }));
      fireEvent.click(await screen.findByRole('checkbox', { name: words }));
      expect(screen.getAllByRole('checkbox')).toHaveLength(1);
      fireEvent.change(screen.getByLabelText('API key'), { target: { value: OPENAI_KEY } });
      fireEvent.click(screen.getByRole('button', { name: 'Save key' }));
      await waitFor(() => expect(within(card('OpenAI')).getByText('Ready')).toBeTruthy());
      const saves = request.mock.calls.filter(([method]) => method === 'PUT');
      expect(saves).toEqual([
        [
          'PUT',
          '/me/ai-keys/openai',
          {
            apiKey: OPENAI_KEY,
            modelId: 'gpt-6-luna',
            consent: true,
            ownWordsConsent: true,
            ...sent,
          },
        ],
      ]);
      // Withdrawn beside the key, where the chat is and may use it.
      const stop = () =>
        screen.queryByRole('button', { name: 'Stop using it for the chat for OpenAI' });
      expect(Boolean(stop())).toBe(chat);
      if (!chat) return;
      fireEvent.click(stop() as HTMLElement);
      await waitFor(() => expect(stop()).toBeNull());
      const { keys } = await api.request<{ keys: object[] }>('GET', '/me/ai-keys');
      expect(keys).toEqual([expect.not.objectContaining({ chatConsentAt: expect.anything() })]);
      expect(within(card('OpenAI')).getByText('Ready')).toBeTruthy();
    },
  );

  it('takes back the agreement to interview prep alone (#1213)', async () => {
    const api = createFakeApi({ delay: 0, checkMs: 0 });
    await api.request('PUT', '/me/ai-keys/openai', {
      ...{ apiKey: OPENAI_KEY, modelId: 'gpt-6-luna', consent: true, chatConsent: true },
    });
    await api.request('PUT', '/me/ai-keys/openai', { practiceConsent: true });
    await renderPage(api, { chat: true });
    const name = 'Stop using it for interview prep for OpenAI';
    fireEvent.click(await screen.findByRole('button', { name }));
    await waitFor(() => expect(screen.queryByRole('button', { name })).toBeNull());
    const { keys } = await api.request<{ keys: object[] }>('GET', '/me/ai-keys');
    expect(keys).toEqual([expect.not.objectContaining({ practiceConsentAt: expect.anything() })]);
    expect(keys).toEqual([expect.objectContaining({ chatConsentAt: expect.any(String) })]);
  });
});

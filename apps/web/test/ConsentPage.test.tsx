import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { isAppPage } from '../src/components/app-shell.tsx';
import { copy } from '../src/copy/index.ts';
import type { ApiClient } from '../src/lib/api/client.ts';
import { createFakeApi, FAKE_ACCOUNT_HINT } from '../src/lib/api/fake.ts';
import type { Grants } from '../src/lib/api/grants.ts';
import {
  AGENT_LEVELS,
  AGENT_SCOPES,
  readConsentAsk,
  scopesAddedBy,
  scopesOfLevel,
} from '../src/lib/api/grants.ts';
import { createFakeAuth } from '../src/lib/auth/fake.ts';
import { renderApp } from './render-app.tsx';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  sessionStorage.clear();
  window.history.replaceState(null, '', '/');
});

const EMAIL = 'ada@example.com';

async function setUp({ profile = true }: { profile?: boolean } = {}) {
  const auth = createFakeAuth({ delay: 0, signedInAs: EMAIL });
  const api = createFakeApi({ delay: 0, checkMs: 0 });
  if (profile) {
    await api.request('PUT', '/me/profile', { version: 0, firstName: 'Ada', lastName: 'L' });
  }
  return { auth, api };
}

async function open(api: ApiClient, auth: ReturnType<typeof createFakeAuth>, query: string) {
  window.history.replaceState(null, '', `/connect?${query}`);
  await renderApp(auth, {}, api);
}

const grantsOf = (api: ApiClient) => api.request<Grants>('GET', '/me/grants');
const ASK = `platform=claude&scopes=jobs:read,applications:read&acct=${FAKE_ACCOUNT_HINT}`;
const box = (name: string) => screen.getByRole<HTMLInputElement>('checkbox', { name });

describe('the consent page (#238)', () => {
  it('names the assistant and who is signed in, with what it asked for ticked; Allow grants it', async () => {
    const { auth, api } = await setUp();
    await open(api, auth, ASK);
    expect(
      await screen.findByRole('heading', {
        level: 1,
        name: 'Allow Claude to use JobDeputy for you?',
      }),
    ).toBeTruthy();
    expect(screen.getByText(`Signed in as ${EMAIL}`)).toBeTruthy();
    // #243: where it signs in.
    expect(screen.getByText('Signs in through claude.ai.')).toBeTruthy();
    // Claude's grant is its own: no shared note.
    expect(screen.queryByText(/This one connection is shared/)).toBeNull();
    expect(box('See your jobs and searches').checked).toBe(true);
    expect(box('See your applications').checked).toBe(true);
    // Nothing it didn't ask for.
    expect(box('Run new job searches').checked).toBe(false);
    expect(box('Record and update your applications').checked).toBe(false);
    expect((await grantsOf(api)).grants).toEqual([]);

    fireEvent.click(screen.getByRole('button', { name: 'Allow' }));
    const done = await screen.findByRole('heading', {
      level: 1,
      name: 'Claude can use JobDeputy.',
    });
    // The outcome's title takes focus, as a new page's does (read out, never lost to the body).
    await waitFor(() => expect(document.activeElement).toBe(done));
    expect(screen.getByText('Go back to Claude and ask again.')).toBeTruthy();
    const [grant] = (await grantsOf(api)).grants;
    expect(grant).toMatchObject({
      platform: 'claude',
      status: 'active',
      // Sorted, as the API lists them.
      scopes: ['applications:read', 'jobs:read'],
    });
  });

  it('keeps the slim footer, so Privacy and Terms stay in view where access is granted (#1211)', async () => {
    const { auth, api } = await setUp();
    await open(api, auth, ASK);
    await screen.findByRole('heading', { level: 1, name: /^Allow Claude/ });
    const footer = within(screen.getByRole('navigation', { name: 'Help and privacy' }));
    expect(footer.getByRole('link', { name: /^Privacy policy/ }).getAttribute('href')).toBe(
      '/privacy',
    );
    expect(footer.getByRole('link', { name: /^Terms/ }).getAttribute('href')).toBe('/terms');
  });

  it('grants exactly what is ticked: an unticked ask is left out, an added tick is in', async () => {
    const { auth, api } = await setUp();
    await open(api, auth, ASK);
    await screen.findByRole('heading', {
      level: 1,
      name: 'Allow Claude to use JobDeputy for you?',
    });
    fireEvent.click(box('See your applications'));
    fireEvent.click(box('Run new job searches'));
    fireEvent.click(screen.getByRole('button', { name: 'Allow' }));
    await screen.findByRole('heading', { level: 1, name: 'Claude can use JobDeputy.' });
    expect((await grantsOf(api)).grants[0]?.scopes).toEqual(['jobs:read', 'search:run']);
  });

  it('adds to what a connected assistant already may do, never taking anything away', async () => {
    const { auth, api } = await setUp();
    await api.request('POST', '/me/grants', { platform: 'claude', scopes: ['profile:read'] });
    await open(api, auth, `platform=claude&scopes=jobs:read&acct=${FAKE_ACCOUNT_HINT}`);
    await screen.findByRole('heading', {
      level: 1,
      name: 'Allow Claude to use JobDeputy for you?',
    });
    const already = box('See your profile and search settings Already allowed');
    expect(already.checked).toBe(true);
    expect(already.disabled).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Allow' }));
    await screen.findByRole('heading', { level: 1, name: 'Claude can use JobDeputy.' });
    const [grant] = (await grantsOf(api)).grants;
    expect(grant?.scopes).toEqual(['jobs:read', 'profile:read']);
    expect(grant?.version).toBe(2);
  });

  it('blocks a link made for another account: nothing to allow, only a way to sign out', async () => {
    const { auth, api } = await setUp();
    await open(api, auth, 'platform=claude&scopes=jobs:read&acct=someone-else');
    const message = await screen.findByText(
      'You’re signed in as a different account from the one Claude connected. Sign out, then sign in as that account.',
    );
    const alert = message.closest('[role="alert"]') as HTMLElement;
    expect(alert).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Allow' })).toBeNull();
    expect(screen.queryByRole('checkbox')).toBeNull();
    fireEvent.click(within(alert).getByRole('button', { name: 'Sign out' }));
    // Signed out, and back on this page once the right account signs in.
    await waitFor(() =>
      expect(sessionStorage.getItem('jobdeputy.return-to')).toContain(
        '/connect?platform=claude&scopes=jobs:read&acct=someone-else',
      ),
    );
    expect(await auth.currentUser()).toBeNull();
    expect((await grantsOf(api).catch(() => ({ grants: [] }))).grants).toEqual([]);
  });

  it('says an incomplete link (no known assistant) is one, with nothing to allow', async () => {
    const { auth, api } = await setUp();
    await open(api, auth, 'platform=chatgpt&scopes=jobs:read');
    expect(
      await screen.findByRole('heading', { level: 1, name: 'This link isn’t complete.' }),
    ).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Allow' })).toBeNull();
  });

  it('a link that names no account is incomplete: it never grants to whoever is signed in', async () => {
    const { auth, api } = await setUp();
    await open(api, auth, 'platform=claude&scopes=jobs:read');
    expect(
      await screen.findByRole('heading', { level: 1, name: 'This link isn’t complete.' }),
    ).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Allow' })).toBeNull();
  });

  it('Cancel allows nothing; Allow with nothing ticked says to tick one', async () => {
    const { auth, api } = await setUp();
    await open(api, auth, `platform=claude&scopes=jobs:read&acct=${FAKE_ACCOUNT_HINT}`);
    await screen.findByRole('heading', {
      level: 1,
      name: 'Allow Claude to use JobDeputy for you?',
    });
    fireEvent.click(box('See your jobs and searches'));
    fireEvent.click(screen.getByRole('button', { name: 'Allow' }));
    expect((await screen.findByText('Tick at least one, or cancel.')).getAttribute('role')).toBe(
      'alert',
    );
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    const cancelled = await screen.findByRole('heading', {
      level: 1,
      name: 'Nothing was allowed.',
    });
    await waitFor(() => expect(document.activeElement).toBe(cancelled));
    expect((await grantsOf(api)).grants).toEqual([]);
  });

  it('comes before the set-up: a new account can allow its assistant first', async () => {
    const { auth, api } = await setUp({ profile: false });
    await open(api, auth, ASK);
    expect(
      await screen.findByRole('heading', {
        level: 1,
        name: 'Allow Claude to use JobDeputy for you?',
      }),
    ).toBeTruthy();
  });

  it('says, before the yes, that other MCP apps share one connection (#246)', async () => {
    const { auth, api } = await setUp();
    await open(api, auth, `platform=generic&scopes=jobs:read&acct=${FAKE_ACCOUNT_HINT}`);
    expect(
      await screen.findByRole('heading', {
        level: 1,
        name: 'Allow Other MCP apps to use JobDeputy for you?',
      }),
    ).toBeTruthy();
    expect(screen.getByText(/This one connection is shared/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Allow' }));
    await screen.findByRole('heading', { level: 1, name: 'Other MCP apps can use JobDeputy.' });
  });

  it('is an app page a sign-in comes back to, and reads only what the registry knows', () => {
    expect(isAppPage('/connect')).toBe(true);
    expect(readConsentAsk('?platform=claude&scopes=jobs:read,admin,search:run&acct=a')).toEqual({
      platform: 'claude',
      name: 'Claude',
      signsInThrough: 'claude.ai',
      scopes: ['jobs:read', 'search:run'],
      account: 'a',
    });
    // #243: Claude Code is its own platform, signing in through this computer.
    expect(readConsentAsk('?platform=claude-code&scopes=jobs:read&acct=a')).toMatchObject({
      name: 'Claude Code',
      signsInThrough: 'this computer (localhost)',
    });
    // #246: other MCP apps share one grant.
    expect(readConsentAsk('?platform=generic&scopes=jobs:read&acct=a')).toMatchObject({
      name: 'Other MCP apps',
      signsInThrough: 'each app’s own address',
    });
    expect(readConsentAsk('?platform=__proto__')).toBeNull();
    // e2e/screens.ts names the fake's hint as a literal (it can't import the app's code).
    expect(FAKE_ACCOUNT_HINT).toBe('fake-account-hint');
  });
});

describe('connected assistants on the Assistants page (#238)', () => {
  async function openPage(api: ApiClient, auth: ReturnType<typeof createFakeAuth>) {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) =>
        String(input).endsWith('/config.json')
          ? new Response('', { status: 404 })
          : Promise.reject(new Error(`unexpected fetch ${String(input)}`)),
      ),
    );
    window.history.replaceState(null, '', '/settings/connect');
    await renderApp(auth, {}, api);
  }

  async function openAssistants(api: ApiClient, auth: ReturnType<typeof createFakeAuth>) {
    await openPage(api, auth);
    return screen.findByRole('region', { name: 'Connected assistants.' });
  }

  /** Claude allowed `scopes`, and its card on the page. */
  async function openCard(scopes: readonly string[]) {
    const { auth, api } = await setUp();
    await api.request('POST', '/me/grants', { platform: 'claude', scopes });
    const region = await openAssistants(api, auth);
    const find = () => within(region).findByRole('article', { name: 'Claude' });
    return { api, card: await find(), find };
  }
  const chosen = (card: HTMLElement) =>
    within(card)
      .getAllByRole<HTMLInputElement>('radio')
      .filter((radio) => radio.checked)
      .map(
        (radio) =>
          document.getElementById(radio.getAttribute('aria-labelledby') ?? '')?.textContent,
      );

  it.each([
    ['Look only', scopesOfLevel('look')],
    ['Look and prepare drafts', scopesOfLevel('prepare')],
    ['Also record applications', scopesOfLevel('record')],
  ] as const)(
    '“%s” saves exactly its permissions, and shows as chosen after (#849)',
    async (name, scopes) => {
      const { api, card, find } = await openCard(['jobs:read']);
      fireEvent.click(within(card).getByRole('radio', { name }));
      // Nothing is saved by choosing.
      expect((await grantsOf(api)).grants[0]?.scopes).toEqual(['jobs:read']);
      fireEvent.click(within(card).getByRole('button', { name: 'Save changes' }));
      await waitFor(async () =>
        expect((await grantsOf(api)).grants[0]?.scopes).toEqual([...scopes].sort()),
      );
      await waitFor(async () => expect(chosen(await find())).toEqual([name]));
      // The tick boxes are closed.
      expect(within(await find()).queryAllByRole('checkbox')).toEqual([]);
    },
  );

  it('each choice’s line names every permission it adds (#849)', async () => {
    const { card } = await openCard(['jobs:read']);
    for (const level of AGENT_LEVELS) {
      const radio = within(card).getByRole('radio', {
        name: copy.connectPage.agents.levels[level].title,
      });
      const line = document.getElementById(radio.getAttribute('aria-describedby') ?? '');
      for (const scope of scopesAddedBy(level)) {
        expect(line?.textContent).toContain(copy.connectPage.agents.can[scope]);
        // In the tick box's own words.
        expect(copy.agentScopes[scope].toLowerCase()).toContain(
          copy.connectPage.agents.can[scope].toLowerCase(),
        );
      }
    }
  });

  it('is Custom, its boxes open, when what is saved is none of the choices (#849)', async () => {
    const { card } = await openCard(['profile:read', 'applications:write']);
    expect(chosen(card)).toEqual(['Choose one by one']);
    expect(within(card).getByText('Custom: 2 of 10 permissions.')).toBeTruthy();
    expect(within(card).getAllByRole('checkbox')).toHaveLength(AGENT_SCOPES.length);
  });

  it('one by one starts from the choice, and saves any combination (#849)', async () => {
    const { api, card } = await openCard(scopesOfLevel('look'));
    expect(chosen(card)).toEqual(['Look only']);
    fireEvent.click(within(card).getByRole('radio', { name: 'Choose one by one' }));
    const boxes = within(card).getAllByRole<HTMLInputElement>('checkbox');
    expect(boxes).toHaveLength(AGENT_SCOPES.length);
    expect(boxes.filter((box) => box.checked)).toHaveLength(4);
    fireEvent.click(within(card).getByRole('checkbox', { name: 'See your applications' }));
    fireEvent.click(within(card).getByRole('checkbox', { name: 'Rate jobs for you' }));
    fireEvent.click(within(card).getByRole('button', { name: 'Save changes' }));
    await waitFor(async () =>
      expect((await grantsOf(api)).grants[0]?.scopes).toEqual([
        'documents:read',
        'jobs:read',
        'profile:read',
        'ratings:write',
      ]),
    );
  });

  it('lists nothing until one is connected', async () => {
    const { auth, api } = await setUp();
    await openPage(api, auth);
    // #849: no list of none. (This stack has no MCP server, so the page says that alone.)
    await screen.findByText('Connecting an assistant isn’t available here yet.');
    expect(screen.queryByRole('region', { name: 'Connected assistants.' })).toBeNull();
  });

  it('shows what each may do; a change is saved at its version; Disconnect revokes it', async () => {
    const { auth, api } = await setUp();
    await api.request('POST', '/me/grants', {
      platform: 'claude',
      scopes: ['profile:read', 'jobs:read'],
    });
    const region = await openAssistants(api, auth);
    const card = await within(region).findByRole('article', { name: 'Claude' });
    const may = (name: string) => within(card).getByRole<HTMLInputElement>('checkbox', { name });
    expect(may('See your profile and search settings').checked).toBe(true);
    expect(may('See your jobs and searches').checked).toBe(true);
    expect(may('Run new job searches').checked).toBe(false);
    expect(card.textContent).toMatch(/Last used .* · Disconnects if unused by /);
    // Nothing changed: nothing to save.
    expect(
      within(card).getByRole<HTMLButtonElement>('button', { name: 'Save changes' }).disabled,
    ).toBe(true);

    fireEvent.click(may('See your jobs and searches'));
    fireEvent.click(within(card).getByRole('button', { name: 'Save changes' }));
    await waitFor(async () =>
      expect((await grantsOf(api)).grants[0]?.scopes).toEqual(['profile:read']),
    );

    const again = await within(region).findByRole('article', { name: 'Claude' });
    fireEvent.click(within(again).getByRole('button', { name: 'Disconnect' }));
    expect(await screen.findByText('Claude disconnected.')).toBeTruthy();
    // The last one: its list goes, and the page's title keeps the person's place.
    expect(document.activeElement?.id).toBe('connect-title');
    await waitFor(() => expect(screen.queryByRole('article', { name: 'Claude' })).toBeNull());
    // Kept as revoked (its history), as the API keeps it.
    expect((await grantsOf(api)).grants.map((g) => g.status)).toEqual(['revoked']);
  });

  it('a change made elsewhere meanwhile is said, and the card shows what is saved', async () => {
    const { auth, api } = await setUp();
    await api.request('POST', '/me/grants', { platform: 'claude', scopes: ['jobs:read'] });
    const region = await openAssistants(api, auth);
    const card = await within(region).findByRole('article', { name: 'Claude' });
    // Another tab disconnects it.
    await api.request('DELETE', '/me/grants/claude');
    fireEvent.click(within(card).getByRole('checkbox', { name: 'Run new job searches' }));
    fireEvent.click(within(card).getByRole('button', { name: 'Save changes' }));
    expect(
      await screen.findByText('This changed somewhere else. It now shows what is saved.'),
    ).toBeTruthy();
    await waitFor(() => expect(screen.queryByRole('article', { name: 'Claude' })).toBeNull());
  });

  it('a reconnect is a new grant', async () => {
    const { api } = await setUp();
    const first = await api.request<{ grantId: string }>('POST', '/me/grants', {
      platform: 'claude',
      scopes: ['jobs:read'],
    });
    await api.request('DELETE', '/me/grants/claude');
    const again = await api.request<{ grantId: string }>('POST', '/me/grants', {
      platform: 'claude',
      scopes: ['jobs:read'],
    });
    expect(again.grantId).not.toBe(first.grantId);
  });

  it('keeps at least one ticked (disconnect to take them all away)', async () => {
    const { auth, api } = await setUp();
    await api.request('POST', '/me/grants', { platform: 'claude', scopes: ['jobs:read'] });
    const region = await openAssistants(api, auth);
    const card = await within(region).findByRole('article', { name: 'Claude' });
    fireEvent.click(within(card).getByRole('checkbox', { name: 'See your jobs and searches' }));
    fireEvent.click(within(card).getByRole('button', { name: 'Save changes' }));
    expect((await within(card).findByRole('alert')).textContent).toBe(
      'Leave at least one ticked, or disconnect it.',
    );
    expect((await grantsOf(api)).grants[0]?.scopes).toEqual(['jobs:read']);
  });
});

describe('auto-apply on an assistant’s card (#248, decision 0028)', () => {
  async function openWith({
    streak = 0,
    reauth = () => false,
    platform = 'claude',
    search = '',
  }: {
    streak?: number;
    reauth?: () => boolean;
    platform?: string;
    /** The page's query: with one, the sheet is open already. */
    search?: string;
  } = {}) {
    const go = vi.fn();
    const auth = createFakeAuth({ delay: 0, signedInAs: EMAIL, go });
    const api = createFakeApi({
      delay: 0,
      checkMs: 0,
      autoApplyStreak: streak,
      reauthRequired: reauth,
    });
    await api.request('PUT', '/me/profile', { version: 0, firstName: 'Ada', lastName: 'L' });
    await api.request('POST', '/me/grants', { platform, scopes: ['jobs:read'] });
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) =>
        String(input).endsWith('/config.json')
          ? new Response('', { status: 404 })
          : Promise.reject(new Error(`unexpected fetch ${String(input)}`)),
      ),
    );
    window.history.replaceState(null, '', `/settings/connect${search}`);
    await renderApp(auth, {}, api);
    // An open sheet hides the page behind it from the accessibility tree.
    const region = await screen.findByRole('region', {
      name: 'Connected assistants.',
      hidden: true,
    });
    const name = platform === 'claude' ? 'Claude' : 'Claude Code';
    const card = await within(region).findByRole('article', { name, hidden: true });
    // #849: one line on the card; the rest on its own sheet.
    expect(within(card).queryByRole('region', { name: 'Auto-apply' })).toBeNull();
    const button = () => within(region).getByRole('button', { name: 'Auto-apply settings' });
    if (!search) fireEvent.click(button());
    const sheet = await screen.findByRole('dialog', { name: `Auto-apply for ${name}.` });
    const section = () => within(sheet).getByRole('region', { name: 'Auto-apply' });
    return { api, go, card, region, sheet, section };
  }

  it('is locked until 10 clean applications in a row, showing how many so far', async () => {
    const { card, section } = await openWith({ streak: 3 });
    expect(card.textContent).toContain('Locked: 3 of 10 clean applications.');
    expect(within(section()).getByText('3 of 10 clean applications')).toBeTruthy();
    expect(section().textContent).toMatch(/Once Claude has helped you send 10 applications/);
    expect(within(section()).queryByRole('button', { name: 'Turn on auto-apply' })).toBeNull();
  });

  it('is never for an assistant that signs in on this computer', async () => {
    const { section } = await openWith({ streak: 12, platform: 'claude-code' });
    expect(section().textContent).toMatch(/Claude Code can’t apply for you on its own/);
    expect(within(section()).queryByRole('button')).toBeNull();
  });

  it('turning on lists the 10 behind the unlock first; then it can be turned off', async () => {
    const { api, region, sheet: settings, section } = await openWith({ streak: 10 });
    expect(section().textContent).toMatch(/Claude sent 10 applications in a row/);
    fireEvent.click(within(section()).getByRole('button', { name: 'Turn on auto-apply' }));
    const sheet = await screen.findByRole('alertdialog', { name: 'Let Claude apply for you?' });
    const listed = within(sheet).getAllByRole('listitem');
    expect(listed).toHaveLength(10);
    expect(listed[0]?.textContent).toMatch(/^Platform Engineer at Company 1, /);
    fireEvent.click(within(sheet).getByRole('button', { name: 'Turn on' }));
    expect(await screen.findByText('Auto-apply is on for Claude.')).toBeTruthy();
    await waitFor(async () => expect((await grantsOf(api)).grants[0]?.autoApply?.state).toBe('on'));
    // The sheet stays open over the changed card, and shows what is saved.
    const turnOff = await within(settings).findByRole('button', { name: 'Turn off' });
    expect(region.textContent).toMatch(/On since /);
    fireEvent.click(turnOff);
    expect(await screen.findByText('Auto-apply is off.')).toBeTruthy();
    await waitFor(async () =>
      expect((await grantsOf(api)).grants[0]?.autoApply?.state).toBe('available'),
    );
  });

  it('asks for a new sign-in when the last one isn’t recent, and comes back here', async () => {
    const { api, go, section } = await openWith({ streak: 10, reauth: () => true });
    fireEvent.click(within(section()).getByRole('button', { name: 'Turn on auto-apply' }));
    const sheet = await screen.findByRole('alertdialog');
    fireEvent.click(within(sheet).getByRole('button', { name: 'Turn on' }));
    const words = await screen.findByText(/For your security, sign in again to turn this on/);
    const alert = words.closest('[role="alert"]') as HTMLElement;
    await waitFor(() => expect(section()).toBeTruthy());
    expect((await grantsOf(api)).grants[0]?.autoApply?.state).toBe('available');
    fireEvent.click(within(alert).getByRole('button', { name: 'Sign in again' }));
    await waitFor(() => expect(go).toHaveBeenCalledWith('/auth/callback?code=fake&state=sign-in'));
    // The sign-in lands back on this page.
    // #849: with the sheet open again.
    expect(sessionStorage.getItem('jobdeputy.return-to')).toContain(
      '/settings/connect?auto-apply=claude',
    );
  });

  it('opens from its address, and closes back to the card’s button (#849)', async () => {
    const { sheet } = await openWith({ streak: 10 });
    expect(window.location.search).toBe('?auto-apply=claude');
    fireEvent.click(within(sheet).getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(window.location.search).toBe(''));
    expect(document.activeElement?.textContent).toBe('Auto-apply settings');
    cleanup();
    await openWith({ streak: 10, search: '?auto-apply=claude' });
  });

  it('a disconnect elsewhere closes it, and the page says so (#849)', async () => {
    const { api, sheet } = await openWith({ streak: 10 });
    await api.request('DELETE', '/me/grants/claude');
    fireEvent.click(within(sheet).getByRole('button', { name: 'Save rules' }));
    expect(
      await screen.findByText('This changed somewhere else. It now shows what is saved.'),
    ).toBeTruthy();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  describe('its rules (#249)', () => {
    const rules = (section: HTMLElement) =>
      within(section).getByRole('form', { name: 'What it may apply to' });

    it('are hidden while locked', async () => {
      const { section } = await openWith({ streak: 3 });
      expect(within(section()).queryByRole('form')).toBeNull();
    });

    it('show the defaults once unlocked, and save the person’s', async () => {
      const { api, section } = await openWith({ streak: 10 });
      const form = rules(section());
      const score = within(form).getByRole<HTMLInputElement>('spinbutton', {
        name: 'Lowest match score',
      });
      expect(score.value).toBe('85');
      expect(
        within(form).getByRole<HTMLInputElement>('spinbutton', { name: 'Most a day' }).value,
      ).toBe('5');
      fireEvent.change(score, { target: { value: '90' } });
      fireEvent.change(within(form).getByRole('textbox', { name: 'Roles' }), {
        target: { value: 'Engineer, , Platform ' },
      });
      fireEvent.click(within(form).getByRole('button', { name: 'Save rules' }));
      expect(await screen.findByText('Saved what Claude may apply to.')).toBeTruthy();
      const saved = (await grantsOf(api)).grants[0]?.autoApply?.rules;
      expect(saved).toEqual({
        minScore: 90,
        dailyCap: 5,
        roles: ['Engineer', 'Platform'],
        companies: [],
        locations: [],
      });
    });

    it('refuse a score under 85 or more than 5 a day, saying why', async () => {
      const { api, section } = await openWith({ streak: 10 });
      const form = rules(section());
      fireEvent.change(within(form).getByRole('spinbutton', { name: 'Lowest match score' }), {
        target: { value: '80' },
      });
      fireEvent.change(within(form).getByRole('spinbutton', { name: 'Most a day' }), {
        target: { value: '6' },
      });
      fireEvent.click(within(form).getByRole('button', { name: 'Save rules' }));
      expect(await within(form).findByText('Enter a whole number from 85 to 100.')).toBeTruthy();
      expect(within(form).getByText('Enter a whole number from 1 to 5.')).toBeTruthy();
      expect((await grantsOf(api)).grants[0]?.autoApply?.rules?.minScore).toBe(85);
    });

    it('ask for a new sign-in when the last one isn’t recent', async () => {
      const { section } = await openWith({ streak: 10, reauth: () => true });
      fireEvent.click(within(rules(section())).getByRole('button', { name: 'Save rules' }));
      expect(await screen.findByText(/For your security, sign in again/)).toBeTruthy();
    });
  });
});

import {
  CLAUDE_CODE_CLIENT_DOCUMENT,
  CLIENT_DOCUMENTS,
  CODEX_SHARED_CLIENT_DOCUMENT,
  codexClientDocument,
  VS_CODE_CLIENT_DOCUMENT,
} from '@jobdeputy/shared/mcp';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ClaudeGuidePage, CodingAppsGuidePage } from '../src/components/public/guide-page.tsx';
import { HelpPage } from '../src/components/public/help-page.tsx';
import {
  ConnectPage,
  claudeCodeCommand,
  otherAppsLine,
} from '../src/components/settings/connect-page.tsx';
import { type ApiClient, ApiError } from '../src/lib/api/client.ts';
import { createFakeApi } from '../src/lib/api/fake.ts';
import { ApiContext } from '../src/lib/api/index.ts';
import { createFakeAuth } from '../src/lib/auth/fake.ts';
import { addressOnlyApps, type McpConnect } from '../src/lib/config.ts';
import { chooseFromAccountMenu } from './account-menu.ts';
import { DASHBOARD_TITLE, renderApp } from './render-app.tsx';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
});

const VALUES: McpConnect = {
  url: 'https://api.example/mcp',
  clientId: 'client-123',
  claudeCodeClientId: 'code-456',
  genericClientId: 'gen-789',
};

async function renderPage(
  values: McpConnect | null = VALUES,
  api: ApiClient = createFakeApi({ delay: 0 }),
) {
  const queries = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={queries}>
      {/* #238: the page lists the connected assistants too (none here). */}
      <ApiContext.Provider value={api}>
        <ConnectPage read={async () => values} />
      </ApiContext.Provider>
    </QueryClientProvider>,
  );
  await screen.findByRole('heading', { level: 1, name: 'Your AI assistants.' });
}

/** Whether it shows: in no closed `<details>` (its own summary always does). */
function shows(element: Element): boolean {
  const closed = element.closest('details:not([open])');
  return closed === null || element.closest('summary')?.parentElement === closed;
}

describe('one step (#849)', () => {
  const EVERY_APP = { ...VALUES, clientDocuments: CLIENT_DOCUMENTS.map((d) => d.url) };

  it('has one main button, and no command or address until a closed part is opened', async () => {
    await renderPage(EVERY_APP);
    const claude = await screen.findByRole('region', { name: 'Use JobDeputy from Claude.' });
    const actions = [...document.querySelectorAll('a[href], button')].filter(shows);
    expect(actions.map((a) => a.textContent)).toEqual([
      // #1216: the way back, a quiet link above the title.
      'Settings',
      'Add to Claude (opens in a new tab)',
    ]);
    expect(claude.textContent).toContain(
      'In Claude, choose Add, then Connect, and sign in to JobDeputy.',
    );
    expect(within(claude).getAllByRole('listitem')).toHaveLength(3);
    const fields = [...document.querySelectorAll('input, textarea')];
    expect(fields.length).toBeGreaterThan(0);
    expect(fields.filter(shows)).toEqual([]);
    // No assistant is connected: no empty list of them.
    expect(screen.queryByRole('region', { name: 'Connected assistants.' })).toBeNull();
  });

  it('keeps the address under “Add it yourself”, and every other app under “Another app”', async () => {
    await renderPage(EVERY_APP);
    const claude = await screen.findByRole('region', { name: 'Use JobDeputy from Claude.' });
    fireEvent.click(within(claude).getByText('Add it yourself'));
    // jsdom opens a `<details>` on its summary's click, as browsers do.
    expect(shows(within(claude).getByLabelText('Server address'))).toBe(true);
    const command = screen.getByLabelText('Command');
    expect(shows(command)).toBe(false);
    fireEvent.click(screen.getByRole('heading', { level: 2, name: 'Another app.' }));
    expect(shows(command)).toBe(true);
    for (const name of ['Claude Code.', 'Other apps.', 'ChatGPT.']) {
      expect(shows(screen.getByRole('region', { name }))).toBe(true);
    }
  });

  it('still offers Claude when the connected assistants can’t be read, and says so', async () => {
    const fake = createFakeApi({ delay: 0 });
    const api = {
      ...fake,
      request: async () => {
        throw new ApiError('server', { status: 500 });
      },
    } as ApiClient;
    await renderPage(EVERY_APP, api);
    await screen.findByRole('region', { name: 'Use JobDeputy from Claude.' });
    const list = screen.getByRole('region', { name: 'Connected assistants.' });
    expect(within(list).getByText(/Your assistants didn’t load/)).toBeTruthy();
    expect(within(list).getByRole('button', { name: 'Try again' })).toBeTruthy();
  });

  it('the help page and both guides still show their steps with nothing to open', async () => {
    const read = async () => EVERY_APP;
    for (const page of [
      <HelpPage key="h" read={read} />,
      <ClaudeGuidePage key="c" read={read} />,
    ]) {
      const queries = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      render(<QueryClientProvider client={queries}>{page}</QueryClientProvider>);
      const claude = await screen.findByRole('region', { name: 'Claude.' });
      expect(shows(within(claude).getByRole('link', { name: /Add to Claude/ }))).toBe(true);
      expect(shows(within(claude).getByText(/^In Claude, choose Add, then Connect/))).toBe(true);
      const address = within(claude).getByLabelText<HTMLTextAreaElement>('Server address');
      expect(address.value).toBe(VALUES.url);
      expect(shows(address)).toBe(true);
      expect(shows(screen.getByLabelText('Command'))).toBe(true);
      cleanup();
    }
    const queries = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={queries}>
        <CodingAppsGuidePage read={read} />
      </QueryClientProvider>,
    );
    expect(shows(await screen.findByLabelText('Server address'))).toBe(true);
  });
});

describe('the Connect page (#122)', () => {
  it('shows Claude’s steps with the server and its client ID, and Claude Code’s command', async () => {
    await renderPage();
    const claude = await screen.findByRole('region', { name: 'Use JobDeputy from Claude.' });
    expect(within(claude).getByLabelText<HTMLInputElement>('Server address').value).toBe(
      VALUES.url,
    );
    expect(within(claude).getByLabelText<HTMLInputElement>('OAuth Client ID').value).toBe(
      VALUES.clientId,
    );
    const code = screen.getByRole('region', { name: 'Claude Code.' });
    expect(within(code).getByLabelText<HTMLTextAreaElement>('Command').value).toBe(
      claudeCodeCommand(VALUES),
    );
    expect(claudeCodeCommand(VALUES)).toBe(
      // #243: Claude Code's own client, never the hosted Claude client.
      'claude mcp add --transport http --scope user --client-id code-456 --callback-port 47823 jobdeputy https://api.example/mcp',
    );
    expect(screen.getByRole('region', { name: 'ChatGPT.' }).textContent).toContain('Coming soon');
  });

  it('asks for nothing but the address where the pool admits the apps’ own client documents (#582)', async () => {
    await renderPage({ ...VALUES, clientDocuments: CLIENT_DOCUMENTS.map((d) => d.url) });
    const claude = await screen.findByRole('region', { name: 'Use JobDeputy from Claude.' });
    // One button opens Claude's own dialog, filled in: the name and this server's address.
    const add = within(claude).getByRole('link', { name: 'Add to Claude (opens in a new tab)' });
    const target = new URL(add.getAttribute('href') ?? '');
    expect(target.origin + target.pathname).toBe('https://claude.ai/customize/connectors');
    expect(Object.fromEntries(target.searchParams)).toEqual({
      modal: 'add-custom-connector',
      connectorName: 'JobDeputy',
      connectorUrl: VALUES.url,
    });
    expect(add.getAttribute('target')).toBe('_blank');
    expect(add.getAttribute('rel')).toBe('noopener noreferrer');
    // By hand: the address alone. No client ID anywhere in Claude's card.
    expect(within(claude).getByLabelText<HTMLTextAreaElement>('Server address').value).toBe(
      VALUES.url,
    );
    expect(within(claude).queryByLabelText('OAuth Client ID')).toBeNull();
    expect(claude.textContent).not.toContain('Advanced settings');
    expect(claude.textContent).not.toContain(VALUES.clientId);
    // Claude Code: the address alone, no client ID and no fixed port.
    const code = screen.getByRole('region', { name: 'Claude Code.' });
    expect(within(code).getByLabelText<HTMLTextAreaElement>('Command').value).toBe(
      'claude mcp add --transport http --scope user jobdeputy https://api.example/mcp',
    );
    // A Claude Code too old to send its own document can't sign in that way: its own client ID
    // and port are still offered, below, after removing the first try.
    expect(code.textContent).toContain('run claude mcp remove jobdeputy, then this command');
    expect(
      within(code).getByLabelText<HTMLTextAreaElement>('Command for older versions').value,
    ).toBe(
      'claude mcp add --transport http --scope user --client-id code-456 --callback-port 47823 jobdeputy https://api.example/mcp',
    );
    // Other apps still get the shared client ID; VS Code is told it needs none.
    // (#586: not Codex, whose document for this server isn't in the list.)
    const other = screen.getByRole('region', { name: 'Other apps.' });
    expect(other.textContent).toContain(
      'VS Code needs only the address. Cursor, Gemini CLI and other MCP apps: add a remote server with this address and OAuth Client ID.',
    );
    expect(within(other).getByLabelText<HTMLInputElement>('OAuth Client ID').value).toBe('gen-789');
  });

  it('names the other apps that need only the address, by the documents the pool admits (#586)', () => {
    const line = (clientDocuments: string[]) => otherAppsLine({ ...VALUES, clientDocuments });
    const rest =
      ' Cursor, Gemini CLI and other MCP apps: add a remote server with this address and OAuth Client ID.';
    const codex = codexClientDocument('vZavSzYCkq-_').url;
    // None of them: everyone takes the client ID, VS Code among them.
    expect(line([CLAUDE_CODE_CLIENT_DOCUMENT])).toBe(
      'Cursor, VS Code, Gemini CLI and other MCP apps: add a remote server with this address and OAuth Client ID.',
    );
    // One or two: each by its own document, in a sentence that reads right.
    expect(line([VS_CODE_CLIENT_DOCUMENT])).toBe(`VS Code needs only the address.${rest}`);
    expect(line([codex])).toBe(`Codex needs only the address.${rest}`);
    expect(line([codex, VS_CODE_CLIENT_DOCUMENT])).toBe(
      `VS Code and Codex need only the address.${rest}`,
    );
    // Zed is promised nothing, even where a list names its document: it isn't admitted (the
    // security review of #586), so the page must not send its users here.
    expect(
      line([codex, 'https://zed.dev/oauth/client-metadata.json', VS_CODE_CLIENT_DOCUMENT]),
    ).toBe(`VS Code and Codex need only the address.${rest}`);
    // Codex's document is one per server. The one it has for every server is not sent to a
    // sign-in server like ours, so alone it promises nothing.
    expect(line([CODEX_SHARED_CLIENT_DOCUMENT, VS_CODE_CLIENT_DOCUMENT])).toBe(
      `VS Code needs only the address.${rest}`,
    );
    expect(
      addressOnlyApps({ ...VALUES, clientDocuments: [codex, 'https://example.com/x'] }),
    ).toEqual(['codex']);
    expect(addressOnlyApps(VALUES)).toEqual([]);
  });

  it('drops the client ID only for an app whose own document the pool admits (#582)', async () => {
    // Claude Code's alone: Claude's card and VS Code's line keep the client ID.
    await renderPage({ ...VALUES, clientDocuments: [CLAUDE_CODE_CLIENT_DOCUMENT] });
    const claude = await screen.findByRole('region', { name: 'Use JobDeputy from Claude.' });
    expect(within(claude).queryByRole('link', { name: /Add to Claude/ })).toBeNull();
    expect(within(claude).getByLabelText<HTMLInputElement>('OAuth Client ID').value).toBe(
      VALUES.clientId,
    );
    expect(
      within(
        screen.getByRole('region', { name: 'Claude Code.' }),
      ).getByLabelText<HTMLTextAreaElement>('Command').value,
    ).toBe('claude mcp add --transport http --scope user jobdeputy https://api.example/mcp');
    expect(screen.getByRole('region', { name: 'Other apps.' }).textContent).not.toContain(
      'only the address.',
    );
    // A list with none of them: as before, and one command only.
    expect(claudeCodeCommand({ ...VALUES, clientDocuments: [] })).toContain('--client-id code-456');
    cleanup();
    await renderPage({ ...VALUES, clientDocuments: [] });
    const plain = await screen.findByRole('region', { name: 'Claude Code.' });
    expect(within(plain).queryByLabelText('Command for older versions')).toBeNull();
    // No Claude Code client on the cell: nothing older to offer.
    cleanup();
    await renderPage({
      url: VALUES.url,
      clientId: VALUES.clientId,
      clientDocuments: [CLAUDE_CODE_CLIENT_DOCUMENT],
    });
    const alone = await screen.findByRole('region', { name: 'Claude Code.' });
    expect(within(alone).getByLabelText('Command')).toBeTruthy();
    expect(within(alone).queryByLabelText('Command for older versions')).toBeNull();
  });

  it('says Claude Code isn’t available where the cell has no client for it (#243)', async () => {
    await renderPage({ url: VALUES.url, clientId: VALUES.clientId });
    const code = await screen.findByRole('region', { name: 'Claude Code.' });
    expect(code.textContent).toContain('Connecting Claude Code isn’t available here yet.');
    expect(within(code).queryByLabelText('Command')).toBeNull();
    expect(claudeCodeCommand({ url: VALUES.url, clientId: VALUES.clientId })).toBeUndefined();
  });

  it('shows other MCP apps the address and the shared client ID, only where there is one (#246)', async () => {
    await renderPage();
    const other = await screen.findByRole('region', { name: 'Other apps.' });
    expect(within(other).getByLabelText<HTMLInputElement>('OAuth Client ID').value).toBe('gen-789');
    expect(within(other).getByLabelText<HTMLTextAreaElement>('Server address').value).toBe(
      VALUES.url,
    );
    expect(other.textContent).toContain('allowing one allows them all');
    cleanup();
    await renderPage({ url: VALUES.url, clientId: VALUES.clientId });
    await screen.findByRole('region', { name: 'Use JobDeputy from Claude.' });
    expect(screen.queryByRole('region', { name: 'Other apps.' })).toBeNull();
  });

  it('copies a value, and says so; a refused clipboard says to select it', async () => {
    const writeText = vi.fn(async () => undefined);
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
    await renderPage();
    const claude = await screen.findByRole('region', { name: 'Use JobDeputy from Claude.' });
    fireEvent.click(within(claude).getByRole('button', { name: 'Copy Server address' }));
    expect(
      await within(claude).findByRole('button', { name: 'Copied Server address' }),
    ).toBeTruthy();
    expect(writeText).toHaveBeenCalledWith(VALUES.url);
    writeText.mockRejectedValueOnce(new Error('denied'));
    fireEvent.click(within(claude).getByRole('button', { name: 'Copy OAuth Client ID' }));
    expect(await screen.findByText(/didn’t allow copying/)).toBeTruthy();
  });

  it('says connecting isn’t available where the cell has no MCP server', async () => {
    await renderPage(null);
    expect(
      await screen.findByText('Connecting an assistant isn’t available here yet.'),
    ).toBeTruthy();
    expect(screen.queryByRole('region', { name: 'Use JobDeputy from Claude.' })).toBeNull();
  });

  it('is in Settings, at its own address, named in the tab', async () => {
    // No site config here (as on a stack without one): never a real request from a unit test.
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) =>
        String(input).endsWith('/config.json')
          ? new Response('', { status: 404 })
          : Promise.reject(new Error(`unexpected fetch ${String(input)}`)),
      ),
    );
    const auth = createFakeAuth({ delay: 0, signedInAs: 'new@example.com' });
    const api = createFakeApi({ delay: 0, checkMs: 0 });
    await api.request('PUT', '/me/profile', { version: 0, firstName: 'Alex', lastName: 'Morgan' });
    await renderApp(auth, {}, api);
    await screen.findByRole('heading', { level: 1, name: DASHBOARD_TITLE });
    await chooseFromAccountMenu('Settings');
    fireEvent.click(await screen.findByRole('link', { name: /^AI assistants/ }));
    const title = await screen.findByRole('heading', {
      level: 1,
      name: 'Your AI assistants.',
    });
    expect(document.activeElement).toBe(title);
    expect(window.location.pathname).toBe('/settings/connect');
    expect(document.title).toBe('AI assistants · JobDeputy');
  });
});

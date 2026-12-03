import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ConnectPage, claudeCodeCommand } from '../src/components/settings/connect-page.tsx';
import { createFakeApi } from '../src/lib/api/fake.ts';
import { ApiContext } from '../src/lib/api/index.ts';
import { createFakeAuth } from '../src/lib/auth/fake.ts';
import type { McpConnect } from '../src/lib/config.ts';
import { renderApp } from './render-app.tsx';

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

async function renderPage(values: McpConnect | null = VALUES) {
  const queries = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={queries}>
      {/* #238: the page lists the connected assistants too (none here). */}
      <ApiContext.Provider value={createFakeApi({ delay: 0 })}>
        <ConnectPage read={async () => values} />
      </ApiContext.Provider>
    </QueryClientProvider>,
  );
  await screen.findByRole('heading', { level: 1, name: 'Use JobDeputy from your assistant.' });
}

describe('the Connect page (#122)', () => {
  it('shows Claude’s steps with the server and its client ID, and Claude Code’s command', async () => {
    await renderPage();
    const claude = await screen.findByRole('region', { name: 'Claude.' });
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
    await screen.findByRole('region', { name: 'Claude.' });
    expect(screen.queryByRole('region', { name: 'Other apps.' })).toBeNull();
  });

  it('copies a value, and says so; a refused clipboard says to select it', async () => {
    const writeText = vi.fn(async () => undefined);
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
    await renderPage();
    const claude = await screen.findByRole('region', { name: 'Claude.' });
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
    expect(screen.queryByRole('region', { name: 'Claude.' })).toBeNull();
  });

  it('is in the sidebar, at its own address, named in the tab', async () => {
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
    await screen.findByRole('heading', { level: 1, name: 'The best jobs at each company.' });
    const nav = within(screen.getByRole('navigation', { name: 'Primary' }));
    fireEvent.click(nav.getByRole('link', { name: 'Assistants' }));
    const title = await screen.findByRole('heading', {
      level: 1,
      name: 'Use JobDeputy from your assistant.',
    });
    expect(document.activeElement).toBe(title);
    expect(window.location.pathname).toBe('/settings/connect');
    expect(document.title).toBe('Assistants · JobDeputy');
  });
});

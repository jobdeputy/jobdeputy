import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { ApiError } from '../src/lib/api/client.ts';
import { createFakeApi } from '../src/lib/api/fake.ts';
import type { ApiClient } from '../src/lib/api/index.ts';
import { createFakeAuth } from '../src/lib/auth/fake.ts';
import { renderApp } from './render-app.tsx';

afterEach(() => {
  cleanup();
  window.history.replaceState(null, '', '/');
});

/** A set-up account, an admin or not, in Settings. */
async function open(admin: boolean, api: ApiClient = createFakeApi({ delay: 0, checkMs: 0 })) {
  const auth = createFakeAuth({ delay: 0, signedInAs: 'new@example.com', admin });
  window.history.replaceState(null, '', '/');
  await api.request('PUT', '/me/profile', { version: 0, firstName: 'Alex', lastName: 'Morgan' });
  await renderApp(auth, {}, api);
  await screen.findByRole('heading', { level: 1, name: 'The best jobs at each company.' });
  const menu = within(screen.getByRole('navigation', { name: 'Primary' }));
  fireEvent.click(menu.getByRole('link', { name: 'Settings' }));
  await screen.findByRole('heading', { level: 1, name: 'Settings' });
  return within(screen.getByRole('main'));
}

describe('the Admin page (#324)', () => {
  it('is in Settings for an admin only', async () => {
    let settings = await open(false);
    expect(settings.queryByRole('link', { name: /^Admin/ })).toBeNull();
    cleanup();
    settings = await open(true);
    expect(await settings.findByRole('link', { name: /^Admin/ })).toBeTruthy();
  });

  it('invites someone, says the email went, and lists them', async () => {
    const settings = await open(true);
    fireEvent.click(await settings.findByRole('link', { name: /^Admin/ }));
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Private beta invites' }),
    ).toBeTruthy();
    expect(window.location.pathname).toBe('/admin');
    expect(document.title).toBe('Admin · JobDeputy');
    const invited = await screen.findByRole('region', { name: /Invited/ });
    expect(within(invited).getByText('you@example.org')).toBeTruthy();

    fireEvent.change(screen.getByLabelText('Email address'), {
      target: { value: ' Grace@Company.org ' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Send invite' }));
    expect(
      await screen.findByText('Invited grace@company.org. The email is on its way.'),
    ).toBeTruthy();
    expect(within(invited).getByText('grace@company.org')).toBeTruthy();
    expect(screen.getByLabelText<HTMLInputElement>('Email address').value).toBe('');
  });

  it('says when the email couldn’t go, and checks the address first', async () => {
    const settings = await open(true);
    fireEvent.click(await settings.findByRole('link', { name: /^Admin/ }));
    await screen.findByRole('heading', { level: 1, name: 'Private beta invites' });
    fireEvent.change(screen.getByLabelText('Email address'), { target: { value: 'nope' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send invite' }));
    expect(await screen.findByText(/Enter an email address/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Email address'), {
      target: { value: 'no-email@x.org' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Send invite' }));
    const said = await screen.findByText(/Invited no-email@x.org, but the email couldn’t be sent/);
    expect(said.hasAttribute('data-alert')).toBe(true);
  });

  it('removes an invite', async () => {
    const settings = await open(true);
    fireEvent.click(await settings.findByRole('link', { name: /^Admin/ }));
    fireEvent.click(
      await screen.findByRole('button', { name: 'Remove the invite for you@example.org' }),
    );
    expect(await screen.findByText('Removed the invite for you@example.org.')).toBeTruthy();
    await waitFor(() => expect(screen.queryByText('you@example.org')).toBeNull());
    expect(screen.getByText(/No one is invited yet/)).toBeTruthy();
  });

  it('says only admins can see it when the API refuses', async () => {
    const fake = createFakeApi({ delay: 0, checkMs: 0 });
    const api: ApiClient = {
      ...fake,
      request: async (method, path, body) => {
        if (path.startsWith('/admin/')) {
          throw new ApiError('forbidden', { status: 403, code: 'not-admin' });
        }
        return fake.request(method, path, body);
      },
    };
    await open(false, api);
    window.history.pushState(null, '', '/admin');
    window.dispatchEvent(new PopStateEvent('popstate'));
    expect(await screen.findByText('Only admins can see this page.')).toBeTruthy();
  });
});

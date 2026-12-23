import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { StrictMode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { saveBody } from '../src/components/profile/profile-form.tsx';
import { StepYou, youSpec } from '../src/components/setup/step-you.tsx';
import { ApiError } from '../src/lib/api/client.ts';
import { createFakeApi } from '../src/lib/api/fake.ts';
import { ApiContext } from '../src/lib/api/index.ts';
import type { Profile } from '../src/lib/api/profile.ts';
import { createFakeAuth } from '../src/lib/auth/fake.ts';
import { renderApp, TODAY_TITLE } from './render-app.tsx';
import { FIRST, passResumeScreen } from './set-up-steps.ts';

afterEach(() => {
  cleanup();
  // The set-up keeps its answers in sessionStorage: each test starts without them.
  sessionStorage.clear();
});

/** A fake account already signed in. */
async function signedIn() {
  const auth = createFakeAuth({ delay: 0, signedInAs: 'new@example.com' });
  return auth;
}

describe('the signed-in app', () => {
  it('starts a new account (no profile yet: version 0) on the set-up, its résumé first (#473)', async () => {
    await renderApp(await signedIn());
    const title = await screen.findByRole('heading', { level: 1, name: FIRST });
    await waitFor(() => expect(document.activeElement).toBe(title));
    expect(screen.getByText('Step 1 of 2')).toBeTruthy();
    // Sign out stays; Report a problem waits for the app.
    expect(screen.getByRole('button', { name: 'Sign out' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Report a problem' })).toBeNull();
  });

  it('takes someone with a profile straight to Today (#855)', async () => {
    const api = createFakeApi({ delay: 0, checkMs: 0 });
    await api.request('PUT', '/me/profile', { version: 0, firstName: 'Alex', lastName: 'Morgan' });
    await renderApp(await signedIn(), {}, api);
    expect(await screen.findByRole('heading', { level: 1, name: TODAY_TITLE })).toBeTruthy();
  });

  it('says when the profile could not be read, and tries again', async () => {
    const api = createFakeApi({ delay: 0, checkMs: 0 });
    const read = vi
      .spyOn(api, 'request')
      .mockRejectedValueOnce(new ApiError('server', { status: 500 }));
    await renderApp(await signedIn(), {}, api);
    // The section takes focus, named by its title and its reason.
    const failed = await screen.findByRole('region', {
      name: /^Your search desk didn’t open\. Check your connection, then try again\./,
    });
    await waitFor(() => expect(document.activeElement).toBe(failed));
    // Never a trap: Sign out is in the header.
    expect(screen.getByRole('button', { name: 'Sign out' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('heading', { level: 1, name: FIRST })).toBeTruthy();
    // The profile read twice (the set-up also reads the job titles and résumés it shows later).
    expect(read.mock.calls.filter(([, path]) => path === '/me/profile')).toHaveLength(2);
  });

  it('signs out from the set-up, back to the landing page, forgetting what it loaded', async () => {
    const { queries } = await renderApp(await signedIn());
    await screen.findByRole('heading', { level: 1, name: FIRST });
    expect(queries.getQueryCache().getAll().length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));
    await waitFor(() =>
      expect(
        screen.getByRole('heading', {
          level: 1,
          name: 'Job hunting is a full-time job. Let your deputy do it.',
        }),
      ).toBeTruthy(),
    );
    // The next person in this tab starts clean.
    // Nothing of the person's is kept; the landing page asks the extension again (#152).
    expect(
      queries
        .getQueryCache()
        .getAll()
        .filter((query) => query.queryKey[0] !== 'extension'),
    ).toEqual([]);
  });

  it('keeps the page when a later refresh of the profile fails', async () => {
    const api = createFakeApi({ delay: 0, checkMs: 0 });
    const { queries } = await renderApp(await signedIn(), {}, api);
    await screen.findByRole('heading', { level: 1, name: FIRST });
    vi.spyOn(api, 'request').mockRejectedValue(new ApiError('offline'));
    await queries.refetchQueries({ queryKey: ['profile'] }).catch(() => {});
    await waitFor(() => expect(queries.getQueryState(['profile'])?.status).toBe('error'));
    expect(screen.getByRole('heading', { level: 1, name: FIRST })).toBeTruthy();
  });

  it('keeps Sign out within reach while the profile is still loading', async () => {
    const api = createFakeApi({ delay: 0, checkMs: 0 });
    vi.spyOn(api, 'request').mockReturnValue(new Promise(() => {}));
    await renderApp(await signedIn(), {}, api, { waitForPage: false });
    expect(await screen.findByRole('button', { name: 'Sign out' })).toBeTruthy();
    // After the shared 300 ms, the wait is read out.
    await waitFor(() =>
      expect(
        screen.getAllByRole('status').some((s) => s.textContent === 'Opening your search desk'),
      ).toBe(true),
    );
  });

  it('shows no footer and no Report a problem until the profile says which page opens (#408)', async () => {
    // So the app's footer never flashes on the way to the set-up.
    const api = createFakeApi({ delay: 0, checkMs: 0 });
    vi.spyOn(api, 'request').mockReturnValue(new Promise(() => {}));
    await renderApp(await signedIn(), {}, api, { waitForPage: false });
    await screen.findByRole('button', { name: 'Sign out' });
    expect(screen.queryByRole('contentinfo')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Report a problem' })).toBeNull();
  });

  it('sends back only what a save may carry, keeping the saved region', async () => {
    const api = createFakeApi({ delay: 0, checkMs: 0 });
    await api.request('PUT', '/me/profile', {
      version: 0,
      firstName: 'Alex',
      lastName: 'Morgan',
      skills: ['TypeScript'],
      location: { city: 'Austin', region: 'TX', country: 'US' },
    });
    const saved = await api.request<Profile>('GET', '/me/profile');
    // What the server adds is on the saved profile…
    expect(saved).toMatchObject({ email: expect.any(String), homeCell: 'iad' });
    const body = saveBody(youSpec, saved, {
      firstName: 'Alexandra',
      lastName: 'Morgan',
      city: 'Dallas',
    });
    // …but not in what goes back, which keeps the rest (skills, the region).
    expect(body).not.toHaveProperty('email');
    expect(body).not.toHaveProperty('createdAt');
    expect(body).toMatchObject({
      version: 1,
      firstName: 'Alexandra',
      skills: ['TypeScript'],
      location: { city: 'Dallas', region: 'TX', country: 'US' },
    });
    // The API's strict schema refuses the server's own fields sent back, and takes the body.
    await expect(api.request('PUT', '/me/profile', { ...saved, version: 1 })).rejects.toMatchObject(
      { kind: 'invalid' },
    );
    await expect(api.request('PUT', '/me/profile', body)).resolves.toMatchObject({ version: 2 });
    // A city cleared is gone; the rest of the place stays.
    expect(saveBody(youSpec, saved, { firstName: 'A', lastName: 'M', city: ' ' }).location).toEqual(
      {
        region: 'TX',
        country: 'US',
      },
    );
  });

  it('moves on under React’s development check (StrictMode mounts twice)', async () => {
    const api = createFakeApi({ delay: 0, checkMs: 0 });
    await renderApp(await signedIn(), { wrapper: StrictMode }, api);
    await passResumeScreen();
  });

  it('keeps what was typed when only other fields changed elsewhere meanwhile', async () => {
    const api = createFakeApi({ delay: 0, checkMs: 0 });
    await api.request('PUT', '/me/profile', { version: 0, firstName: 'Alex', lastName: 'Morgan' });
    const saved = await api.request<Profile>('GET', '/me/profile');
    const request = api.request.bind(api);
    vi.spyOn(api, 'request').mockImplementation(async (method, path, body) => {
      if (method !== 'PUT') return request(method, path, body);
      // Another device saves skills (the names unchanged), and this save never arrives.
      await request('PUT', '/me/profile', {
        ...saveBody(youSpec, saved, valuesOfSaved()),
        skills: ['Go'],
      });
      throw new ApiError('unsure');
    });
    const onSaved = vi.fn();
    render(
      <QueryClientProvider client={new QueryClient()}>
        <ApiContext.Provider value={api}>
          <StepYou profile={saved} onSaved={onSaved} onBack={() => {}} />
        </ApiContext.Provider>
      </QueryClientProvider>,
    );
    fill('Alexandra', 'Morgan');
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    await waitFor(() =>
      expect(alertText()).toContain('That didn’t save. Check your connection, then try again.'),
    );
    expect((screen.getByLabelText('First name') as HTMLInputElement).value).toBe('Alexandra');
    expect(onSaved).not.toHaveBeenCalled();
  });

  it('says at once when a saved field this step doesn’t show is wrong too', async () => {
    const api = createFakeApi({ delay: 0, checkMs: 0 });
    // Saved before a rule changed: a headline now over the limit.
    const saved = { version: 1, firstName: 'Alex', lastName: 'Morgan', headline: 'x'.repeat(201) };
    render(
      <QueryClientProvider client={new QueryClient()}>
        <ApiContext.Provider value={api}>
          <StepYou profile={saved} onSaved={() => {}} onBack={() => {}} />
        </ApiContext.Provider>
      </QueryClientProvider>,
    );
    fill('', 'Morgan');
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    expect(await screen.findByText('Enter your first name.')).toBeTruthy();
    // Shown (not a live region of its own: the status line says it), and part of the form's
    // description, so it is there when the form is come back to.
    await waitFor(() =>
      expect(screen.getByRole('form').getAttribute('aria-describedby')).toBeTruthy(),
    );
    const noteId = screen.getByRole('form').getAttribute('aria-describedby') ?? '';
    const note = document.getElementById(noteId) as HTMLElement;
    expect(note.textContent).toMatch(/^Part of your saved profile no longer fits the rules/);
    expect(note.getAttribute('role')).toBeNull();
    // Fixing the visible field does not hide it: its cause is still there.
    fill('Alex', 'Morgan');
    expect(note.textContent).toMatch(/^Part of your saved profile/);
    // Pressed again: still shown, and said again in the status line (cleared, then said), so it
    // is read again.
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    const saying = () =>
      screen
        .getAllByRole('status')
        .some((status) => status.textContent?.startsWith('Part of your saved profile'));
    expect(saying()).toBe(false);
    await waitFor(() => expect(saying()).toBe(true));
    expect(note.textContent).toMatch(/^Part of your saved profile/);
  });

  it('says something else was saved meanwhile when only other fields changed', async () => {
    const api = createFakeApi({ delay: 0, checkMs: 0 });
    await api.request('PUT', '/me/profile', { version: 0, firstName: 'Alex', lastName: 'Morgan' });
    const saved = await api.request<Profile>('GET', '/me/profile');
    // Another device saves skills (the names unchanged) before this save is sent.
    await api.request('PUT', '/me/profile', {
      ...saveBody(youSpec, saved, valuesOfSaved()),
      skills: ['Go'],
    });
    render(
      <QueryClientProvider client={new QueryClient()}>
        <ApiContext.Provider value={api}>
          <StepYou profile={saved} onSaved={() => {}} onBack={() => {}} />
        </ApiContext.Provider>
      </QueryClientProvider>,
    );
    fill('Alexandra', 'Morgan');
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    await waitFor(() =>
      expect(alertText()).toContain('Something else in your profile was saved meanwhile.'),
    );
    expect((screen.getByLabelText('First name') as HTMLInputElement).value).toBe('Alexandra');
  });

  it('does not claim a lost save went through when nothing new was saved', async () => {
    const api = createFakeApi({ delay: 0, checkMs: 0 });
    await api.request('PUT', '/me/profile', { version: 0, firstName: 'Alex', lastName: 'Morgan' });
    const saved = await api.request<Profile>('GET', '/me/profile');
    const request = api.request.bind(api);
    // The save never arrives; the saved answers already match what is sent.
    vi.spyOn(api, 'request').mockImplementation(async (method, path, body) => {
      if (method === 'PUT') throw new ApiError('unsure');
      return request(method, path, body);
    });
    const onSaved = vi.fn();
    render(
      <QueryClientProvider client={new QueryClient()}>
        <ApiContext.Provider value={api}>
          <StepYou profile={saved} onSaved={onSaved} onBack={() => {}} />
        </ApiContext.Provider>
      </QueryClientProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    await waitFor(() =>
      expect(alertText()).toContain('That didn’t save. Check your connection, then try again.'),
    );
    expect(onSaved).not.toHaveBeenCalled();
  });

  it('says a reason once: typing cancels one about to be said, and said words clear', () => {
    vi.useFakeTimers();
    try {
      const api = createFakeApi({ delay: 0, checkMs: 0 });
      render(
        <QueryClientProvider client={new QueryClient()}>
          <ApiContext.Provider value={api}>
            <StepYou
              profile={{ version: 0, firstName: '', lastName: 'Morgan' }}
              onSaved={() => {}}
              onBack={() => {}}
            />
          </ApiContext.Provider>
        </QueryClientProvider>,
      );
      const said = () =>
        screen.getAllByRole('status').some((s) => s.textContent === 'Enter your first name.');
      const first = screen.getByLabelText('First name');
      first.focus();
      fireEvent.submit(first.closest('form') as HTMLFormElement);
      // Typing straight away: the reason, about to be said, is not.
      fireEvent.change(first, { target: { value: 'A' } });
      act(() => vi.advanceTimersByTime(200));
      expect(said()).toBe(false);
      // Said (Enter again with it empty), then gone from the status line a few seconds later.
      fireEvent.change(first, { target: { value: '' } });
      fireEvent.submit(first.closest('form') as HTMLFormElement);
      act(() => vi.advanceTimersByTime(200));
      expect(said()).toBe(true);
      act(() => vi.advanceTimersByTime(5000));
      expect(said()).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it('shows and says the hidden-field note even when typing starts at once', () => {
    vi.useFakeTimers();
    try {
      const api = createFakeApi({ delay: 0, checkMs: 0 });
      render(
        <QueryClientProvider client={new QueryClient()}>
          <ApiContext.Provider value={api}>
            <StepYou
              profile={{ version: 1, firstName: '', lastName: 'Morgan', headline: 'x'.repeat(201) }}
              onSaved={() => {}}
              onBack={() => {}}
            />
          </ApiContext.Provider>
        </QueryClientProvider>,
      );
      const first = screen.getByLabelText('First name');
      first.focus();
      fireEvent.submit(first.closest('form') as HTMLFormElement);
      fireEvent.change(first, { target: { value: 'A' } });
      act(() => vi.advanceTimersByTime(200));
      // Shown, and still said (a screen reader hears it nowhere else while in a field).
      expect(
        screen
          .getAllByText(/^Part of your saved profile no longer fits the rules/)
          .some((element) => element.getAttribute('role') === 'status'),
      ).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });
});

function fill(first: string, last: string) {
  fireEvent.change(screen.getByLabelText('First name'), { target: { value: first } });
  fireEvent.change(screen.getByLabelText('Last name'), { target: { value: last } });
}

function alertText(): string {
  return screen
    .getAllByRole('alert')
    .map((alert) => alert.textContent)
    .join(' ');
}

/** Step 1's answers as a saved Alex Morgan profile has them. */
function valuesOfSaved() {
  return { firstName: 'Alex', lastName: 'Morgan', city: '' };
}

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { StrictMode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { saveBody } from '../src/components/profile/profile-form.tsx';
import { StepYou, youSpec } from '../src/components/setup/step-you.tsx';
import { ApiError } from '../src/lib/api/client.ts';
import { createFakeApi } from '../src/lib/api/fake.ts';
import { ApiContext } from '../src/lib/api/index.ts';
import type { Profile } from '../src/lib/api/profile.ts';
import { createFakeAuth } from '../src/lib/auth/fake.ts';
import { DASHBOARD_TITLE, renderApp } from './render-app.tsx';
import { giveResume, passResumeScreen, stillReading } from './set-up-steps.ts';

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
    expect(screen.getByText('Step 1 of 6')).toBeTruthy();
    // Sign out stays; Report a problem waits for the app.
    expect(screen.getByRole('button', { name: 'Sign out' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Report a problem' })).toBeNull();
  });

  it('saves every answer, asks the name last while the résumé is read, then opens the app (#473)', async () => {
    const api = createFakeApi({ delay: 0, checkMs: 0 });
    stillReading(api);
    await renderApp(await signedIn(), {}, api);
    await screen.findByRole('heading', { level: 1, name: FIRST });
    // The résumé is required: no Skip, in any build.
    await screen.findByRole('button', { name: 'Choose a file' });
    expect(screen.queryByRole('button', { name: 'Skip for now' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    expect(await screen.findByText('Add your résumé to continue.')).toBeTruthy();
    expect(screen.getByRole('heading', { level: 1, name: FIRST })).toBeTruthy();
    await passResumeScreen();
    fireEvent.click(screen.getByRole('button', { name: 'Actively looking' }));
    // Both emails are optional.
    fireEvent.click(screen.getByRole('checkbox', { name: /job-search tips/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    await screen.findByRole('heading', { level: 1, name: /kind of roles/ });
    fireEvent.change(screen.getByLabelText('Your level, by experience'), {
      target: { value: 'senior' },
    });
    fireEvent.click(await screen.findByText('Engineering manager'));
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    await screen.findByRole('heading', { level: 1, name: /Can you work/ });
    // #417: only the person's own country: no country to pick, its options shown.
    for (const other of ['United States', 'United Kingdom', 'India']) {
      expect(screen.queryByRole('button', { name: other })).toBeNull();
    }
    fireEvent.click(screen.getByRole('button', { name: 'Green card holder' }));
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    await screen.findByRole('heading', { level: 1, name: 'When can you start?' });
    fireEvent.click(screen.getByRole('button', { name: 'Immediately' }));
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    // No résumé read yet: the search starts with the answers given, and asks the name.
    await screen.findByRole('heading', { level: 1, name: /still reviewing your résumé/ });
    expect(screen.getByText(/Engineering manager/)).toBeTruthy();
    fill('Alex', 'Morgan');
    fireEvent.click(screen.getByRole('button', { name: 'Start my search' }));
    expect(await screen.findByRole('heading', { level: 1, name: DASHBOARD_TITLE })).toBeTruthy();
    // Each answer is where job matching and applications read it.
    await waitFor(async () =>
      expect(await api.request('GET', '/me/profile')).toMatchObject({
        firstName: 'Alex',
        lastName: 'Morgan',
        searchStatus: 'active',
        termsVersion: '2026-12-07',
        termsAcceptedAt: expect.any(String),
        marketingEmails: true,
      }),
    );
    expect(await api.request('GET', '/me/preferences/search')).toMatchObject({
      seniority: ['senior'],
    });
    expect(await api.request('GET', '/me/applicant')).toMatchObject({
      noticePeriodDays: 0,
      workAuthorization: [{ country: 'US', authorized: true, needsSponsorship: false }],
    });
  });

  it('offers titles for a short form, and Enter adds the first; a full title is added as typed (#436)', async () => {
    const api = createFakeApi({ delay: 0, checkMs: 0 });
    await renderApp(await signedIn(), {}, api);
    await passResumeScreen();
    fireEvent.click(await screen.findByRole('button', { name: 'Skip' }));
    const field = await screen.findByRole('combobox', { name: 'Job title' });
    fireEvent.focus(field);
    fireEvent.change(field, { target: { value: 'SWE' } });
    const offered = () =>
      within(screen.getByRole('listbox', { name: 'Suggested job titles' })).getAllByRole('option');
    expect(offered().map((option) => option.textContent)).toEqual(['Software engineer']);
    fireEvent.keyDown(field, { key: 'Enter' });
    const chosen = () =>
      screen
        .getAllByRole<HTMLInputElement>('checkbox')
        .filter((box) => box.name === 'role' && box.checked)
        .map((box) => box.value);
    expect(chosen()).toEqual(['Software engineer']);
    fireEvent.change(field, { target: { value: 'Product manager' } });
    expect(screen.queryByRole('listbox', { name: 'Suggested job titles' })).toBeNull();
    fireEvent.keyDown(field, { key: 'Enter' });
    expect(chosen().sort()).toEqual(['Product manager', 'Software engineer']);
    // The mouse over a title changes nothing: Enter adds what was typed, whatever is offered.
    const type = (value: string) => fireEvent.change(field, { target: { value } });
    const enter = () => fireEvent.keyDown(field, { key: 'Enter' });
    type('Analyst');
    const [option] = offered();
    fireEvent.mouseEnter(option as HTMLElement);
    fireEvent.mouseMove(option as HTMLElement);
    expect(option?.getAttribute('aria-selected')).toBe('false');
    expect(field.getAttribute('aria-activedescendant')).toBeNull();
    enter();
    expect(chosen()).toContain('Analyst');
    // An arrow goes to a title, and Enter adds it.
    type('data');
    fireEvent.keyDown(field, { key: 'ArrowDown' });
    fireEvent.keyDown(field, { key: 'ArrowDown' });
    expect(offered()[1]?.getAttribute('aria-selected')).toBe('true');
    enter();
    expect(chosen()).toContain('Data scientist');
    // A short form of a title chosen already is no role of its own.
    type('SWE');
    enter();
    expect(screen.getByText('Software engineer is already on your list.')).toBeTruthy();
    expect(chosen()).not.toContain('SWE');
    // Add means the same as Enter; Escape turns the short form down, and it is added as typed.
    type('TPM');
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    expect(chosen()).toContain('Technical program manager');
    type('EM');
    fireEvent.keyDown(field, { key: 'Escape' });
    fireEvent.focus(field);
    expect(offered()[0]?.getAttribute('aria-selected')).toBe('false');
    enter();
    expect(chosen()).toContain('EM');
    expect(chosen()).not.toContain('Engineering manager');
    // So does Continue, for a title chosen already too: it goes on, with no role "SWE".
    type('SWE');
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    await screen.findByRole('heading', { level: 1, name: /Can you work/ });
    const titles = async () =>
      (await api.request<{ roles: { title: string }[] }>('GET', '/me/roles')).roles.map(
        (role) => role.title,
      );
    await waitFor(async () => expect(await titles()).toContain('EM'));
    expect(await titles()).toContain('Software engineer');
    expect(await titles()).not.toContain('SWE');
  });

  it('going Back to the roles while they save shows the ones chosen, and Continue keeps them (#694)', async () => {
    const api = createFakeApi({ delay: 0, checkMs: 0 });
    await renderApp(await signedIn(), {}, api);
    await passResumeScreen();
    fireEvent.click(await screen.findByRole('button', { name: 'Skip' }));
    await screen.findByRole('combobox', { name: 'Job title' });
    const chosen = () =>
      screen
        .getAllByRole<HTMLInputElement>('checkbox')
        .filter((box) => box.name === 'role' && box.checked)
        .map((box) => box.value)
        .sort();
    const add = (title: string) => {
      fireEvent.change(screen.getByRole('combobox', { name: 'Job title' }), {
        target: { value: title },
      });
      fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    };
    add('Nurse');
    add('Teacher');
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    await screen.findByRole('heading', { level: 1, name: /Can you work/ });
    fireEvent.click(screen.getByRole('button', { name: /Back/ }));
    await screen.findByRole('combobox', { name: 'Job title' });
    expect(chosen()).toEqual(['Nurse', 'Teacher']);
    add('Welder');
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    await screen.findByRole('heading', { level: 1, name: /Can you work/ });
    const titles = async () =>
      (await api.request<{ roles: { title: string }[] }>('GET', '/me/roles')).roles
        .map((role) => role.title)
        .sort();
    await waitFor(async () => expect(await titles()).toEqual(['Nurse', 'Teacher', 'Welder']));
  });

  it('a read begun while the job titles save never replaces them when it ends late (#694)', async () => {
    const api = createFakeApi({ delay: 0, checkMs: 0 });
    const request = api.request.bind(api);
    let saveTeacher: (() => void) | undefined;
    let endRead: (() => void) | undefined;
    vi.spyOn(api, 'request').mockImplementation(async (method, path, body) => {
      if (method === 'POST' && (body as { title?: string } | undefined)?.title === 'Teacher') {
        await new Promise<void>((resolve) => {
          saveTeacher = resolve;
        });
      }
      const answer = await request(method, path, body);
      // The first read after Back, begun with only Nurse saved.
      if (method === 'GET' && path === '/me/roles' && saveTeacher && !endRead) {
        await new Promise<void>((resolve) => {
          endRead = resolve;
        });
      }
      return answer as never;
    });
    await renderApp(await signedIn(), {}, api);
    await passResumeScreen();
    fireEvent.click(await screen.findByRole('button', { name: 'Skip' }));
    for (const title of ['Nurse', 'Teacher']) {
      fireEvent.change(await screen.findByRole('combobox', { name: 'Job title' }), {
        target: { value: title },
      });
      fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    }
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    await waitFor(() => expect(saveTeacher).toBeDefined());
    fireEvent.click(await screen.findByRole('button', { name: /Back/ }));
    await waitFor(() => expect(endRead).toBeDefined());
    await act(async () => saveTeacher?.());
    await waitFor(async () =>
      expect((await request<{ roles: unknown[] }>('GET', '/me/roles')).roles).toHaveLength(2),
    );
    await act(async () => endRead?.());
    fireEvent.click(screen.getByRole('button', { name: /Back/ }));
    await screen.findByRole('heading', { level: 1, name: 'How actively are you looking?' });
    fireEvent.click(screen.getByRole('button', { name: 'Skip' }));
    await screen.findByRole('combobox', { name: 'Job title' });
    const chosen = screen
      .getAllByRole<HTMLInputElement>('checkbox')
      .filter((box) => box.name === 'role' && box.checked)
      .map((box) => box.value);
    expect(chosen.sort()).toEqual(['Nurse', 'Teacher']);
  });

  describe('job titles changed while an earlier save is under way (#694)', () => {
    const box = (title: string) =>
      screen
        .getAllByRole<HTMLInputElement>('checkbox')
        .find((one) => one.name === 'role' && one.value === title);
    const add = async (title: string) => {
      fireEvent.change(await screen.findByRole('combobox', { name: 'Job title' }), {
        target: { value: title },
      });
      fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    };
    const onward = async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
      await screen.findByRole('heading', { level: 1, name: /Can you work/ });
    };
    const goBack = async () => {
      fireEvent.click(screen.getByRole('button', { name: /Back/ }));
      await screen.findByRole('combobox', { name: 'Job title' });
    };
    /** The roles screen, where each new title's save waits for `answer`. */
    async function held() {
      const api = createFakeApi({ delay: 0, checkMs: 0 });
      const request = api.request.bind(api);
      const answers: ((ok: boolean) => void)[] = [];
      vi.spyOn(api, 'request').mockImplementation(async (method, path, body) => {
        if (method === 'POST' && path === '/me/roles') {
          const ok = await new Promise<boolean>((resolve) => {
            answers.push(resolve);
          });
          if (!ok) throw new ApiError('offline');
        }
        return (await request(method, path, body)) as never;
      });
      await renderApp(await signedIn(), {}, api);
      await passResumeScreen();
      fireEvent.click(await screen.findByRole('button', { name: 'Skip' }));
      const answer = async (at: number, ok: boolean) => {
        await waitFor(() => expect(answers.length).toBeGreaterThan(at));
        await act(async () => answers[at]?.(ok));
      };
      const saved = async () =>
        (await request<{ roles: { title: string }[] }>('GET', '/me/roles')).roles.map(
          (role) => role.title,
        );
      return { answer, answers, saved };
    }

    it('a title removed before it was saved stays removed on coming Back again', async () => {
      const { answer, answers, saved } = await held();
      await add('Nurse');
      await add('Teacher');
      await onward();
      await goBack();
      fireEvent.click(box('Nurse') as HTMLElement);
      await onward();
      // The first save lands, with the title since removed; the second has not run.
      await answer(0, true);
      await waitFor(() => expect(answers).toHaveLength(2));
      await goBack();
      expect(box('Nurse')?.checked ?? false).toBe(false);
      expect(box('Teacher')?.checked).toBe(true);
      await onward();
      await answer(1, true);
      await waitFor(async () => expect(await saved()).toEqual(['Teacher']));
    });

    it('an older list that failed is not offered to try again once a newer one is on its way', async () => {
      const { answer, saved } = await held();
      await add('Nurse');
      await onward();
      await goBack();
      fireEvent.click(box('Nurse') as HTMLElement);
      await add('Teacher');
      await onward();
      await answer(0, false);
      // The newer list's save has begun.
      await answer(1, true);
      expect(screen.queryByText(/Your last answers didn’t save/)).toBeNull();
      await waitFor(async () => expect(await saved()).toEqual(['Teacher']));
    });
  });

  describe('the answers kept in the tab (#694)', () => {
    const STORE = 'jobdeputy.getStarted';
    const keptFor = (account: string, roles: string[]) =>
      sessionStorage.setItem(
        STORE,
        JSON.stringify({ account, answers: { levels: ['senior'], status: 'open', roles } }),
      );
    const checked = () =>
      screen
        .getAllByRole<HTMLInputElement>('checkbox')
        .filter((box) => box.name === 'role' && box.checked)
        .map((box) => box.value)
        .sort();

    it('never stand in for the saved job titles, which can be newer', async () => {
      const api = createFakeApi({ delay: 0, checkMs: 0 });
      for (const title of ['Nurse', 'Welder']) await api.request('POST', '/me/roles', { title });
      keptFor('new@example.com', ['Nurse']);
      await renderApp(await signedIn(), {}, api);
      await passResumeScreen();
      fireEvent.click(await screen.findByRole('button', { name: 'Skip' }));
      await screen.findByRole('combobox', { name: 'Job title' });
      expect(checked()).toEqual(['Nurse', 'Welder']);
    });

    it.each([
      [
        'the person’s own are shown again after a reload',
        'new@example.com',
        'Your level, by experience',
      ],
      // Without a level of their own, the one their résumé says is shown, named so.
      ['another account’s never are', 'someone-else@example.com', 'Your level, from your résumé'],
    ])('%s', async (_what, account, label) => {
      keptFor(account, []);
      await renderApp(await signedIn());
      await passResumeScreen();
      fireEvent.click(await screen.findByRole('button', { name: 'Skip' }));
      expect(await screen.findByLabelText(label)).toBeTruthy();
    });

    it('are forgotten at sign-out', async () => {
      keptFor('new@example.com', ['Nurse']);
      await renderApp(await signedIn());
      fireEvent.click(await screen.findByRole('button', { name: 'Sign out' }));
      await waitFor(() => expect(sessionStorage.getItem(STORE)).toBeNull());
    });
  });

  it('saves edited experience to the résumé’s structured copy, and nothing when unchanged (#479)', async () => {
    for (const edit of [true, false]) {
      const api = createFakeApi({ delay: 0, checkMs: 0 });
      const { calls } = withReadResume(api);
      await toReview(api);
      if (edit) {
        fireEvent.click(screen.getByRole('button', { name: 'Edit Staff engineer' }));
        fireEvent.change(screen.getByLabelText('Job title'), {
          target: { value: 'Principal engineer' },
        });
      }
      fireEvent.click(screen.getByRole('button', { name: 'Confirm and start searching' }));
      await screen.findByRole('heading', { level: 1, name: DASHBOARD_TITLE });
      const puts = calls.filter(([method]) => method === 'PUT');
      if (edit) {
        expect(puts).toHaveLength(1);
        expect(puts[0]?.[2]).toMatchObject({
          savedAt: 'saved-1',
          resume: {
            experience: [
              {
                id: 'e1',
                employer: 'Acme Cloud',
                title: 'Principal engineer',
                start: 'Mar 2021',
                bullets: ['Led the platform team.'],
              },
            ],
          },
        });
      } else {
        expect(puts).toEqual([]);
      }
      cleanup();
      sessionStorage.clear();
    }
  });

  it('saves the phone, city and links the review showed from the résumé, so the Profile has them (#674)', async () => {
    // The fake's own reading: +1 206 555 0100, Seattle, a LinkedIn and a GitHub address.
    const api = createFakeApi({ delay: 0, checkMs: 0 });
    await toReview(api);
    expect(screen.getByText('+1 206 555 0100')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Confirm and start searching' }));
    await screen.findByRole('heading', { level: 1, name: DASHBOARD_TITLE });
    await waitFor(async () =>
      expect(await api.request('GET', '/me/profile')).toMatchObject({
        phone: { countryCode: '+1', number: '206 555 0100' },
        location: { country: 'US', city: 'Seattle' },
        links: {
          linkedin: 'https://linkedin.com/in/alexmorgan',
          github: 'https://github.com/alexmorgan',
        },
      }),
    );
  });

  it('opens the next screen while the save is still under way (#408)', async () => {
    const api = createFakeApi({ delay: 0, checkMs: 0 });
    await toRoles(api);
    const request = api.request.bind(api);
    // Every save hangs: Continue must not wait for it.
    const hanging = vi
      .spyOn(api, 'request')
      .mockImplementation((method, path, body) =>
        method === 'GET' ? request(method, path, body) : new Promise(() => {}),
      );
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    expect(await screen.findByRole('heading', { level: 1, name: /Can you work/ })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Saving/ })).toBeNull();
    hanging.mockRestore();
  });

  it('moves on at once, says when the last answers didn’t save, and saves them on Try again (#408)', async () => {
    const api = createFakeApi({ delay: 0, checkMs: 0 });
    await toRoles(api);
    const request = api.request.bind(api);
    const failing = vi
      .spyOn(api, 'request')
      .mockImplementation((method, path, body) =>
        method === 'GET' ? request(method, path, body) : Promise.reject(new ApiError('offline')),
      );
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    // The next screen opens without waiting for the save; its failure is said there.
    await screen.findByRole('heading', { level: 1, name: /Can you work/ });
    expect(await screen.findByText(/Your last answers didn’t save/)).toBeTruthy();
    // Both have failed: the job titles, then the level.
    const saves = () => failing.mock.calls.filter(([method]) => method !== 'GET');
    await waitFor(() =>
      expect(saves().map(([, path]) => path)).toEqual(['/me/roles', '/me/preferences/search']),
    );
    await act(async () => {});
    failing.mockRestore();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(screen.queryByText(/Your last answers didn’t save/)).toBeNull());
    // The save runs behind: saved once it lands. Waited for as long as a slow CI machine needs
    // (the default 1 s once ran out there before the retried save landed).
    await waitFor(
      async () =>
        expect(await api.request('GET', '/me/preferences/search')).toMatchObject({
          seniority: ['senior'],
        }),
      { timeout: 10_000 },
    );
    // #694: and the job titles, whose save failed first.
    expect((await api.request<{ roles: unknown[] }>('GET', '/me/roles')).roles).not.toEqual([]);
  });

  it('saves nothing for a screen skipped (#408)', async () => {
    const api = createFakeApi({ delay: 0, checkMs: 0 });
    await toStatus(api);
    const save = vi.spyOn(api, 'request');
    fireEvent.click(screen.getByRole('button', { name: 'Skip' }));
    await screen.findByRole('heading', { level: 1, name: /kind of roles/ });
    expect(save.mock.calls.filter(([method]) => method !== 'GET')).toHaveLength(0);
  });

  it('starts the roles from the résumé: its titles to pick, its level already set (#547)', async () => {
    const api = createFakeApi({ delay: 0, checkMs: 0 });
    await toStatus(api);
    fireEvent.click(screen.getByRole('button', { name: 'Skip' }));
    await screen.findByRole('heading', { level: 1, name: /kind of roles/ });
    const level = (await screen.findByLabelText(
      'Your level, from your résumé',
    )) as HTMLSelectElement;
    expect(level.value).toBe('lead');
    expect(screen.getByText(/^Level set to Lead/)).toBeTruthy();
    const title = await screen.findByRole('checkbox', { name: 'Senior software engineer' });
    // Offered, not chosen for them.
    expect((title as HTMLInputElement).checked).toBe(false);
    fireEvent.click(title);
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    await waitFor(async () =>
      expect(await api.request('GET', '/me/preferences/search')).toMatchObject({
        // The title's own level too, or its jobs would be left out.
        seniority: ['lead', 'senior'],
      }),
    );
  });

  it('keeps “Any level” when the person picks it over the résumé’s (#547)', async () => {
    const api = createFakeApi({ delay: 0, checkMs: 0 });
    await toStatus(api);
    fireEvent.click(screen.getByRole('button', { name: 'Skip' }));
    await screen.findByRole('heading', { level: 1, name: /kind of roles/ });
    fireEvent.change(await screen.findByLabelText('Your level, from your résumé'), {
      target: { value: '' },
    });
    const level = screen.getByLabelText('Your level, by experience') as HTMLSelectElement;
    expect(level.value).toBe('');
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Senior software engineer' }));
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    await screen.findByRole('heading', { level: 1, name: /Can you work/ });
    await waitFor(async () =>
      expect(await api.request('GET', '/me/preferences/search')).toMatchObject({
        version: 1,
        seniority: [],
      }),
    );
  });

  it('never replaces “Any level” once the titles are begun, read late or on Back (#547)', async () => {
    const api = createFakeApi({ delay: 0, checkMs: 0 });
    const request = api.request.bind(api);
    let ready = false;
    vi.spyOn(api, 'request').mockImplementation(async (method, path, body) =>
      path === '/me/profile/suggestions' && !ready
        ? ({ status: 'reading' } as never)
        : request(method, path, body),
    );
    await toStatus(api);
    fireEvent.click(screen.getByRole('button', { name: 'Skip' }));
    await screen.findByRole('heading', { level: 1, name: /kind of roles/ });
    // A click with no focus, as Safari's tap on a checkbox.
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Software engineer' }));
    ready = true;
    // The résumé's titles arrive, after the examples; the level stays as shown.
    fireEvent.click(
      await screen.findByRole('checkbox', { name: 'Senior software engineer' }, { timeout: 5_000 }),
    );
    const level = screen.getByLabelText('Your level, by experience') as HTMLSelectElement;
    expect(level.value).toBe('');
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    await screen.findByRole('heading', { level: 1, name: /Can you work/ });
    await waitFor(async () =>
      expect(await api.request('GET', '/me/preferences/search')).toMatchObject({
        version: 1,
        seniority: [],
      }),
    );
  }, 10_000);

  it('keeps the résumé given when they go Back to it, and forgets one removed there (#682)', async () => {
    const api = createFakeApi({ delay: 0, checkMs: 0 });
    await toStatus(api);
    const back = async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Back' }));
      await screen.findByRole('heading', { level: 1, name: FIRST });
    };
    await back();
    // Still there: Continue works at once, with no second upload.
    const list = await screen.findByRole('list', { name: 'Your résumé' });
    // Ready from its first frame: not checked, or said to be ready, again.
    expect(within(list).getByText('Ready')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    await screen.findByRole('heading', { level: 1, name: 'How actively are you looking?' });
    expect(
      (await api.request<{ documents: unknown[] }>('GET', '/me/documents')).documents,
    ).toHaveLength(1);
    // Removed, it doesn't come back; the next one given does.
    await back();
    fireEvent.click(await screen.findByRole('button', { name: /^Remove/ }));
    await screen.findByRole('button', { name: 'Choose a file' });
    await giveResume();
    await back();
    expect(await screen.findByRole('list', { name: 'Your résumé' })).toBeTruthy();
    expect(
      (await api.request<{ documents: unknown[] }>('GET', '/me/documents')).documents,
    ).toHaveLength(1);
  });

  it('keeps “Any level” after a look back at the same résumé (#682)', async () => {
    const api = createFakeApi({ delay: 0, checkMs: 0 });
    const request = api.request.bind(api);
    let ready = false;
    vi.spyOn(api, 'request').mockImplementation(async (method, path, body) =>
      path === '/me/profile/suggestions' && !ready
        ? ({ status: 'reading' } as never)
        : request(method, path, body),
    );
    await toStatus(api);
    const toKind = async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Skip' }));
      await screen.findByRole('heading', { level: 1, name: /kind of roles/ });
    };
    await toKind();
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Software engineer' }));
    ready = true;
    await screen.findByRole('checkbox', { name: 'Senior software engineer' }, { timeout: 5_000 });
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    await screen.findByRole('heading', { level: 1, name: 'How actively are you looking?' });
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    await screen.findByRole('heading', { level: 1, name: FIRST });
    await screen.findByRole('list', { name: 'Your résumé' });
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    await screen.findByRole('heading', { level: 1, name: 'How actively are you looking?' });
    await toKind();
    await screen.findByRole('checkbox', { name: 'Senior software engineer' });
    expect((screen.getByLabelText('Your level, by experience') as HTMLSelectElement).value).toBe(
      '',
    );
  }, 10_000);

  it('forgets what the last résumé said when another is given (#547)', async () => {
    const api = createFakeApi({ delay: 0, checkMs: 0 });
    const request = api.request.bind(api);
    let another = false;
    vi.spyOn(api, 'request').mockImplementation(async (method, path, body) =>
      path === '/me/profile/suggestions' && another
        ? // Slow: until it answers, nothing of the last one's may stand in.
          new Promise<never>(() => {})
        : request(method, path, body),
    );
    await toStatus(api);
    fireEvent.click(screen.getByRole('button', { name: 'Skip' }));
    await screen.findByLabelText('Your level, from your résumé');
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    await screen.findByRole('heading', { level: 1, name: 'How actively are you looking?' });
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    await screen.findByRole('heading', { level: 1, name: FIRST });
    fireEvent.click(await screen.findByRole('button', { name: /^Remove/ }));
    another = true;
    await giveResume();
    fireEvent.click(screen.getByRole('button', { name: 'Skip' }));
    await screen.findByRole('heading', { level: 1, name: /kind of roles/ });
    expect(await screen.findByLabelText('Your level, by experience')).toBeTruthy();
    expect(await screen.findByRole('checkbox', { name: 'Software engineer' })).toBeTruthy();
    expect(screen.queryByRole('checkbox', { name: 'Staff software engineer' })).toBeNull();
  });

  it('saves a level picked after the titles were begun (#547)', async () => {
    const api = createFakeApi({ delay: 0, checkMs: 0 });
    stillReading(api);
    await toStatus(api);
    fireEvent.click(screen.getByRole('button', { name: 'Skip' }));
    await screen.findByRole('heading', { level: 1, name: /kind of roles/ });
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Software engineer' }));
    const level = screen.getByLabelText('Your level, by experience') as HTMLSelectElement;
    fireEvent.change(level, { target: { value: 'junior' } });
    expect(level.value).toBe('junior');
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    await waitFor(async () =>
      expect(await api.request('GET', '/me/preferences/search')).toMatchObject({
        seniority: ['junior'],
      }),
    );
  });

  it('shows the set-up at night, with the toggle, and the app after it keeps the choice (#910, #1202, #1219)', async () => {
    localStorage.setItem('jd-landing-mode', 'night');
    try {
      const api = createFakeApi({ delay: 0, checkMs: 0 });
      const { unmount } = await renderApp(await signedIn(), {}, api);
      await screen.findByRole('heading', { level: 1, name: FIRST });
      const frame = () => document.querySelector('[data-mode]');
      expect(frame()?.getAttribute('data-mode')).toBe('night');
      // The cream mark on the dark header.
      expect(document.querySelector('header img')?.getAttribute('src')).toBe(
        '/jobdeputy-mark-light.svg',
      );
      fireEvent.click(screen.getByRole('button', { name: 'Switch to day mode' }));
      expect(frame()?.getAttribute('data-mode')).toBe('day');
      expect(localStorage.getItem('jd-landing-mode')).toBe('day');
      // The six steps keep the choice: night again on the next one once it is chosen.
      fireEvent.click(screen.getByRole('button', { name: 'Switch to night mode' }));
      await passResumeScreen();
      expect(frame()?.getAttribute('data-mode')).toBe('night');
      unmount();
      // #1219: past the set-up, the app's pages keep the same choice, with the toggle in the header.
      await api.request('PUT', '/me/profile', {
        version: 0,
        firstName: 'Alex',
        lastName: 'Morgan',
      });
      await renderApp(await signedIn(), {}, api);
      await screen.findByRole('heading', { level: 1, name: DASHBOARD_TITLE });
      expect(frame()?.getAttribute('data-mode')).toBe('night');
      fireEvent.click(screen.getByRole('button', { name: 'Switch to day mode' }));
      expect(frame()?.getAttribute('data-mode')).toBe('day');
      expect(localStorage.getItem('jd-landing-mode')).toBe('day');
    } finally {
      localStorage.removeItem('jd-landing-mode');
    }
  });

  it('takes someone with a profile straight to the Dashboard (#855)', async () => {
    const api = createFakeApi({ delay: 0, checkMs: 0 });
    await api.request('PUT', '/me/profile', { version: 0, firstName: 'Alex', lastName: 'Morgan' });
    await renderApp(await signedIn(), {}, api);
    expect(await screen.findByRole('heading', { level: 1, name: DASHBOARD_TITLE })).toBeTruthy();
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

  it('asks the name on the last screen when the résumé isn’t read yet, and saves it trimmed (#473)', async () => {
    const api = createFakeApi({ delay: 0, checkMs: 0 });
    await toLast(api);
    const save = vi.spyOn(api, 'request');
    fill(' Alex ', 'Morgan');
    fireEvent.click(screen.getByRole('button', { name: 'Start my search' }));
    await screen.findByRole('heading', { level: 1, name: DASHBOARD_TITLE });
    expect(save).toHaveBeenCalledWith(
      'PUT',
      '/me/profile',
      expect.objectContaining({ version: 0, firstName: 'Alex', lastName: 'Morgan' }),
    );
  });

  it('marks what is missing beside it, and starts at the first', async () => {
    const api = createFakeApi({ delay: 0, checkMs: 0 });
    await toLast(api);
    // Already spied on (the résumé still being read): only the calls from here count.
    const save = vi.spyOn(api, 'request');
    save.mockClear();
    fill('', 'x'.repeat(101));
    fireEvent.click(screen.getByRole('button', { name: 'Start my search' }));
    expect(await screen.findByText('Enter your first name.')).toBeTruthy();
    expect(screen.getByLabelText('Last name').getAttribute('aria-invalid')).toBe('true');
    await waitFor(() => expect(document.activeElement).toBe(screen.getByLabelText('First name')));
    // What this screen saves (an earlier screen's save may still be finishing behind it).
    const mine = save.mock.calls.filter(
      ([method, path]) => method !== 'GET' && (path === '/me/profile' || path === '/me/applicant'),
    );
    expect(mine).toHaveLength(0);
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

/** #473: the set-up's first screen, the résumé. */
const FIRST = /begin with your résumé/;

/** Signs a new account in, agrees to the terms and uploads a résumé: the search status. */
async function toStatus(api: ReturnType<typeof createFakeApi>) {
  await renderApp(await signedIn(), {}, api);
  await passResumeScreen();
}

/** The roles screen, a title picked and the level Senior: Continue saves them. */
async function toRoles(api: ReturnType<typeof createFakeApi>) {
  await toStatus(api);
  fireEvent.click(screen.getByRole('button', { name: 'Skip' }));
  await screen.findByRole('heading', { level: 1, name: /kind of roles/ });
  fireEvent.change(screen.getByLabelText(/^Your level/), {
    target: { value: 'senior' },
  });
  // The first title offered: the résumé's own, or an example while it is still being read.
  fireEvent.click((await screen.findAllByRole('checkbox'))[0] as HTMLElement);
}

/** The last screen with no résumé read: it asks the name. */
async function toLast(api: ReturnType<typeof createFakeApi>) {
  stillReading(api);
  // The roles screen needs a title (it has no Skip).
  await toRoles(api);
  fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
  await screen.findByRole('heading', { level: 1, name: /Can you work/ });
  fireEvent.click(screen.getByRole('button', { name: 'Skip' }));
  await screen.findByRole('heading', { level: 1, name: 'When can you start?' });
  fireEvent.click(screen.getByRole('button', { name: 'Skip' }));
  await screen.findByRole('heading', { level: 1, name: /still reviewing your résumé/ });
}

const STRUCTURED_PATH = `/me/documents/${'01RESUME'}/structured`;

/** The résumé as read: suggestions ready, and its structured copy behind them (#479). */
function withReadResume(api: ReturnType<typeof createFakeApi>) {
  const request = api.request.bind(api);
  const calls: [string, string, unknown][] = [];
  vi.spyOn(api, 'request').mockImplementation(async (method, path, body) => {
    if (path === '/me/profile/suggestions') {
      return {
        status: 'ready',
        documentId: '01RESUME',
        savedAt: 'saved-1',
        profile: { firstName: 'Alex', lastName: 'Morgan', skills: ['TypeScript'] },
        experience: [
          {
            company: 'Acme Cloud',
            title: 'Staff engineer',
            start: '2021-03',
            description: 'Led the platform team.',
          },
        ],
        education: [],
      } as never;
    }
    if (path === STRUCTURED_PATH) {
      calls.push([method, path, body]);
      if (method === 'GET') {
        return {
          resume: {
            contact: { name: 'Alex Morgan', links: [] },
            skills: [],
            experience: [
              {
                id: 'e1',
                employer: 'Acme Cloud',
                title: 'Staff engineer',
                start: 'Mar 2021',
                end: 'Present',
                bullets: ['Led the platform team.'],
              },
            ],
            education: [],
            certifications: [],
            projects: [],
          },
          edited: false,
          savedAt: 'saved-1',
        } as never;
      }
      return { savedAt: 'saved-2' } as never;
    }
    return request(method, path, body);
  });
  return { calls };
}

/** The last screen with the résumé read: Review your profile. */
async function toReview(api: ReturnType<typeof createFakeApi>) {
  await toRoles(api);
  fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
  await screen.findByRole('heading', { level: 1, name: /Can you work/ });
  fireEvent.click(screen.getByRole('button', { name: 'Skip' }));
  await screen.findByRole('heading', { level: 1, name: 'When can you start?' });
  fireEvent.click(screen.getByRole('button', { name: 'Skip' }));
  await screen.findByRole('heading', { level: 1, name: 'Review your profile' });
}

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

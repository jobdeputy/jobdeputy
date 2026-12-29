import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ProfilePage } from '../src/components/profile/profile-page.tsx';
import { ApiError } from '../src/lib/api/client.ts';
import { createFakeApi } from '../src/lib/api/fake.ts';
import { ApiContext } from '../src/lib/api/index.ts';
import type { OpenJobs } from '../src/lib/api/open-jobs.ts';
import { useProfile } from '../src/lib/api/profile.ts';
import { type AuditEntry, assistantSaves } from '../src/lib/api/saved-by.ts';
import { factText } from './fact-text.ts';
import { openProfileSections } from './open-profile.ts';

// #674: the Profile shows everything the deputy saved or worked out, and where it came from.

afterEach(() => {
  cleanup();
});

function Page() {
  const profile = useProfile();
  return profile.data ? <ProfilePage profile={profile.data} /> : null;
}

function show(api: ReturnType<typeof createFakeApi>) {
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retryDelay: 0 } } })}
    >
      <ApiContext.Provider value={api}>
        <Page />
      </ApiContext.Provider>
    </QueryClientProvider>,
  );
}

/** A group on the page: its heading's head row's parent. */
function groupOf(name: string): HTMLElement {
  const heading = screen.getByRole('heading', { level: 3, name });
  return heading.parentElement?.parentElement as HTMLElement;
}

function facts(name: string): string[] {
  return Array.from(groupOf(name).querySelectorAll('dt')).map(
    (dt) => `${dt.textContent}: ${factText(dt.nextElementSibling)}`,
  );
}

async function withProfile(api: ReturnType<typeof createFakeApi>, more = {}) {
  await api.request('PUT', '/me/profile', {
    version: 0,
    firstName: 'Sam',
    lastName: 'Example',
    yearsExperience: 7,
    searchStatus: 'open',
    skills: ['Go', 'SQL'],
    ...more,
  });
}

const READY = {
  documentId: '01RESUME',
  title: 'Sam résumé',
  fileName: 'sam.pdf',
  format: 'pdf',
  status: 'ready',
  isDefault: true,
  version: 1,
  createdAt: '2026-12-01T00:00:00Z',
};

/** The fake, with one ready résumé: its sections (`structured`) or, before them, its reading. */
function withResume(
  api: ReturnType<typeof createFakeApi>,
  structured: boolean,
  /** Runs before each answer: may hold it, or throw. */
  first: (path: string) => Promise<void> = async () => {},
) {
  const request = api.request.bind(api);
  vi.spyOn(api, 'request').mockImplementation(async (method, path, body) => {
    await first(path);
    if (path === '/me/documents' && method === 'GET') return { documents: [READY] } as never;
    if (path === '/me/documents/01RESUME/structured' && method === 'GET') {
      if (!structured) throw new ApiError('conflict', { status: 409, code: 'not_structured' });
      return {
        savedAt: 'saved-1',
        edited: false,
        resume: {
          contact: { name: 'Sam Example', links: [] },
          skills: [],
          experience: [
            { id: 'e1', employer: 'Acme', title: 'Lead engineer', start: 'Mar 2021', bullets: [] },
          ],
          education: [{ id: 's1', school: 'State University', degree: 'BSc', details: [] }],
          certifications: [],
          projects: [],
        },
      } as never;
    }
    if (path === '/me/profile/suggestions') {
      return {
        status: 'ready',
        documentId: '01RESUME',
        profile: { skills: ['go'] },
        experience: [{ company: 'Initech', title: 'Engineer', start: '2019-01', end: '2020-06' }],
        education: [{ school: 'City College', degree: 'BA', end: '2018' }],
      } as never;
    }
    return request(method, path, body);
  });
}

describe('From your résumé (#674)', () => {
  it('lists the roles and schools from the résumé’s sections, said to be read from it', async () => {
    const api = createFakeApi({ delay: 0 });
    await withProfile(api);
    withResume(api, true);
    show(api);
    await screen.findByRole('heading', { level: 3, name: 'Recent roles' });
    await within(groupOf('Recent roles')).findByText('Lead engineer, Acme');
    expect(within(groupOf('Recent roles')).getByText('Mar 2021 – present')).toBeTruthy();
    expect(within(groupOf('Education')).getByText('BSc, State University')).toBeTruthy();
    expect(
      within(groupOf('Recent roles')).getByText('Read from your résumé: check it'),
    ).toBeTruthy();
    expect(facts('Experience')).toEqual(['Years of experience: 7 years']);
    // The résumé's Edit opens its sections.
    expect(screen.getByRole('button', { name: /Edit\s+Sam résumé/ })).toBeTruthy();
    // The skills the reading found are said to come from it.
    const have = screen.getByRole('heading', { level: 3, name: 'Skills you have' }).parentElement;
    expect(within(have as HTMLElement).getByText('Read from your résumé: check it')).toBeTruthy();
  });

  it('never says "None found" while its reads are on their way (#650)', async () => {
    const api = createFakeApi({ delay: 0 });
    await withProfile(api);
    let answer: (() => void) | undefined;
    withResume(api, true, async (path) => {
      if (!path.endsWith('/structured')) return;
      await new Promise<void>((resolve) => {
        answer = resolve;
      });
    });
    show(api);
    // #1241: the résumé's groups are inside About you.
    await screen.findByRole('heading', { level: 2, name: 'About you' });
    await waitFor(() => expect(answer).toBeDefined());
    expect(screen.queryByText('None found.')).toBeNull();
    expect(screen.queryByText(/^No résumé yet/)).toBeNull();
    answer?.();
    expect(await screen.findByText('Lead engineer, Acme')).toBeTruthy();
  });

  it('says so when they fail, and reads them again on Try again (#650)', async () => {
    const api = createFakeApi({ delay: 0 });
    await withProfile(api);
    let broken = true;
    withResume(api, true, async (path) => {
      if (broken && /\/(structured|suggestions)$/.test(path)) {
        throw new ApiError('invalid', { status: 400 });
      }
    });
    show(api);
    expect(
      await screen.findByText(/What your deputy read in your résumé couldn’t load/),
    ).toBeTruthy();
    expect(screen.queryByText('None found.')).toBeNull();
    broken = false;
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('Lead engineer, Acme')).toBeTruthy();
  });

  it('says so when the list of résumés fails, and reads it again on Try again (#650)', async () => {
    const api = createFakeApi({ delay: 0 });
    await withProfile(api);
    let broken = true;
    withResume(api, true, async (path) => {
      if (broken && path === '/me/documents') throw new ApiError('invalid', { status: 400 });
    });
    show(api);
    expect(
      await screen.findByText(/What your deputy read in your résumé couldn’t load/),
    ).toBeTruthy();
    broken = false;
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('Lead engineer, Acme')).toBeTruthy();
  });

  it('shows what the reading found before the résumé has sections', async () => {
    const api = createFakeApi({ delay: 0 });
    await withProfile(api);
    withResume(api, false);
    show(api);
    await screen.findByRole('heading', { level: 3, name: 'Recent roles' });
    await within(groupOf('Recent roles')).findByText('Engineer, Initech');
    expect(within(groupOf('Recent roles')).getByText('2019-01 – 2020-06')).toBeTruthy();
    expect(within(groupOf('Education')).getByText('BA, City College')).toBeTruthy();
  });

  it('says how to get there when there is no résumé yet', async () => {
    const api = createFakeApi({ delay: 0 });
    await withProfile(api);
    show(api);
    await screen.findByRole('heading', { level: 3, name: 'Recent roles' });
    const none =
      'No résumé yet. Add one under You, then Résumés, and what your deputy reads in it shows here.';
    expect(await within(groupOf('Recent roles')).findByText(none)).toBeTruthy();
  });

  it('edits the years of experience, and refuses what isn’t a whole number', async () => {
    const api = createFakeApi({ delay: 0 });
    await withProfile(api);
    show(api);
    fireEvent.click(await screen.findByRole('button', { name: 'Edit Experience' }));
    const field = screen.getByLabelText('Years of experience');
    fireEvent.change(field, { target: { value: '7.5' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await screen.findByText('Enter a whole number of years, from 0 to 70.');
    fireEvent.change(screen.getByLabelText('Years of experience'), { target: { value: '8' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(facts('Experience')).toEqual(['Years of experience: 8 years']));
    expect(await api.request('GET', '/me/profile')).toMatchObject({
      yearsExperience: 8,
      firstName: 'Sam',
    });
  });
});

describe('Your search (#674)', () => {
  it('shows the set-up’s answers and the search settings, and saves a change keeping the rest', async () => {
    const api = createFakeApi({ delay: 0 });
    await withProfile(api);
    await api.request('PUT', '/me/preferences/search', {
      version: 0,
      seniority: ['senior'],
      workplace: ['remote', 'hybrid'],
      employmentTypes: ['full_time'],
      locations: [{ city: 'Austin', country: 'US' }],
      minSalary: { amount: 150000, currency: 'USD', period: 'year' },
      sponsorsOnly: true,
    });
    show(api);
    await openProfileSections();
    await waitFor(() =>
      expect(facts('Level and how you work')).toEqual([
        'Levels: Senior',
        'Where: Remote, Hybrid',
        'Job type: Full-time',
      ]),
    );
    // #549's group, first in the section (its editor's tests are in ProfilePage.test.tsx).
    expect(facts('Search status')).toEqual(['How actively you’re looking: Open to offers']);
    expect(facts('Places and pay')).toEqual([
      'Places: Austin, United States',
      'Lowest pay: 150,000 USD a year',
    ]);
    expect(facts('More filters')).toEqual([
      'Leave out companies: Off',
      'Leave out jobs that mention: Off',
      'Posted: Off',
      'Stated pay: Off',
    ]);

    fireEvent.click(screen.getByRole('button', { name: 'Edit Places and pay' }));
    fireEvent.change(screen.getByLabelText('Lowest pay (USD a year)'), {
      target: { value: '160,000' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(facts('Places and pay')).toContain('Lowest pay: 160,000 USD a year'),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Edit More filters' }));
    fireEvent.change(screen.getByLabelText('Leave out jobs that mention'), {
      target: { value: 'crypto\n\n  gambling ' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(facts('More filters')).toContain('Leave out jobs that mention: crypto, gambling'),
    );
    expect(await api.request('GET', '/me/preferences/search')).toMatchObject({
      version: 3,
      minSalary: { amount: 160000, currency: 'USD', period: 'year' },
      excludeKeywords: ['crypto', 'gambling'],
      seniority: ['senior'],
      locations: [{ city: 'Austin', country: 'US' }],
      sponsorsOnly: true,
    });
  });
});

describe('the leave-out settings (#1036)', () => {
  const settings = {
    excludeCompanies: ['Example Corp'],
    postedWithin: 'week',
    payStatedOnly: true,
  };

  it.each(['Level and how you work', 'Places and pay', 'Visa sponsorship'])(
    'a save of %s, which doesn’t show them, keeps them',
    async (group) => {
      const api = createFakeApi({ delay: 0 });
      await withProfile(api);
      await api.request('PUT', '/me/preferences/search', {
        version: 0,
        seniority: ['senior'],
        ...settings,
      });
      show(api);
      await openProfileSections();
      fireEvent.click(await screen.findByRole('button', { name: `Edit ${group}` }));
      if (group === 'Visa sponsorship') {
        fireEvent.change(screen.getByLabelText('Only employers known to sponsor'), {
          target: { value: 'yes' },
        });
      } else if (group === 'Places and pay') {
        fireEvent.change(screen.getByLabelText('Lowest pay (USD a year)'), {
          target: { value: '100000' },
        });
      } else fireEvent.click(screen.getByLabelText('Remote'));
      fireEvent.click(screen.getByRole('button', { name: 'Save' }));
      await waitFor(async () =>
        expect(await api.request('GET', '/me/preferences/search')).toMatchObject({
          version: 2,
          seniority: ['senior'],
          ...settings,
        }),
      );
    },
  );

  it('More filters shows the ones that are on, and Off for the rest', async () => {
    const api = createFakeApi({ delay: 0 });
    await withProfile(api);
    await api.request('PUT', '/me/preferences/search', {
      version: 0,
      ...settings,
      excludeCompanies: ['Contoso', 'Litware'],
      payStatedOnly: false,
    });
    show(api);
    await openProfileSections();
    await waitFor(() =>
      expect(facts('More filters')).toEqual([
        'Leave out companies: Contoso, Litware',
        'Leave out jobs that mention: Off',
        'Posted: In the last week',
        'Stated pay: Off',
      ]),
    );
  });

  it('Find jobs uses them, names them, and counts what each left out', async () => {
    const api = createFakeApi({ delay: 0 });
    const search = () => api.request<OpenJobs>('GET', '/me/open-jobs?query=engineer');
    const before = await search();
    await api.request('PUT', '/me/preferences/search', {
      version: 0,
      excludeCompanies: ['litware'],
      postedWithin: 'three_days',
    });
    const after = await search();
    expect(after.savedFilters).toMatchObject({
      excludeCompanies: ['litware'],
      postedWithin: 'three_days',
    });
    expect(after.total).toBeLessThan(before.total);
    expect(after.leftOut?.postedWithin).toBeGreaterThan(0);
    expect(after.jobs.some((job) => job.companyName === 'Litware')).toBe(false);
  });
});

describe('what an assistant saved (#674)', () => {
  const entry = (name: string, at: string, platform?: string): AuditEntry => ({
    auditId: at,
    name,
    entity: { type: 'x', id: 'X' },
    actor: 'user',
    summary: name,
    ...(platform ? { detail: { client: 'mcp', platform } } : {}),
    at,
  });

  it('marks a thing by whoever saved it last, newest first', () => {
    const marks = assistantSaves(
      [
        entry('skill_answers.saved', '2026-12-20T15:00:00Z', 'claude'),
        entry('search.saved', '2026-12-20T14:00:00Z'),
        entry('search.saved', '2026-12-19T14:00:00Z', 'claude'),
        entry('questions.added', '2026-12-18T14:00:00Z', 'generic'),
      ],
      'an assistant',
    );
    expect(marks).toEqual({
      skillAnswers: { name: 'Claude', at: '2026-12-20T15:00:00Z' },
      // The shared client's apps aren't known by name.
      questions: { name: 'an assistant', at: '2026-12-18T14:00:00Z' },
    });
  });

  it('says on the page what Claude saved, and when', async () => {
    const api = createFakeApi({ delay: 0 });
    await withProfile(api);
    await api.request('PUT', '/me/skill-answers', {
      version: 0,
      entries: [{ skill: 'Kubernetes', answer: 'learning', jobIds: [] }],
    });
    const request = api.request.bind(api);
    vi.spyOn(api, 'request').mockImplementation(async (method, path, body) =>
      path.startsWith('/me/audit')
        ? ({
            entries: [
              entry('skill_answers.saved', '2026-12-20T15:00:00Z', 'claude'),
              entry('search.saved', '2026-12-20T15:00:00Z', 'claude'),
            ],
          } as never)
        : request(method, path, body),
    );
    show(api);
    await openProfileSections();
    const learning = (await screen.findByRole('list', { name: 'Skills you’ll learn' }))
      .parentElement as HTMLElement;
    expect(await within(learning).findByText('Saved by Claude on Dec 20')).toBeTruthy();
    expect(
      within(groupOf('Level and how you work')).getByText('Saved by Claude on Dec 20'),
    ).toBeTruthy();
    expect(within(groupOf('Search status')).queryByText(/Saved by/)).toBeNull();
  });

  it('shows no marks when the history can’t be read', async () => {
    const api = createFakeApi({ delay: 0 });
    await withProfile(api);
    const request = api.request.bind(api);
    vi.spyOn(api, 'request').mockImplementation(async (method, path, body) => {
      if (path.startsWith('/me/audit')) throw new ApiError('server', { status: 500 });
      return request(method, path, body);
    });
    show(api);
    await openProfileSections();
    await screen.findByRole('heading', { level: 3, name: 'Level and how you work' });
    await waitFor(() => expect(facts('Level and how you work')).toHaveLength(3));
    expect(screen.queryByText(/Saved by/)).toBeNull();
  });
});

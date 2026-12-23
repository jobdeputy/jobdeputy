import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../src/lib/api/client.ts';
import type { StartedUpload } from '../src/lib/api/documents.ts';
import { createFakeApi } from '../src/lib/api/fake.ts';
import { createFakeAuth } from '../src/lib/auth/fake.ts';
import { SET_UP_ANSWERS_KEY } from '../src/lib/set-up-answers.ts';
import { renderApp, TODAY_TITLE } from './render-app.tsx';
import {
  ASK,
  FIRST,
  giveResume,
  passResumeScreen,
  READ,
  readingSays,
  resumePdf,
  setUpScreen,
  uploadFile,
} from './set-up-steps.ts';

/** #852: the set-up in two screens: the résumé with the terms, then what was read, then Today with its jobs. */

type FakeApi = ReturnType<typeof createFakeApi>;
const ME = 'new@example.com';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  // The set-up keeps its answers in sessionStorage: each test starts without them.
  sessionStorage.clear();
});

const fakeApi = () => createFakeApi({ delay: 0, checkMs: 0 });
const open = (api: FakeApi = fakeApi()) =>
  renderApp(createFakeAuth({ delay: 0, signedInAs: ME }), {}, api);

/** To the second screen, the résumé read. */
async function toRead(api: FakeApi = fakeApi()) {
  await open(api);
  await passResumeScreen();
  await screen.findByRole('combobox', { name: 'Add a job title' });
}

/** To the second screen, with nothing read in the résumé. */
async function toAsk(api: FakeApi) {
  readingSays(api, () => ({ status: 'none' }));
  await open(api);
  await passResumeScreen(ASK);
  await screen.findByRole('combobox', { name: 'Job title' });
}

/** "Everything else I read", as the person reads it: each label with what is beside it. */
const rest = () => {
  const summary = screen.queryByText('Everything else I read');
  const box = summary?.closest('details');
  if (!box) return null;
  return Object.fromEntries(
    [...box.querySelectorAll('dt')].map((label) => [
      label.textContent,
      label.nextElementSibling?.textContent,
    ]),
  );
};

const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const pick = (name: string) => fireEvent.click(screen.getByRole('radio', { name }));
const picked = (group: string) =>
  within(screen.getByRole('group', { name: group }))
    .getAllByRole<HTMLInputElement>('radio')
    .find((radio) => radio.checked)?.value;
const titleBox = (title: string) =>
  screen.getByRole('checkbox', { name: title }) as HTMLInputElement;
const chosenTitles = () =>
  screen
    .getAllByRole<HTMLInputElement>('checkbox')
    .filter((box) => box.name === 'role' && box.checked)
    .map((box) => box.value);

function nameThem(first: string, last: string) {
  fireEvent.change(screen.getByLabelText('First name'), { target: { value: first } });
  fireEvent.change(screen.getByLabelText('Last name'), { target: { value: last } });
}

async function showJobs() {
  // Found, not got: after a failed save the button says Saving… for its least time first.
  fireEvent.click(await screen.findByRole('button', { name: 'Show me jobs' }));
  await screen.findByRole('heading', { level: 1, name: TODAY_TITLE }, { timeout: 5_000 });
}

const titlesOf = async (api: FakeApi) =>
  (await api.request<{ roles: { title: string }[] }>('GET', '/me/roles')).roles.map(
    (role) => role.title,
  );

/** An upload from an earlier visit, ready. */
async function uploaded(api: FakeApi) {
  const started = await api.request<StartedUpload>('POST', '/me/documents', {
    fileName: 'Alex_Morgan_Resume.pdf',
    contentType: 'application/pdf',
  });
  await api.upload(started.upload, resumePdf());
}

const keep = (answers: Record<string, unknown>, account = ME) =>
  sessionStorage.setItem(
    SET_UP_ANSWERS_KEY,
    JSON.stringify({ account, answers: { levels: [], setups: [], types: [], ...answers } }),
  );
const AGREED = { agreedAt: '2026-12-22T10:00:00.000Z' };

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

describe('the set-up: from the résumé to the jobs in two screens (#852)', () => {
  it('follows day and night, with the toggle, and the app after it stays day (#910)', async () => {
    localStorage.setItem('jd-landing-mode', 'night');
    try {
      const api = fakeApi();
      await open(api);
      await setUpScreen(FIRST);
      const frame = () => document.querySelector('[data-mode]');
      expect(frame()?.getAttribute('data-mode')).toBe('night');
      // The cream mark on the dark header.
      expect(document.querySelector('header img')?.getAttribute('src')).toBe(
        '/jobdeputy-mark-light.svg',
      );
      fireEvent.click(screen.getByRole('button', { name: 'Switch to day mode' }));
      expect(frame()?.getAttribute('data-mode')).toBe('day');
      expect(localStorage.getItem('jd-landing-mode')).toBe('day');
      fireEvent.click(screen.getByRole('button', { name: 'Switch to night mode' }));
      // Past the set-up, the app's pages have no night look yet: no mode, no toggle.
      await passResumeScreen();
      await setUpScreen(READ);
      await showJobs();
      await screen.findByRole('heading', { level: 1, name: TODAY_TITLE });
      expect(frame()).toBeNull();
      expect(screen.queryByRole('button', { name: /Switch to (day|night) mode/ })).toBeNull();
    } finally {
      localStorage.removeItem('jd-landing-mode');
    }
  });

  it('confirms what it read, saves it all, and opens on Today, with jobs that fit', async () => {
    const api = fakeApi();
    await open(api);
    const first = await setUpScreen(FIRST);
    await waitFor(() => expect(document.activeElement).toBe(first));
    const step = screen.getByText('Step 1 of 2');
    await passResumeScreen();
    const second = await setUpScreen(READ);
    await waitFor(() => expect(document.activeElement).toBe(second));
    // Said as it changes: the same line, in a status region.
    expect(step.textContent).toBe('Step 2 of 2');
    expect(step.getAttribute('role')).toBe('status');
    await screen.findByRole('combobox', { name: 'Add a job title' });
    expect(chosenTitles()).toEqual([
      'Staff software engineer',
      'Senior software engineer',
      'Software engineer',
    ]);
    expect(screen.getByRole('button', { name: 'Lead. Change level' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'United States. Change country' })).toBeTruthy();
    expect(screen.getByText('You can check everything your deputy read under You.')).toBeTruthy();
    // The résumé gave the name: not asked.
    expect(screen.queryByLabelText('First name')).toBeNull();
    // One main button: nothing to skip, no page to review.
    expect(screen.queryByRole('button', { name: /Skip|Continue|Confirm/ })).toBeNull();
    press('Green card holder');
    fireEvent.click(screen.getByRole('checkbox', { name: /job-search tips/ }));
    await showJobs();
    expect(await screen.findByRole('region', { name: 'New jobs that fit' })).toBeTruthy();
    // Nothing of theirs waits yet, once Today has read everything (#855, #889).
    await waitFor(() => expect(screen.queryByText('Checking what needs you…')).toBeNull());
    expect(screen.queryByRole('region', { name: 'For you to review' })).toBeNull();
    expect(await titlesOf(api)).toEqual([
      'Staff software engineer',
      'Senior software engineer',
      'Software engineer',
    ]);
    expect(await api.request('GET', '/me/preferences/search')).toMatchObject({
      // The titles' own levels too, or their jobs would be left out (#547).
      seniority: ['lead', 'senior'],
    });
    expect(await api.request('GET', '/me/applicant')).toMatchObject({
      workAuthorization: [{ country: 'US', authorized: true, needsSponsorship: false }],
    });
    // What the review showed, as it was saved: everything the résumé gave.
    expect(await api.request('GET', '/me/profile')).toMatchObject({
      firstName: 'Alex',
      lastName: 'Morgan',
      headline: 'Staff software engineer',
      yearsExperience: 9,
      skills: ['TypeScript', 'React', 'Node.js', 'AWS', 'PostgreSQL', 'System design'],
      phone: { countryCode: '+1', number: '206 555 0100' },
      location: { country: 'US', city: 'Seattle' },
      links: {
        linkedin: 'https://linkedin.com/in/alexmorgan',
        github: 'https://github.com/alexmorgan',
      },
      termsVersion: '2026-12-07',
      termsAcceptedAt: expect.any(String),
      marketingEmails: true,
    });
    expect(sessionStorage.getItem(SET_UP_ANSWERS_KEY)).toBeNull();
  });

  it('changes the titles, the level and the country in place, and saves them', async () => {
    const api = fakeApi();
    await toRead(api);
    fireEvent.click(titleBox('Software engineer'));
    fireEvent.change(screen.getByRole('combobox', { name: 'Add a job title' }), {
      target: { value: 'Platform lead' },
    });
    press('Add');
    press('Lead. Change level');
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole('radio', { name: 'Lead' })),
    );
    pick('Principal');
    expect(picked('Level')).toBe('principal');
    // Answered for the US, then another country: that answer goes, and the question is its own.
    press('US citizen');
    press('United States. Change country');
    pick('United Kingdom');
    expect(screen.queryByRole('button', { name: 'US citizen' })).toBeNull();
    const settled = screen.getByRole('button', { name: 'Settled status or ILR' });
    expect(settled.getAttribute('aria-pressed')).toBe('false');
    press('On a work visa (Skilled Worker…)');
    await showJobs();
    expect((await titlesOf(api)).sort()).toEqual([
      'Platform lead',
      'Senior software engineer',
      'Staff software engineer',
    ]);
    expect(await api.request('GET', '/me/preferences/search')).toMatchObject({
      seniority: ['principal'],
    });
    expect(await api.request('GET', '/me/applicant')).toMatchObject({
      workAuthorization: [{ country: 'GB', authorized: true, needsSponsorship: true }],
    });
    const { location } = await api.request<{ location: unknown }>('GET', '/me/profile');
    // Never the résumé's Seattle in the United Kingdom.
    expect(location).toEqual({ country: 'GB' });
  });

  it('keeps “Any level” when the person picks it over the résumé’s (#547)', async () => {
    const api = fakeApi();
    await toRead(api);
    press('Lead. Change level');
    pick('Any level');
    await showJobs();
    expect(await api.request('GET', '/me/preferences/search')).toMatchObject({
      version: 1,
      seniority: [],
    });
  });

  it('leaves the right to work unanswered, never assumed, when it is not answered', async () => {
    const api = fakeApi();
    await toRead(api);
    press('US citizen');
    press('US citizen');
    await showJobs();
    const applicant = await api.request<{ workAuthorization?: unknown[] }>('GET', '/me/applicant');
    expect(applicant.workAuthorization ?? []).toEqual([]);
  });

  it('needs the terms and a résumé to go on, with no way to skip it (#473)', async () => {
    await open();
    await setUpScreen(FIRST);
    await screen.findByRole('button', { name: 'Choose a file' });
    press('Continue');
    expect(await screen.findByText('Add your résumé to continue.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /later|skip/i })).toBeNull();
    // With the résumé in, the terms are still to agree.
    await uploadFile();
    press('Continue');
    expect(
      await screen.findByText('Tick the box to agree to the terms before you continue.'),
    ).toBeTruthy();
    expect(screen.getByRole('heading', { level: 1, name: FIRST })).toBeTruthy();
  });
});

describe('the second screen with nothing read (#852)', () => {
  it('asks plainly, needs a title and a name, then shows jobs', async () => {
    const api = fakeApi();
    await toAsk(api);
    expect(rest()).toBeNull();
    // Only what the You page really changes: the country is locked there.
    expect(
      screen.getByText('You can change your job titles and level later under You.'),
    ).toBeTruthy();
    // Nothing chosen for them, and the choices are out.
    expect(chosenTitles()).toEqual([]);
    expect(picked('Level')).toBe('');
    expect(picked('Country')).toBe('US');
    press('Show me jobs');
    expect(await screen.findByText('Add at least one role, or pick a suggestion.')).toBeTruthy();
    fireEvent.click(titleBox('Engineering manager'));
    pick('Manager');
    const save = vi.spyOn(api, 'request');
    save.mockClear();
    nameThem('', 'x'.repeat(101));
    press('Show me jobs');
    expect(await screen.findByText('Enter your first name.')).toBeTruthy();
    expect(screen.getByLabelText('Last name').getAttribute('aria-invalid')).toBe('true');
    expect(document.activeElement).toBe(screen.getByLabelText('First name'));
    expect(save.mock.calls.filter(([method]) => method !== 'GET')).toEqual([]);
    nameThem(' Alex ', 'Morgan');
    await showJobs();
    expect(await api.request('GET', '/me/profile')).toMatchObject({
      firstName: 'Alex',
      lastName: 'Morgan',
      location: { country: 'US' },
    });
    expect(await titlesOf(api)).toEqual(['Engineering manager']);
    expect(await api.request('GET', '/me/preferences/search')).toMatchObject({
      seniority: ['manager'],
    });
  });

  it.each([
    ['there was nothing to read in it', () => ({ status: 'none' })],
    ['asking failed', () => Promise.reject(new ApiError('server', { status: 500 }))],
  ])('asks when the résumé couldn’t be read: %s', async (_what, answer) => {
    const api = fakeApi();
    readingSays(api, answer);
    await open(api);
    await passResumeScreen(ASK);
    expect(screen.getByText(/I couldn’t read your résumé/)).toBeTruthy();
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Software engineer' }));
    nameThem('Alex', 'Morgan');
    await showJobs();
  });

  it('waits while the résumé is read, then confirms it', async () => {
    const api = fakeApi();
    let done = false;
    const real = api.request.bind(api);
    vi.spyOn(api, 'request').mockImplementation(async (method, path, body) =>
      path === '/me/profile/suggestions' && !done
        ? ({ status: 'reading' } as never)
        : real(method, path, body),
    );
    await open(api);
    await passResumeScreen('Reading your résumé…');
    done = true;
    const title = await setUpScreen(READ);
    await waitFor(() => expect(document.activeElement).toBe(title));
  }, 10_000);

  it('lets nobody wait: typed instead, it never changes under them, and what is read by then is saved', async () => {
    const api = fakeApi();
    let done = false;
    const real = api.request.bind(api);
    vi.spyOn(api, 'request').mockImplementation(async (method, path, body) =>
      path === '/me/profile/suggestions' && !done
        ? ({ status: 'reading' } as never)
        : real(method, path, body),
    );
    const { queries } = await open(api);
    await passResumeScreen('Reading your résumé…');
    press(/Don’t wait/);
    await setUpScreen(ASK);
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Product engineer' }));
    nameThem('Sam', 'Rivers');
    done = true;
    await act(() => queries.refetchQueries({ queryKey: ['resume-suggestions'] }));
    expect(screen.getByRole('heading', { level: 1, name: ASK })).toBeTruthy();
    expect(chosenTitles()).toEqual(['Product engineer']);
    // It came in meanwhile: listed before it is saved.
    await waitFor(() => expect(rest()).toMatchObject({ Headline: 'Staff software engineer' }));
    expect(rest()).not.toHaveProperty('Name');
    await showJobs();
    expect(await api.request('GET', '/me/profile')).toMatchObject({
      firstName: 'Sam',
      headline: 'Staff software engineer',
    });
  }, 10_000);

  it('offers titles for a short form, and Enter adds the first; a full title is added as typed (#436)', async () => {
    const api = createFakeApi({ delay: 0, checkMs: 0 });
    await toAsk(api);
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
    // So does Show me jobs, for a title chosen already too: it goes on, with no role "SWE".
    type('SWE');
    nameThem('Alex', 'Morgan');
    await showJobs();
    expect(await titlesOf(api)).toEqual(expect.arrayContaining(['EM', 'Software engineer']));
    expect(await titlesOf(api)).not.toContain('SWE');
  });
});

describe('going Back in the set-up', () => {
  const back = async () => {
    press('Back');
    await setUpScreen(FIRST);
  };

  it('keeps the résumé and every change, and forgets a résumé removed there (#682)', async () => {
    const api = fakeApi();
    await toRead(api);
    fireEvent.click(titleBox('Software engineer'));
    press('Lead. Change level');
    pick('Any level');
    await back();
    const list = await screen.findByRole('list', { name: 'Your résumé' });
    expect(within(list).getByText('Ready')).toBeTruthy();
    press('Continue');
    await setUpScreen(READ);
    await screen.findByRole('combobox', { name: 'Add a job title' });
    expect(chosenTitles()).toEqual(['Staff software engineer', 'Senior software engineer']);
    expect(screen.getByRole('button', { name: 'Any level. Change level' })).toBeTruthy();
    await back();
    fireEvent.click(await screen.findByRole('button', { name: /^Remove/ }));
    await giveResume();
    expect(
      (await api.request<{ documents: unknown[] }>('GET', '/me/documents')).documents,
    ).toHaveLength(1);
  });

  it('forgets what the last résumé said when another is given (#547)', async () => {
    const api = fakeApi();
    let another = false;
    const real = api.request.bind(api);
    vi.spyOn(api, 'request').mockImplementation(async (method, path, body) =>
      path === '/me/profile/suggestions' && another
        ? ({ status: 'none' } as never)
        : real(method, path, body),
    );
    await toRead(api);
    await back();
    fireEvent.click(await screen.findByRole('button', { name: /^Remove/ }));
    another = true;
    await giveResume(ASK);
    expect(await screen.findByRole('checkbox', { name: 'Product engineer' })).toBeTruthy();
    expect(screen.queryByRole('checkbox', { name: 'Staff software engineer' })).toBeNull();
    expect(picked('Level')).toBe('');
  });
});

describe('Everything else I read (#473, #852)', () => {
  it('lists, closed, exactly what Show me jobs then saves', async () => {
    const api = fakeApi();
    await toRead(api);
    const box = screen.getByText('Everything else I read').closest('details');
    expect(box?.open).toBe(false);
    // Only to be read.
    expect(box?.querySelector('input, button, a, select, textarea')).toBeNull();
    const shown = rest();
    const sent = vi.spyOn(api, 'request');
    await showJobs();
    const body = sent.mock.calls.find(
      ([method, path]) => method === 'PUT' && path === '/me/profile',
    )?.[2] as Record<string, never>;
    // Every field of the save, but what the chips, the tick and the terms say: listed, or here.
    const {
      firstName,
      lastName,
      headline,
      yearsExperience,
      phone,
      location,
      links,
      skills,
      marketingEmails,
      termsVersion,
      version,
      ...others
    } = body as Record<string, any>;
    expect(others).toEqual({ languages: [] });
    const { city, country, ...elsewhere } = location;
    expect([country, elsewhere, marketingEmails]).toEqual(['US', {}, false]);
    expect([termsVersion, version]).toEqual(['2026-12-07', 0]);
    expect(shown).toEqual({
      Name: `${firstName} ${lastName}`,
      Headline: headline,
      'Years of experience': String(yearsExperience),
      Phone: `${phone.countryCode} ${phone.number}`,
      City: city,
      Links: [links.linkedin, links.github, links.portfolio, ...links.other].join(''),
      [`Skills (${skills.length})`]: skills.join(', '),
      'Work and education': expect.stringMatching(/^\d+ jobs?, \d+ schools?$/),
    });
  });

  it('follows the country: a city the save leaves out is not listed', async () => {
    await toRead();
    expect(rest()).toHaveProperty('City', 'Seattle');
    press('United States. Change country');
    pick('United Kingdom');
    expect(rest()).not.toHaveProperty('City');
  });
});

describe('a save that fails', () => {
  it('stays, says so, has not ended the set-up, and saves it all on the next press', async () => {
    const api = fakeApi();
    await toRead(api);
    const real = api.request.bind(api);
    let failing = true;
    const calls = vi
      .spyOn(api, 'request')
      .mockImplementation((method, path, body) =>
        failing && path === '/me/preferences/search' && method === 'PUT'
          ? Promise.reject(new ApiError('offline'))
          : real(method, path, body),
      );
    press('Show me jobs');
    expect(await screen.findByText(/Your answers didn’t save/)).toBeTruthy();
    // A profile is what ends the set-up: never saved before the rest is in.
    expect(
      calls.mock.calls.filter(([method, path]) => method === 'PUT' && path === '/me/profile'),
    ).toEqual([]);
    failing = false;
    await showJobs();
    expect(await titlesOf(api)).toHaveLength(3);
    expect(await api.request('GET', '/me/preferences/search')).toMatchObject({
      seniority: ['lead', 'senior'],
    });
  });

  it('leaves out what the API would refuse in the résumé’s own details', async () => {
    const api = fakeApi();
    readingSays(api, () => ({
      status: 'ready',
      profile: {
        firstName: 'Alex',
        lastName: 'Morgan',
        headline: 'x'.repeat(201),
        yearsExperience: 99,
        skills: ['Go', 'y'.repeat(61), 'Go'],
        city: 'z'.repeat(101),
        phone: 'call me',
      },
      experience: [{ company: 'Acme', title: 'Staff software engineer' }],
    }));
    await toRead(api);
    await showJobs();
    const profile = await api.request<Record<string, unknown>>('GET', '/me/profile');
    expect(profile.skills).toEqual(['Go']);
    for (const key of ['headline', 'yearsExperience', 'phone']) {
      expect(profile[key]).toBeUndefined();
    }
  });
});

describe('someone partway through the old, six-screen set-up (#852)', () => {
  // What each of its screens had left in the tab, and saved, by the time it was open.
  const LEVEL = { levels: ['senior'], levelPicked: true };
  const before: [string, Record<string, unknown>, string[]][] = [
    ['how actively they look', { ...AGREED }, []],
    ['the job titles', { ...AGREED, status: 'open', marketing: true }, []],
    ['the right to work', { ...AGREED, status: 'open', roles: ['Nurse'], ...LEVEL }, ['Nurse']],
    [
      'when they can start',
      { ...AGREED, status: 'open', roles: ['Nurse'], ...LEVEL, right: 'visa' },
      ['Nurse'],
    ],
    [
      'the review',
      { ...AGREED, status: 'open', roles: ['Nurse'], ...LEVEL, right: 'visa', start: '30' },
      ['Nurse'],
    ],
  ];

  it.each(before)(
    'on %s, the résumé read: the second screen, nothing lost',
    async (_at, answers, saved) => {
      const api = fakeApi();
      await uploaded(api);
      for (const title of saved) await api.request('POST', '/me/roles', { title });
      keep(answers);
      await open(api);
      await setUpScreen(READ);
      await screen.findByRole('combobox', { name: 'Add a job title' });
      if (saved.length > 0) {
        expect(chosenTitles()).toEqual(saved);
        expect(screen.getByRole('button', { name: 'Senior. Change level' })).toBeTruthy();
      }
      await showJobs();
      const profile = await api.request<Record<string, unknown>>('GET', '/me/profile');
      expect(profile).toMatchObject({ firstName: 'Alex', termsVersion: '2026-12-07' });
      expect(profile.searchStatus).toBe(answers.status);
      expect(profile.marketingEmails).toBe(answers.marketing === true);
      const applicant = await api.request<Record<string, unknown>>('GET', '/me/applicant');
      if (answers.right) {
        expect(applicant.workAuthorization).toEqual([
          { country: 'US', authorized: true, needsSponsorship: true },
        ]);
      }
      if (answers.start) expect(applicant.noticePeriodDays).toBe(30);
    },
  );

  it.each([
    ['the terms agreed, no résumé', { ...AGREED, status: 'open' }, false, true],
    ['a résumé, the terms not agreed', { status: 'open' }, true, false],
  ])('on the first screen with %s', async (_what, answers, resume, ticked) => {
    const api = fakeApi();
    if (resume) await uploaded(api);
    keep(answers);
    await open(api);
    await setUpScreen(FIRST);
    const terms = screen.getByRole('checkbox', { name: /I agree to the/ }) as HTMLInputElement;
    expect(terms.checked).toBe(ticked);
    if (!ticked) fireEvent.click(terms);
    if (resume) {
      await screen.findByRole('list', { name: 'Your résumé' });
      press('Continue');
      await setUpScreen(READ);
    } else await giveResume();
    await screen.findByRole('combobox', { name: 'Add a job title' });
    await showJobs();
    expect(await api.request('GET', '/me/profile')).toMatchObject({ searchStatus: 'open' });
  });

  it('on the first screen when their résumés can’t be read', async () => {
    const api = fakeApi();
    const real = api.request.bind(api);
    vi.spyOn(api, 'request').mockImplementation((method, path, body) =>
      path === '/me/documents'
        ? Promise.reject(new ApiError('server', { status: 500 }))
        : real(method, path, body),
    );
    keep(AGREED);
    await open(api);
    await setUpScreen(FIRST);
  });

  it('shows job titles that never saved, unless some are saved, which can be newer (#694)', async () => {
    for (const saved of [[], ['Nurse', 'Welder']]) {
      const api = fakeApi();
      await uploaded(api);
      for (const title of saved) await api.request('POST', '/me/roles', { title });
      keep({ ...AGREED, roles: ['Teacher'] });
      await open(api);
      await setUpScreen(READ);
      await screen.findByRole('combobox', { name: 'Add a job title' });
      expect(chosenTitles().sort()).toEqual(saved.length > 0 ? saved : ['Teacher']);
      cleanup();
      sessionStorage.clear();
    }
  });

  it('saves what they changed on its review, their own ahead of the résumé’s (#479)', async () => {
    const api = fakeApi();
    await uploaded(api);
    const { calls } = withReadResume(api);
    keep({
      ...AGREED,
      firstName: 'Alexandra',
      lastName: 'Morgan',
      headline: 'Principal engineer',
      historyOf: '01RESUME',
      experience: [
        {
          company: 'Acme Cloud',
          title: 'Principal engineer',
          start: '2021-03',
          description: 'Led the platform team.',
        },
      ],
      education: [],
    });
    await open(api);
    await setUpScreen(READ);
    await screen.findByRole('combobox', { name: 'Add a job title' });
    await showJobs();
    expect(await api.request('GET', '/me/profile')).toMatchObject({
      firstName: 'Alexandra',
      headline: 'Principal engineer',
    });
    const puts = calls.filter(([method]) => method === 'PUT');
    expect(puts).toHaveLength(1);
    expect(puts[0]?.[2]).toMatchObject({
      savedAt: 'saved-1',
      resume: { experience: [{ id: 'e1', title: 'Principal engineer', start: 'Mar 2021' }] },
    });
  });

  it('never shows another account’s answers, and forgets them at sign-out', async () => {
    const api = fakeApi();
    await uploaded(api);
    keep({ ...AGREED, roles: ['Nurse'] }, 'someone-else@example.com');
    await open(api);
    await setUpScreen(FIRST);
    cleanup();
    keep(AGREED);
    await open(api);
    await setUpScreen(READ);
    press('Sign out');
    await waitFor(() => expect(sessionStorage.getItem(SET_UP_ANSWERS_KEY)).toBeNull());
  });

  it('leaves someone who finished it alone: their app opens', async () => {
    const api = fakeApi();
    await api.request('PUT', '/me/profile', { version: 0, firstName: 'Alex', lastName: 'Morgan' });
    keep(AGREED);
    await open(api);
    await screen.findByRole('heading', { level: 1, name: TODAY_TITLE });
  });
});

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApplicationsPage, newestOwn } from '../src/components/jobs/applications-page.tsx';
import { webAddress } from '../src/components/jobs/follow-up-section.tsx';
import { ApiError } from '../src/lib/api/client.ts';
import { createFakeApi } from '../src/lib/api/fake.ts';
import { ApiContext } from '../src/lib/api/index.ts';
import type { JobSummary, Matches } from '../src/lib/api/jobs.ts';
import { ApplicationNotesContext } from '../src/lib/application-notes.ts';
import { ChatContext } from '../src/lib/chat/service.ts';

/** #1213: the site has no chat, so no interview practice, as in prod. */
const noChat = async () => null;

const TITLE = 'Senior Backend Engineer';
const DAY = 86_400_000;

beforeEach(() => window.history.replaceState(null, '', '/applications'));
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

/** A job applied to `days` ago, Applications shown, and the job opened. */
async function open(days: number, stage?: string) {
  const at = Date.now() - days * DAY;
  const api = createFakeApi({ delay: 0, crawlMs: 0, now: () => at });
  await api.request('POST', '/me/crawls', { url: 'https://boards.greenhouse.io/acme' });
  const { jobs } = await api.request<Matches>('GET', '/me/matches');
  const jobId = jobs.find((job) => job.title === TITLE)?.jobId as string;
  await api.request('PUT', `/me/jobs/${jobId}/stage`, { stage: 'applied', from: 'new' });
  if (stage) await api.request('PUT', `/me/jobs/${jobId}/stage`, { stage, from: 'applied' });
  const original = api.request.bind(api);
  const request = vi.spyOn(api, 'request');
  const queries = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={queries}>
      <ApiContext.Provider value={api}>
        <ChatContext.Provider value={noChat}>
          <ApplicationNotesContext.Provider value={false}>
            <ApplicationsPage />
          </ApplicationNotesContext.Provider>
        </ChatContext.Provider>
      </ApiContext.Provider>
    </QueryClientProvider>,
  );
  const row = await screen.findByRole('article', { name: TITLE });
  const marked = within(row).queryByText('Follow up today') !== null;
  fireEvent.click(within(row).getByRole('button', { name: TITLE }));
  const section = within(await screen.findByRole('region', { name: 'Follow-up and contact' }));
  const saves = () =>
    request.mock.calls.filter(([, path]) => path.endsWith('/follow-up')).map(([, , body]) => body);
  const kept = async () => (await api.request<JobSummary>('GET', `/me/jobs/${jobId}`)).followUp;
  /** The next save waits, then answers as told. */
  const hold = () => {
    let answer: (error?: Error) => void = () => {};
    const wait = new Promise<Error | undefined>((resolve) => {
      answer = resolve;
    });
    request.mockImplementation((async (...args: Parameters<typeof api.request>) => {
      if (args[1].endsWith('/follow-up')) {
        const error = await wait;
        if (error) throw error;
      }
      return original(...args);
    }) as typeof api.request);
    return (error?: Error) => answer(error);
  };
  return { api, jobId, marked, section, saves, kept, hold, queries };
}
type Section = Awaited<ReturnType<typeof open>>['section'];
const edit = (section: Section) => section.getByRole('button', { name: /^Edit the follow-up/ });
const type = (section: Section, label: string, value: string) =>
  fireEvent.change(section.getByLabelText(label), { target: { value } });
const press = (section: Section, name: string) =>
  fireEvent.click(section.getByRole('button', { name }));

describe('Follow-up and contact (#555)', () => {
  it('7 days after applying: marked on its card, and I followed up sets the next reminder', async () => {
    const { marked, section, saves } = await open(8);
    expect(marked).toBe(true);
    expect(section.getByText(/time to follow up/)).toBeTruthy();
    press(section, 'I followed up');
    expect(await section.findByText(/^Reminder on /)).toBeTruthy();
    expect(saves()).toEqual([
      { on: expect.stringMatching(/^\d{4}-\d\d-\d\d$/), contact: null, savedAt: null },
    ]);
    expect(section.queryByRole('button', { name: 'I followed up' })).toBeNull();
    expect(section.getByRole('status').textContent).toMatch(/^Next reminder on /);
    // The button pressed is gone: its neighbour has the focus.
    expect(document.activeElement).toBe(edit(section));
    // And the card behind the pane is no longer marked.
    await waitFor(() => expect(screen.queryByText('Follow up today')).toBeNull());
  });

  it('before then: not marked, and the day it will be', async () => {
    const { marked, section } = await open(2);
    expect(marked).toBe(false);
    expect(section.getByText(/^Reminder on .*, if there’s no reply\.$/)).toBeTruthy();
    expect(section.queryByRole('button', { name: 'I followed up' })).toBeNull();
  });

  it('keeps a contact, its page typed without https, and leaves the default day alone', async () => {
    const { section, saves, kept } = await open(2);
    fireEvent.click(edit(section));
    type(section, 'Contact’s name', ' Robin Recruiter ');
    type(section, 'Contact’s email', 'robin@example.com');
    type(section, 'Contact’s page', 'linkedin.com/in/robin');
    press(section, 'Save');
    const page = await section.findByRole('link', { name: /Their page/ });
    expect(page.getAttribute('href')).toBe('https://linkedin.com/in/robin');
    expect(section.getByText('Robin Recruiter')).toBeTruthy();
    expect(section.getByRole('link', { name: 'robin@example.com' }).getAttribute('href')).toBe(
      'mailto:robin@example.com',
    );
    const contact = {
      name: 'Robin Recruiter',
      email: 'robin@example.com',
      link: 'https://linkedin.com/in/robin',
    };
    expect(saves()).toEqual([{ on: null, contact, savedAt: null }]);
    expect(await kept()).toMatchObject({ contact });
    // Opened again, it holds what was saved, and a second save goes over the first.
    fireEvent.click(edit(section));
    type(section, 'Contact’s name', '');
    press(section, 'Save');
    await waitFor(() => expect(section.queryByText('Robin Recruiter')).toBeNull());
    expect(await kept()).toMatchObject({ contact: { email: 'robin@example.com' } });
  });

  it('a day of the person’s own, then none at all', async () => {
    const { section, kept } = await open(2);
    fireEvent.click(edit(section));
    type(section, 'Remind me on', '2099-01-15');
    press(section, 'Save');
    expect(await section.findByText('Reminder on Jan 15, 2099, if there’s no reply.')).toBeTruthy();
    fireEvent.click(edit(section));
    fireEvent.click(section.getByRole('checkbox', { name: /Remind me/ }));
    press(section, 'Save');
    expect(await section.findByText('No reminder set.')).toBeTruthy();
    expect(await kept()).toMatchObject({ on: 'none' });
  });

  it('says what is wrong and saves nothing: a day, an address, a script for a link', async () => {
    const { section, saves } = await open(2);
    fireEvent.click(edit(section));
    // A year over four digits is no day either (happy-dom's date input takes anything).
    type(section, 'Remind me on', '20261-01-15');
    type(section, 'Contact’s email', 'robin');
    type(section, 'Contact’s page', 'javascript:alert(1)');
    press(section, 'Save');
    expect(section.getByText('Choose a date.')).toBeTruthy();
    expect(section.getByText(/^Enter an email address/)).toBeTruthy();
    expect(section.getByText(/^Enter a web address/)).toBeTruthy();
    expect(document.activeElement).toBe(section.getByLabelText('Remind me on'));
    expect(saves()).toEqual([]);
  });

  it('changed in another tab: says so, keeps what is there, and Cancel shows it', async () => {
    const { api, jobId, section, kept } = await open(2);
    fireEvent.click(edit(section));
    type(section, 'Contact’s name', 'Mine');
    await api.request('PUT', `/me/jobs/${jobId}/follow-up`, {
      on: null,
      contact: { name: 'Theirs' },
      savedAt: null,
    });
    press(section, 'Save');
    expect(await section.findByText(/^This was changed elsewhere/)).toBeTruthy();
    // The list read again brings the other tab's; saving again still never goes over it unseen.
    press(section, 'Save');
    await waitFor(() => expect(section.getByRole('alert').textContent).toMatch(/elsewhere/));
    expect(await kept()).toMatchObject({ contact: { name: 'Theirs' } });
    await waitFor(() =>
      expect(
        section.getByRole('button', { name: 'Cancel' }).getAttribute('aria-disabled'),
      ).not.toBe('true'),
    );
    press(section, 'Cancel');
    expect(await section.findByText('Theirs')).toBeTruthy();
  });

  it('past Applied: no reminder, the contact still there to edit, the day kept', async () => {
    const { marked, section, saves } = await open(30, 'interviewing');
    expect(marked).toBe(false);
    expect(section.queryByText(/Reminder|follow up\./)).toBeNull();
    fireEvent.click(edit(section));
    expect(section.queryByRole('checkbox')).toBeNull();
    type(section, 'Contact’s name', 'Robin');
    press(section, 'Save');
    expect(await section.findByText('Robin')).toBeTruthy();
    expect(saves()).toEqual([{ on: null, contact: { name: 'Robin' }, savedAt: null }]);
  });

  it('I followed up over a change elsewhere: says so without a Cancel, the focus on Edit', async () => {
    const { api, jobId, section, saves } = await open(8);
    await api.request('PUT', `/me/jobs/${jobId}/follow-up`, {
      on: '2099-01-15',
      contact: null,
      savedAt: null,
    });
    press(section, 'I followed up');
    expect(await section.findByText(/^Reminder on Jan 15, 2099/)).toBeTruthy();
    const alert = section.getByRole('alert').textContent;
    expect(alert).toMatch(/changed elsewhere/);
    expect(alert).not.toMatch(/Cancel/);
    expect(document.activeElement).toBe(edit(section));
    expect(saves()).toHaveLength(2);
  });

  const closeButton = () =>
    screen.getAllByRole('button', { name: /Close|Applications/ })[0] as Element;
  const said = () => document.getElementById('applications-failure')?.textContent;

  it('stays open while it saves, so a save that fails is seen', async () => {
    const { section, hold } = await open(2);
    const answer = hold();
    fireEvent.click(edit(section));
    type(section, 'Contact’s name', 'Robin');
    press(section, 'Save');
    fireEvent.click(closeButton());
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
    expect(window.location.pathname).not.toBe('/applications');
    answer(new ApiError('server', { status: 500 }));
    await waitFor(() => expect(section.getByRole('alert').textContent).toMatch(/couldn’t tell/));
    expect((section.getByLabelText('Contact’s name') as HTMLInputElement).value).toBe('Robin');
    // Answered: it closes as ever.
    fireEvent.click(closeButton());
    await waitFor(() => expect(window.location.pathname).toBe('/applications'));
  });

  it('left with Back while it saves: the page says it failed, until it is saved', async () => {
    const { api, jobId, section, hold } = await open(2);
    const answer = hold();
    fireEvent.click(edit(section));
    press(section, 'Save');
    window.history.back();
    await waitFor(() => expect(window.location.pathname).toBe('/applications'));
    answer(new ApiError('server', { status: 500 }));
    await waitFor(() => expect(said()).toMatch(/may not have saved/));
    // Opened again and saved: over.
    vi.mocked(api.request).mockRestore();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    fireEvent.click(await screen.findByRole('button', { name: TITLE }));
    const again = within(await screen.findByRole('region', { name: 'Follow-up and contact' }));
    fireEvent.click(edit(again));
    type(again, 'Contact’s name', 'Robin');
    press(again, 'Save');
    expect(await again.findByText('Robin')).toBeTruthy();
    expect(said()).toBe('');
    expect(window.location.pathname).toBe(`/applications/${jobId}`);
  });

  it('saves on an application past the pages read, opened by its address', async () => {
    const at = Date.now() - 8 * DAY;
    let clock = at;
    const api = createFakeApi({ delay: 0, crawlMs: 0, now: () => clock });
    await api.request('POST', '/me/crawls', { url: 'https://boards.greenhouse.io/acme' });
    const { jobs } = await api.request<Matches>('GET', '/me/matches');
    const first = jobs.find((job) => job.title === TITLE) as JobSummary;
    for (const job of [first, ...jobs.filter((each) => each !== first)].slice(0, 2)) {
      clock += 60_000;
      await api.request('PUT', `/me/jobs/${job.jobId}/stage`, { stage: 'applied', from: 'new' });
    }
    window.history.replaceState(null, '', `/applications/${first.jobId}`);
    // The read of the job after the save never answers: only what was saved here is newer.
    const original = api.request.bind(api);
    let saved = false;
    vi.spyOn(api, 'request').mockImplementation((async (...args: Parameters<typeof original>) => {
      if (saved && args[0] === 'GET' && args[1] === `/me/jobs/${first.jobId}`) {
        return new Promise(() => {});
      }
      if (args[1].endsWith('/follow-up')) saved = true;
      return original(...args);
    }) as typeof api.request);
    render(
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <ApiContext.Provider value={api}>
          <ChatContext.Provider value={noChat}>
            <ApplicationNotesContext.Provider value={false}>
              <ApplicationsPage pageSize={1} />
            </ApplicationNotesContext.Provider>
          </ChatContext.Provider>
        </ApiContext.Provider>
      </QueryClientProvider>,
    );
    const section = within(await screen.findByRole('region', { name: 'Follow-up and contact' }));
    press(section, 'I followed up');
    expect(await section.findByText(/^Reminder on /)).toBeTruthy();
  });

  it('nothing can be typed while it saves: it would be lost with the form', async () => {
    const { section, hold } = await open(2);
    const answer = hold();
    fireEvent.click(edit(section));
    press(section, 'Save');
    for (const label of ['Remind me on', 'Contact’s name', 'Contact’s email', 'Contact’s page']) {
      expect((section.getByLabelText(label) as HTMLInputElement).readOnly, label).toBe(true);
    }
    const remind = section.getByRole('checkbox') as HTMLInputElement;
    fireEvent.click(remind);
    expect(remind.checked).toBe(true);
    answer();
    expect(await section.findByText(/^Reminder on /)).toBeTruthy();
  });

  it('back at Applied while the form is open: the reminder is still on', async () => {
    const { api, jobId, section, kept, queries } = await open(2, 'interviewing');
    fireEvent.click(edit(section));
    expect(section.queryByRole('checkbox')).toBeNull();
    await api.request('PUT', `/me/jobs/${jobId}/stage`, { stage: 'applied', from: 'interviewing' });
    void queries.invalidateQueries();
    const remind = (await section.findByRole('checkbox')) as HTMLInputElement;
    expect(remind.checked).toBe(true);
    type(section, 'Contact’s name', 'Robin');
    press(section, 'Save');
    expect(await section.findByText('Robin')).toBeTruthy();
    expect(await kept()).not.toHaveProperty('on');
  });

  it('works where the device’s time zone has no name the browser takes back', async () => {
    const real = Intl.DateTimeFormat.prototype.resolvedOptions;
    vi.spyOn(Intl.DateTimeFormat.prototype, 'resolvedOptions').mockImplementation(function (
      this: Intl.DateTimeFormat,
    ) {
      return { ...real.call(this), timeZone: 'Etc/Unknown' };
    });
    expect((await open(8)).marked).toBe(true);
  });

  it('a contact’s page: as people type it, kept as https; anything else refused', () => {
    for (const [typed, kept] of [
      ['  ', ''],
      ['linkedin.com/in/robin', 'https://linkedin.com/in/robin'],
      ['http://www.example.com/team', 'https://www.example.com/team'],
      ['HTTPS://example.com/a', 'https://example.com/a'],
      ['careers.example.com:8443/robin', 'https://careers.example.com:8443/robin'],
      ['https:/linkedin.com/in/robin', null],
      ['robin@example.com', null],
      ['mailto:robin@example.com', null],
      ['javascript:alert(1)', null],
      ['robin', null],
    ] as const) {
      expect(webAddress(typed), typed).toBe(kept);
    }
  });

  it('an older read never undoes a follow-up saved here; a newer one, or a new apply, wins', () => {
    const row = { jobId: 'j', appliedAt: 'A', followUp: { savedAt: '1' } } as JobSummary;
    const at = (savedAt: string, appliedAt = 'A') => ({ ...row, appliedAt, followUp: { savedAt } });
    expect(newestOwn(row, at('2')).followUp).toEqual({ savedAt: '2' });
    expect(newestOwn(at('3'), at('2')).followUp).toEqual({ savedAt: '3' });
    expect(newestOwn(row, at('2', 'B'))).toBe(row);
    expect(newestOwn(row, undefined)).toBe(row);
    // #1021: the note by its own time, whatever the follow-up's: a cleared one too.
    const noted = { ...row, note: { text: 'Old', savedAt: '1' } } as JobSummary;
    const cleared = { ...noted, note: { savedAt: '2' } } as JobSummary;
    expect(newestOwn(noted, cleared)).toEqual({ ...row, note: { savedAt: '2' } });
    expect(newestOwn(cleared, noted)).toBe(cleared);
    expect(newestOwn(noted, { ...at('2'), note: { savedAt: '0' } })).toEqual({
      ...noted,
      followUp: { savedAt: '2' },
    });
  });
});

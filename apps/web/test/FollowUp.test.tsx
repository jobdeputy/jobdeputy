import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApplicationsPage } from '../src/components/jobs/applications-page.tsx';
import { createFakeApi } from '../src/lib/api/fake.ts';
import { ApiContext } from '../src/lib/api/index.ts';
import type { JobSummary, Matches } from '../src/lib/api/jobs.ts';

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
  const request = vi.spyOn(api, 'request');
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <ApiContext.Provider value={api}>
        <ApplicationsPage />
      </ApiContext.Provider>
    </QueryClientProvider>,
  );
  const row = await screen.findByRole('row', { name: new RegExp(TITLE) });
  const marked = within(row).queryByText('Follow up') !== null;
  fireEvent.click(within(row).getByRole('button', { name: TITLE }));
  const section = within(await screen.findByRole('region', { name: 'Follow-up and contact' }));
  const saves = () =>
    request.mock.calls.filter(([, path]) => path.endsWith('/follow-up')).map(([, , body]) => body);
  const kept = async () => (await api.request<JobSummary>('GET', `/me/jobs/${jobId}`)).followUp;
  return { api, jobId, marked, section, saves, kept };
}
type Section = Awaited<ReturnType<typeof open>>['section'];
const edit = (section: Section) => section.getByRole('button', { name: /^Edit the follow-up/ });
const type = (section: Section, label: string, value: string) =>
  fireEvent.change(section.getByLabelText(label), { target: { value } });
const press = (section: Section, name: string) =>
  fireEvent.click(section.getByRole('button', { name }));

describe('Follow-up and contact (#555)', () => {
  it('7 days after applying: marked on its row, and I followed up sets the next reminder', async () => {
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
    // And the row behind the pane is no longer marked.
    await waitFor(() => expect(screen.queryByText('Follow up')).toBeNull());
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
    type(section, 'Remind me on', '');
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
});

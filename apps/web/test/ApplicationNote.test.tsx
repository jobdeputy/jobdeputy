import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApplicationsPage } from '../src/components/jobs/applications-page.tsx';
import { ApiError } from '../src/lib/api/client.ts';
import { createFakeApi } from '../src/lib/api/fake.ts';
import { ApiContext } from '../src/lib/api/index.ts';
import type { JobSummary, Matches } from '../src/lib/api/jobs.ts';
import { ApplicationNotesContext } from '../src/lib/application-notes.ts';
import { ChatContext } from '../src/lib/chat/service.ts';

/** #1213: the site has no chat, so no interview practice, as in prod. */
const noChat = async () => null;

const TITLE = 'Senior Backend Engineer';

beforeEach(() => window.history.replaceState(null, '', '/applications'));
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

/** A job applied to, opened from Applications, where notes are on (or off, as in prod). */
async function open({ notes = true, note }: { notes?: boolean; note?: string } = {}) {
  const api = createFakeApi({ delay: 0, crawlMs: 0 });
  await api.request('POST', '/me/crawls', { url: 'https://boards.greenhouse.io/acme' });
  const { jobs } = await api.request<Matches>('GET', '/me/matches');
  const jobId = jobs.find((job) => job.title === TITLE)?.jobId as string;
  await api.request('PUT', `/me/jobs/${jobId}/stage`, { stage: 'applied', from: 'new' });
  const path = `/me/jobs/${jobId}/follow-up` as const;
  if (note) await api.request('PUT', path, { note, savedAt: null });
  const request = vi.spyOn(api, 'request');
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <ApiContext.Provider value={api}>
        <ChatContext.Provider value={noChat}>
          <ApplicationNotesContext.Provider value={notes}>
            <ApplicationsPage />
          </ApplicationNotesContext.Provider>
        </ChatContext.Provider>
      </ApiContext.Provider>
    </QueryClientProvider>,
  );
  const card = await screen.findByRole('article', { name: TITLE });
  fireEvent.click(within(card).getByRole('button', { name: TITLE }));
  const followUp = within(await screen.findByRole('region', { name: 'Follow-up and contact' }));
  const kept = async () => (await api.request<JobSummary>('GET', `/me/jobs/${jobId}`)).note;
  return { api, path, request, card, followUp, kept };
}

const section = () => within(screen.getByRole('region', { name: 'Your note' }));
const box = () => section().getByRole<HTMLTextAreaElement>('textbox');
const press = (name: string | RegExp) => fireEvent.click(section().getByRole('button', { name }));
const type = (value: string) => fireEvent.change(box(), { target: { value } });

/** The form has gone. Its text alone doesn't say so: the box still holds it while it saves. */
const saved = () => section().findByRole('button', { name: /^Edit your note/ });

describe('Your note (#1021)', () => {
  it('is written, shown with its lines and on the card, changed, then cleared', async () => {
    const { card, kept } = await open();
    expect(section().getByText('No note yet.')).toBeTruthy();
    expect(card.textContent).not.toContain('Note:');
    press(`Add a note for ${TITLE} at Acme`);
    expect(document.activeElement).toBe(box());
    // Only for them, said where it is written.
    const hint = document.getElementById(box().getAttribute('aria-describedby') ?? '');
    expect(hint?.textContent).toMatch(/^Only you see this\./);
    type('  Two more rounds\nAsk about the team ');
    press('Save');
    await saved();
    expect(section().getByText(/Two more rounds/).textContent).toBe(
      'Two more rounds\nAsk about the team',
    );
    expect(section().getByRole('status').textContent).toBe('Note saved.');
    expect(document.activeElement).toBe(section().getByRole('button'));
    expect(await kept()).toMatchObject({ text: 'Two more rounds\nAsk about the team' });
    await waitFor(() => expect(card.textContent).toContain('Note: Two more rounds'));

    press(/^Edit your note/);
    expect(box().value).toBe('Two more rounds\nAsk about the team');
    type('One more round');
    press('Save');
    await saved();
    expect(section().getByText('One more round')).toBeTruthy();

    press(/^Edit your note/);
    type('   ');
    press('Save');
    expect(await section().findByText('No note yet.')).toBeTruthy();
    expect(section().getByRole('status').textContent).toBe('Note cleared.');
    expect(await kept()).not.toHaveProperty('text');
    await waitFor(() => expect(card.textContent).not.toContain('Note:'));
  });

  it('Cancel leaves the note as it was, and nothing is sent', async () => {
    const { request, path } = await open({ note: 'As it was' });
    press(/^Edit your note/);
    type('Half a thought');
    press('Cancel');
    expect(section().getByText('As it was')).toBeTruthy();
    expect(request.mock.calls.filter(([, to]) => to === path)).toEqual([]);
  });

  it('counts only near the limit; too long, it keeps the text and says how much to cut', async () => {
    const { request, path, kept } = await open();
    press(/^Add a note/);
    type('x'.repeat(1799));
    expect(section().queryByText(/^Characters left/)).toBeNull();
    type('x'.repeat(1990));
    expect(section().getByText('Characters left: 10')).toBeTruthy();
    type('x'.repeat(2005));
    expect(section().queryByText(/^Characters left/)).toBeNull();
    expect(section().getByText('Too long to save. Characters to remove: 5')).toBeTruthy();
    expect(box().getAttribute('aria-invalid')).toBe('true');
    press('Save');
    expect(document.activeElement).toBe(box());
    expect(box().value).toHaveLength(2005);
    expect(request.mock.calls.filter(([, to]) => to === path)).toEqual([]);
    // Spaces at its ends don't count: they aren't saved.
    type(`${'x'.repeat(2000)}   `);
    expect(section().getByText('Characters left: 0')).toBeTruthy();
    press('Save');
    await waitFor(async () => expect((await kept())?.text).toHaveLength(2000));
  });

  it('changed in another tab: says so, keeps what is there and what was typed', async () => {
    const { api, path, kept } = await open();
    press(/^Add a note/);
    type('Mine');
    await api.request('PUT', path, { note: 'Theirs', savedAt: null });
    press('Save');
    expect(await section().findByText(/^This was changed elsewhere/)).toBeTruthy();
    expect(box().value).toBe('Mine');
    expect(await kept()).toMatchObject({ text: 'Theirs' });
    await waitFor(() =>
      expect(
        section().getByRole('button', { name: 'Cancel' }).getAttribute('aria-disabled'),
      ).not.toBe('true'),
    );
    press('Cancel');
    expect(await section().findByText('Theirs')).toBeTruthy();
  });

  it('a save that fails keeps the text in the form', async () => {
    const { request } = await open();
    press(/^Add a note/);
    type('Two more rounds');
    request.mockRejectedValueOnce(new ApiError('offline'));
    press('Save');
    expect(await section().findByText('That didn’t save. Try again.')).toBeTruthy();
    expect(box().value).toBe('Two more rounds');
  });

  it('and the follow-up are saved apart: one open while the other saves is not refused', async () => {
    const { followUp, kept } = await open();
    fireEvent.click(followUp.getByRole('button', { name: /^Edit the follow-up/ }));
    fireEvent.change(followUp.getByLabelText('Contact’s name'), { target: { value: 'Robin' } });
    press(/^Add a note/);
    type('Two more rounds');
    press('Save');
    await saved();
    expect(section().getByText('Two more rounds')).toBeTruthy();
    fireEvent.click(followUp.getByRole('button', { name: 'Save' }));
    expect(await followUp.findByText('Robin')).toBeTruthy();
    expect(section().getByText('Two more rounds')).toBeTruthy();
    expect(await kept()).toMatchObject({ text: 'Two more rounds' });
  });

  it('switched off, nothing of it shows, even one saved before; the follow-up is as ever', async () => {
    const { card, followUp } = await open({ notes: false, note: 'Kept from before' });
    expect(followUp.getByRole('button', { name: /^Edit the follow-up/ })).toBeTruthy();
    expect(screen.queryByRole('region', { name: 'Your note' })).toBeNull();
    expect(document.body.textContent).not.toMatch(/Kept from before|Your note|No note/);
    expect(card.textContent).not.toContain('Note:');
  });
});

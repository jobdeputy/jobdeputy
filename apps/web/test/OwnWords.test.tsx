import type { OwnWords } from '@jobdeputy/shared/own-words';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { OwnWordsSection } from '../src/components/resumes/own-words.tsx';
import { ApiError } from '../src/lib/api/client.ts';
import type { Document, StartedUpload } from '../src/lib/api/documents.ts';
import { createFakeApi } from '../src/lib/api/fake.ts';
import { ApiContext } from '../src/lib/api/index.ts';

afterEach(cleanup);

type FakeApi = ReturnType<typeof createFakeApi>;
const read = (api: FakeApi) => api.request<OwnWords>('GET', '/me/own-words');

/** The section on an uploaded default résumé (the fake reads it into two jobs). */
async function renderSection(api: FakeApi = createFakeApi({ delay: 0, checkMs: 0 }), has = true) {
  const started = await api.request<StartedUpload>('POST', '/me/documents', {
    fileName: 'First.pdf',
    contentType: 'application/pdf',
  });
  await api.upload(started.upload, new File(['%PDF'], 'First.pdf', { type: 'application/pdf' }));
  // Reads it into jobs, as the worker does soon after an upload.
  await api.request('GET', '/me/profile/suggestions');
  const { documents } = await api.request<{ documents: Document[] }>('GET', '/me/documents');
  const say = vi.fn();
  const queries = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={queries}>
      <ApiContext.Provider value={api}>
        <OwnWordsSection document={has ? documents[0] : undefined} say={say} />
      </ApiContext.Provider>
    </QueryClientProvider>,
  );
  return { api, say };
}

const LATEST = 'about Senior Software Engineer, Example Logistics';
const open = async (name: string) => {
  fireEvent.click(await screen.findByRole('button', { name }));
  return within(await screen.findByRole('dialog'));
};
const DID = 'What did you do, day to day?';
const type = (dialog: ReturnType<typeof within>, label: string, value: string) =>
  fireEvent.change(dialog.getByLabelText(label), { target: { value } });

describe('In your own words (#1267)', () => {
  it('lists the résumé’s jobs, and saves what was typed about one, as typed', async () => {
    const { api, say } = await renderSection();
    const list = await screen.findByRole('list', { name: 'Your jobs' });
    expect(within(list).getAllByRole('listitem')).toHaveLength(2);
    const dialog = await open(`Write it ${LATEST}`);
    type(dialog, DID, 'i kept the parcel tracking up');
    type(dialog, 'What changed because of you?', 'fewer calls');
    fireEvent.click(dialog.getByRole('button', { name: 'Save' }));
    const edit = await screen.findByRole('button', { name: `Edit ${LATEST}` });
    await waitFor(() => expect(document.activeElement).toBe(edit));
    expect(within(list).getByText('“i kept the parcel tracking up”')).toBeTruthy();
    expect(say).toHaveBeenCalledWith('Saved. New résumés use your words about Example Logistics.');
    expect((await read(api)).jobs).toMatchObject([
      {
        title: 'Senior Software Engineer',
        employer: 'Example Logistics',
        start: 'Mar 2021',
        did: 'i kept the parcel tracking up',
        changed: 'fewer calls',
      },
    ]);
  });

  it('asks for one answer, any of them, and refuses one that is too long without cutting it', async () => {
    const { api } = await renderSection();
    const dialog = await open(`Write it ${LATEST}`);
    fireEvent.click(dialog.getByRole('button', { name: 'Save' }));
    expect(dialog.getByText('Answer at least one question first.')).toBeTruthy();
    expect(document.activeElement).toBe(dialog.getByLabelText(DID));
    const proud = 'What are you proud of?';
    type(dialog, proud, 'a'.repeat(2001));
    fireEvent.click(dialog.getByRole('button', { name: 'Save' }));
    expect(dialog.getByText('Keep this under 2,000 characters. It has 2,001 now.')).toBeTruthy();
    expect((await read(api)).jobs).toEqual([]);
    type(dialog, proud, 'The tracking page.');
    fireEvent.click(dialog.getByRole('button', { name: 'Save' }));
    await screen.findByRole('button', { name: `Edit ${LATEST}` });
  });

  it('keeps what was typed when closed unsaved, and when a save fails', async () => {
    const { api } = await renderSection();
    let dialog = await open(`Write it ${LATEST}`);
    type(dialog, DID, 'Half a thought');
    fireEvent.click(dialog.getByRole('button', { name: 'Close' }));
    await screen.findByText('Not saved yet');
    dialog = await open(`Write it ${LATEST}`);
    expect(dialog.getByLabelText<HTMLTextAreaElement>(DID).value).toBe('Half a thought');
    const request = api.request.bind(api);
    const failing = vi.spyOn(api, 'request').mockImplementation((method, path, body) => {
      if (method === 'PUT') throw new ApiError('server', { status: 500 });
      return request(method, path, body);
    });
    fireEvent.click(dialog.getByRole('button', { name: 'Save' }));
    await dialog.findByText(/^That didn’t save\. Your words are still here/);
    failing.mockRestore();
    fireEvent.click(dialog.getByRole('button', { name: 'Save' }));
    await screen.findByText('“Half a thought”');
  });

  it('never writes over the same job changed elsewhere, and keeps another job’s words', async () => {
    const { api } = await renderSection();
    const dialog = await open(`Write it ${LATEST}`);
    type(dialog, DID, 'Typed here');
    const job = (id: string, title: string, employer: string, start: string) => ({
      id: `00000000-0000-4000-8000-00000000000${id}`,
      title,
      employer,
      start,
      did: 'Elsewhere',
    });
    const bank = job('1', 'Software Engineer', 'Sample Bank', '2018');
    const logistics = job('2', 'Senior Software Engineer', 'Example Logistics', 'Mar 2021');
    await api.request('PUT', '/me/own-words', { version: 0, jobs: [bank, logistics] });
    fireEvent.click(dialog.getByRole('button', { name: 'Save' }));
    await dialog.findByText(/changed elsewhere/);
    expect((await read(api)).jobs.map((each) => each.did)).toEqual(['Elsewhere', 'Elsewhere']);
    // Without the clash, the other job's words stay.
    await api.request('PUT', '/me/own-words', { version: 1, jobs: [bank] });
    fireEvent.click(dialog.getByRole('button', { name: 'Save' }));
    await screen.findByText('“Typed here”');
    expect((await read(api)).jobs.map((each) => each.did)).toEqual(['Elsewhere', 'Typed here']);
  });

  it('asks before deleting, and lists words for a job the résumé doesn’t have', async () => {
    const api = createFakeApi({ delay: 0, checkMs: 0 });
    const old = {
      id: '00000000-0000-4000-8000-000000000003',
      title: 'Clerk',
      employer: 'Corner Shop',
      did: 'The till.',
    };
    await api.request('PUT', '/me/own-words', { version: 0, jobs: [old] });
    await renderSection(api);
    await screen.findByText(/^Not used now/);
    const dialog = await open('Edit about Clerk, Corner Shop');
    fireEvent.click(dialog.getByRole('button', { name: 'Delete these words' }));
    expect((await read(api)).jobs).toHaveLength(1);
    fireEvent.click(dialog.getByRole('button', { name: 'Yes, delete them' }));
    await waitFor(() => expect(screen.queryByText('Clerk')).toBeNull());
    expect((await read(api)).jobs).toEqual([]);
    await waitFor(() =>
      expect(document.activeElement).toBe(
        screen.getByRole('heading', { name: 'In your own words' }),
      ),
    );
  });

  it('says when the person’s own key was saved before it covered these words', async () => {
    const withKey = async (consent: object) => {
      const api = createFakeApi({ delay: 0, checkMs: 0 });
      const key = { apiKey: `sk-${'a'.repeat(40)}`, modelId: 'gpt-5-mini', consent: true };
      await api.request('PUT', '/me/ai-keys/openai', { ...key, ...consent });
      await api.request('PUT', '/me/ai-settings', { defaultSource: 'openai', version: 0 });
      await renderSection(api);
      await screen.findByRole('button', { name: `Write it ${LATEST}` });
    };
    const note = /^Your OpenAI key was added before you could write here/;
    await withKey({});
    expect(await screen.findByText(note)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Go to Your own AI key' })).toBeTruthy();
    cleanup();
    await withKey({ ownWordsConsent: true });
    expect(screen.queryByText(note)).toBeNull();
  });

  it('shows nothing with no résumé and nothing written', async () => {
    await renderSection(undefined, false);
    await waitFor(() => expect(screen.queryByRole('region')).toBeNull());
  });
});

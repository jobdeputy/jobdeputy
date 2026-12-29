import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ResumesPage } from '../src/components/resumes/resumes-page.tsx';
import { ApiError } from '../src/lib/api/client.ts';
import type { Document, StartedUpload } from '../src/lib/api/documents.ts';
import { createFakeApi, FAKE_DOWNLOAD_URL } from '../src/lib/api/fake.ts';
import { ApiContext } from '../src/lib/api/index.ts';
import { createFakeAuth } from '../src/lib/auth/fake.ts';
import { saveFile } from '../src/lib/save-file.ts';
import { renderApp, TODAY_TITLE } from './render-app.tsx';

vi.mock('../src/lib/save-file.ts', () => ({ saveFile: vi.fn() }));

afterEach(() => {
  cleanup();
  vi.mocked(saveFile).mockClear();
  window.history.replaceState(null, '', '/');
});

type FakeApi = ReturnType<typeof createFakeApi>;

/** A résumé uploaded through the fake API (checked at once: `checkMs: 0`), oldest first. */
async function upload(api: FakeApi, fileName: string) {
  const started = await api.request<StartedUpload>('POST', '/me/documents', {
    fileName,
    contentType: 'application/pdf',
  });
  const file = new File(['%PDF'], fileName, { type: 'application/pdf' });
  Object.defineProperty(file, 'size', { value: 184_320 });
  await api.upload(started.upload, file);
  return started.document;
}

async function renderPage(
  names: string[] = ['First.pdf', 'Second.pdf'],
  api: FakeApi = createFakeApi({ delay: 0, checkMs: 0 }),
) {
  for (const name of names) await upload(api, name);
  const queries = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={queries}>
      <ApiContext.Provider value={api}>
        <ResumesPage checkEvery={50} />
      </ApiContext.Provider>
    </QueryClientProvider>,
  );
  if (names.length) await screen.findByRole('list', { name: 'Your résumés' });
  else await screen.findByText('No résumés yet');
  return Object.assign(api, { queries });
}

/** The rows (also while a sheet hides the page from assistive tech). */
const rowItems = () =>
  within(screen.getByRole('list', { name: 'Your résumés', hidden: true })).getAllByRole(
    'listitem',
    { hidden: true },
  );

/** The rows' text, without their buttons and the page drawing: what each row says. */
const rows = () =>
  rowItems().map((row) => {
    const copy = row.cloneNode(true) as HTMLElement;
    for (const part of copy.querySelectorAll('button, [aria-hidden="true"]')) part.remove();
    return copy.textContent;
  });

/** The default's own line, under its name (#1022). */
const LINE = 'Every tailored résumé starts from this one.';

/** A row's text, found by the name it starts with (the default is listed first, #1022). */
const rowOf = (title: string) => rows().find((row) => row?.startsWith(title));
const rowItemOf = (title: string) =>
  rowItems()[rows().findIndex((row) => row?.startsWith(title))] as HTMLElement;

/** #1022: a row's ⋯ menu, which holds its Rename and Delete. */
const moreFor = (title: string) => screen.getByRole('button', { name: `More for ${title}` });

/** Opens the row's ⋯ menu and gives its Rename or Delete ("Delete Second"). */
async function menuAction(name: string) {
  fireEvent.keyDown(moreFor(name.replace(/^(Rename|Delete) /, '')), { key: 'Enter' });
  return screen.findByRole('menuitem', { name });
}

/** Each row's actions, by their names. */
const actions = () =>
  rowItems().map((row) =>
    within(row)
      .getAllByRole('button', { hidden: true })
      .map((button) => button.getAttribute('aria-label') ?? button.textContent),
  );

const statusText = () =>
  screen
    .getAllByRole('status')
    .map((status) => status.textContent)
    .join(' ');

async function documents(api: FakeApi) {
  return (await api.request<{ documents: Document[] }>('GET', '/me/documents')).documents;
}

describe('ResumesPage', () => {
  it('lists the default first, marked, then the rest newest first, and how many of 10 are used', async () => {
    await renderPage();
    expect(
      screen.getByRole('heading', { level: 1, name: 'The résumés your deputy tailors from.' }),
    ).toBeTruthy();
    expect(rows()).toEqual([`FirstDefault${LINE}PDF · 180 kB`, 'SecondPDF · 180 kB']);
    expect(screen.getByText('2 of 10')).toBeTruthy();
  });

  it('says when there are none yet', async () => {
    await renderPage([]);
    expect(
      screen.getByText('Add a résumé so your deputy has something to tailor from.'),
    ).toBeTruthy();
    expect(screen.getByText('0 of 10')).toBeTruthy();
  });

  it('shows why one couldn’t be used, and that one started elsewhere isn’t ready yet', async () => {
    const api = createFakeApi({ delay: 0, checkMs: 0 });
    await upload(api, 'malware.pdf');
    // Started, but its file never sent (another tab, closed).
    await api.request('POST', '/me/documents', {
      fileName: 'Elsewhere.pdf',
      contentType: 'application/pdf',
    });
    const queries = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={queries}>
        <ApiContext.Provider value={api}>
          <ResumesPage checkEvery={50} />
        </ApiContext.Provider>
      </QueryClientProvider>,
    );
    await screen.findByRole('list', { name: 'Your résumés' });
    expect(rows()).toEqual([
      'malwareDefaultCouldn’t be usedThis file failed the malware scan and was deleted.',
      'ElsewhereNot ready yet',
    ]);
  });

  it('asks before deleting; Keep it deletes nothing and goes back to its Delete', async () => {
    const api = await renderPage();
    // Not focused first: Safari doesn't focus a clicked button.
    const remove = moreFor('Second');
    fireEvent.click(await menuAction('Delete Second'));
    const sheet = await screen.findByRole('alertdialog', { name: 'Delete Second?' });
    expect(sheet.textContent).toContain('The file is deleted for good. This can’t be undone.');
    // The safe answer has focus.
    expect(document.activeElement).toBe(within(sheet).getByRole('button', { name: 'Keep it' }));
    fireEvent.click(within(sheet).getByRole('button', { name: 'Keep it' }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect((await documents(api)).map((each) => each.title)).toEqual(['Second', 'First']);
    await waitFor(() => expect(document.activeElement).toBe(remove));
  });

  it('deletes the default, says which one is the default now, and moves focus to the library', async () => {
    const api = await renderPage(['First.pdf', 'Second.pdf', 'Third.pdf']);
    fireEvent.click(await menuAction('Delete First'));
    const sheet = await screen.findByRole('alertdialog', { name: 'Delete First?' });
    expect(sheet.textContent).toContain('Your newest ready résumé becomes your default.');
    fireEvent.click(within(sheet).getByRole('button', { name: 'Delete résumé' }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    await waitFor(() =>
      expect(statusText()).toContain('First deleted. Third is your default now.'),
    );
    expect(rows()).toEqual([`ThirdDefault${LINE}PDF · 180 kB`, 'SecondPDF · 180 kB']);
    expect(screen.getByText('2 of 10')).toBeTruthy();
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'Library' })),
    );
    expect((await documents(api)).filter((each) => each.isDefault)).toHaveLength(1);
  });

  it('says only that it is deleted when it wasn’t the default, and when no default is left', async () => {
    await renderPage();
    fireEvent.click(await menuAction('Delete Second'));
    let sheet = await screen.findByRole('alertdialog');
    expect(sheet.textContent).not.toContain('becomes your default');
    fireEvent.click(within(sheet).getByRole('button', { name: 'Delete résumé' }));
    await waitFor(() => expect(statusText()).toContain('Second deleted.'));
    expect(statusText()).not.toContain('default');
    fireEvent.click(await menuAction('Delete First'));
    sheet = await screen.findByRole('alertdialog');
    expect(sheet.textContent).not.toContain('default');
    fireEvent.click(within(sheet).getByRole('button', { name: 'Delete résumé' }));
    await waitFor(() =>
      expect(statusText()).toContain('First deleted. You have no default résumé now.'),
    );
    expect(await screen.findByText('No résumés yet')).toBeTruthy();
  });

  it('promises no new default when the others couldn’t be used', async () => {
    await renderPage(['Good.pdf', 'malware.pdf']);
    fireEvent.click(await menuAction('Delete Good'));
    const sheet = await screen.findByRole('alertdialog');
    expect(screen.getByText('The file is deleted for good. This can’t be undone.')).toBeTruthy();
    fireEvent.click(within(sheet).getByRole('button', { name: 'Delete résumé' }));
    await waitFor(() =>
      expect(statusText()).toContain('Good deleted. You have no default résumé now.'),
    );
  });

  it('keeps the question open and says why when the delete fails', async () => {
    const api = await renderPage();
    const request = api.request.bind(api);
    vi.spyOn(api, 'request').mockImplementation((method, path, body) =>
      method === 'DELETE'
        ? Promise.reject(new ApiError('offline', { status: 0 }))
        : request(method, path, body),
    );
    fireEvent.click(await menuAction('Delete Second'));
    const sheet = await screen.findByRole('alertdialog');
    fireEvent.click(within(sheet).getByRole('button', { name: 'Delete résumé' }));
    expect(
      await within(sheet).findByText('That didn’t delete. Check your connection, then try again.'),
    ).toBeTruthy();
    expect(screen.getByRole('alertdialog')).toBe(sheet);
    expect(rows()).toHaveLength(2);
  });

  it('stays open while the delete is on its way (Escape and Keep it wait for it)', async () => {
    const api = await renderPage();
    const request = api.request.bind(api);
    vi.spyOn(api, 'request').mockImplementation((method, path, body) =>
      method === 'DELETE' ? new Promise(() => undefined) : request(method, path, body),
    );
    fireEvent.click(await menuAction('Delete Second'));
    const sheet = await screen.findByRole('alertdialog');
    fireEvent.click(within(sheet).getByRole('button', { name: 'Delete résumé' }));
    fireEvent.keyDown(sheet, { key: 'Escape' });
    fireEvent.click(within(sheet).getByRole('button', { name: 'Keep it' }));
    await new Promise((done) => setTimeout(done, 50));
    expect(screen.getByRole('alertdialog')).toBe(sheet);
  });

  it('never lets a read that began before the delete bring the row back', async () => {
    const api = await renderPage(['First.pdf', 'Second.pdf', 'Third.pdf']);
    const before = await documents(api);
    const request = api.request.bind(api);
    let answer: (value: unknown) => void = () => undefined;
    let held = true;
    vi.spyOn(api, 'request').mockImplementation((method, path, body) => {
      if (method === 'GET' && path === '/me/documents' && held) {
        held = false;
        // The old list, answered only after the delete.
        return new Promise((done) => {
          answer = () => done({ documents: before });
        });
      }
      return request(method, path, body);
    });
    // A re-read on its way (as the 2 s beat starts one).
    const reread = api.queries.refetchQueries({ queryKey: ['documents'] });
    expect(held).toBe(false);
    fireEvent.click(await menuAction('Delete Third'));
    const sheet = await screen.findByRole('alertdialog');
    fireEvent.click(within(sheet).getByRole('button', { name: 'Delete résumé' }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    await waitFor(() => expect(statusText()).toContain('Third deleted.'));
    // The old list arrives only now; once that read has settled, it must not have landed.
    await act(async () => {
      answer(undefined);
      await reread;
    });
    // What the page draws from: the stale list would be there at once.
    const kept = api.queries.getQueryData<Document[]>(['documents']) ?? [];
    expect(kept.map((each) => each.title)).toEqual(['Second', 'First']);
    expect(rows().some((row) => row?.startsWith('Third'))).toBe(false);
  });

  it('treats one already gone as deleted', async () => {
    const api = await renderPage();
    const [second] = await documents(api);
    await api.request('DELETE', `/me/documents/${second?.documentId}`);
    fireEvent.click(await menuAction('Delete Second'));
    const sheet = await screen.findByRole('alertdialog');
    fireEvent.click(within(sheet).getByRole('button', { name: 'Delete résumé' }));
    await waitFor(() => expect(statusText()).toContain('Second deleted.'));
    expect(rows()).toEqual([`FirstDefault${LINE}PDF · 180 kB`]);
  });
});

describe('a résumé’s actions on the Résumés page', () => {
  it('offers Make default and Download on a ready one, Edit on the default, and Rename and Delete in every row’s ⋯ menu (#1022)', async () => {
    await renderPage(['First.pdf', 'Second.pdf', 'malware.pdf']);
    // The default first, then the rest newest first.
    expect(actions()).toEqual([
      ['Edit First', 'Download First', 'More for First'],
      ['More for malware'],
      ['Make default Second', 'Download Second', 'More for Second'],
    ]);
    for (const title of ['malware', 'Second', 'First']) {
      fireEvent.keyDown(moreFor(title), { key: 'Enter' });
      const menu = await screen.findByRole('menu');
      expect(
        within(menu)
          .getAllByRole('menuitem')
          .map((item) => item.textContent),
      ).toEqual([`Rename ${title}`, `Delete ${title}`]);
      fireEvent.keyDown(menu, { key: 'Escape' });
      await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
    }
  });

  it('makes one the default, says so, and moves focus to its Download', async () => {
    const api = await renderPage();
    fireEvent.click(screen.getByRole('button', { name: 'Make default Second' }));
    await waitFor(() =>
      expect(statusText()).toContain('Second is your default now. Your deputy tailors from it.'),
    );
    expect(rows()).toEqual([`SecondDefault${LINE}PDF · 180 kB`, 'FirstPDF · 180 kB']);
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Download Second' })),
    );
    expect((await documents(api)).map((each) => [each.title, each.isDefault])).toEqual([
      ['Second', true],
      ['First', false],
    ]);
  });

  it('reads the list again when it changed elsewhere, so trying again works', async () => {
    const api = await renderPage();
    const [second] = await documents(api);
    await api.request('PUT', `/me/documents/${second?.documentId}`, {
      version: second?.version,
      title: 'Second, renamed',
    });
    fireEvent.click(screen.getByRole('button', { name: 'Make default Second' }));
    expect(
      await screen.findByText('Your résumés changed elsewhere. Look again, then try again.'),
    ).toBeTruthy();
    expect(rowOf('Second, renamed')).toBeTruthy();
    // Make default stays aria-disabled (one at a time) until the failed one ends, a step
    // after its message shows: wait for it to be pressable rather than press it once (under
    // load the press came in that step and was ignored).
    const again = () => screen.getByRole('button', { name: 'Make default Second, renamed' });
    await waitFor(() => expect(again().getAttribute('aria-disabled')).toBeNull());
    fireEvent.click(again());
    await waitFor(() => expect(rowOf('Second, renamed')).toContain('Default'));
    expect(
      screen.queryByText('Your résumés changed elsewhere. Look again, then try again.'),
    ).toBeNull();
  });

  it('says one deleted elsewhere is gone, and moves focus to the library', async () => {
    const api = await renderPage();
    const [second] = await documents(api);
    await api.request('DELETE', `/me/documents/${second?.documentId}`);
    fireEvent.click(screen.getByRole('button', { name: 'Make default Second' }));
    await waitFor(() =>
      expect(statusText()).toContain('Second is gone. It was deleted elsewhere.'),
    );
    expect(rows()).toEqual([`FirstDefault${LINE}PDF · 180 kB`]);
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'Library' })),
    );
  });

  it('says in its row why Make default failed', async () => {
    const api = await renderPage();
    const request = api.request.bind(api);
    vi.spyOn(api, 'request').mockImplementation((method, path, body) =>
      method === 'PUT'
        ? Promise.reject(new ApiError('offline', { status: 0 }))
        : request(method, path, body),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Make default Second' }));
    const why = 'That didn’t change your default. Check your connection, then try again.';
    expect(await within(rowItemOf('Second')).findByText(why)).toBeTruthy();
    await waitFor(() => expect(statusText()).toContain(why));
    expect(rowOf('First')).toContain('Default');
  });

  it('takes one Make default at a time', async () => {
    const api = await renderPage(['First.pdf', 'Second.pdf', 'Third.pdf']);
    const request = api.request.bind(api);
    let answer = () => {};
    const put = vi.spyOn(api, 'request').mockImplementation((method, path, body) =>
      method === 'PUT'
        ? new Promise((resolve) => {
            answer = () => resolve(request(method, path, body));
          })
        : request(method, path, body),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Make default Third' }));
    const other = screen.getByRole('button', { name: 'Make default Second' });
    await waitFor(() => expect(other.getAttribute('aria-disabled')).toBe('true'));
    fireEvent.click(other);
    expect(put.mock.calls.filter(([method]) => method === 'PUT')).toHaveLength(1);
    answer();
    await waitFor(() => expect(rows()[0]).toBe(`ThirdDefault${LINE}PDF · 180 kB`));
    expect(other.getAttribute('aria-disabled')).toBeNull();
    await waitFor(() => expect(statusText()).toContain('Third is your default now.'));
  });

  it('takes one made the default elsewhere meanwhile as done', async () => {
    const api = await renderPage();
    const [second] = await documents(api);
    await api.request('PUT', `/me/documents/${second?.documentId}`, {
      version: second?.version,
      isDefault: true,
    });
    fireEvent.click(screen.getByRole('button', { name: 'Make default Second' }));
    await waitFor(() =>
      expect(statusText()).toContain('Second is your default now. Your deputy tailors from it.'),
    );
    expect(rows()[0]).toBe(`SecondDefault${LINE}PDF · 180 kB`);
    expect(
      screen.queryByText('Your résumés changed elsewhere. Look again, then try again.'),
    ).toBeNull();
  });

  it('leaves focus where the person moved it while Make default was on its way', async () => {
    const api = await renderPage();
    const request = api.request.bind(api);
    let answer = () => {};
    vi.spyOn(api, 'request').mockImplementation((method, path, body) =>
      method === 'PUT'
        ? new Promise((resolve) => {
            answer = () => resolve(request(method, path, body));
          })
        : request(method, path, body),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Make default Second' }));
    const elsewhere = moreFor('First');
    elsewhere.focus();
    answer();
    await waitFor(() => expect(statusText()).toContain('Second is your default now.'));
    expect(document.activeElement).toBe(elsewhere);
  });

  it('says it is gone only once the list shows it', async () => {
    const api = await renderPage();
    const request = api.request.bind(api);
    vi.spyOn(api, 'request').mockImplementation((method, path, body) => {
      if (method === 'PUT') return Promise.reject(new ApiError('not-found', { status: 404 }));
      if (method === 'GET' && path === '/me/documents') {
        return Promise.reject(new ApiError('offline', { status: 0 }));
      }
      return request(method, path, body);
    });
    fireEvent.click(screen.getByRole('button', { name: 'Make default Second' }));
    const why = 'That didn’t change your default. Check your connection, then try again.';
    expect(await within(rowItemOf('Second')).findByText(why)).toBeTruthy();
    expect(statusText()).not.toContain('is gone');
    expect(rows()).toHaveLength(2);
  });

  it('downloads a ready one through the API’s link, under its file name', async () => {
    await renderPage();
    fireEvent.click(screen.getByRole('button', { name: 'Download First' }));
    await waitFor(() => expect(statusText()).toContain('Downloading First.'));
    expect(saveFile).toHaveBeenCalledExactlyOnceWith(FAKE_DOWNLOAD_URL, 'First.pdf');
  });

  it('says in its row why it didn’t download', async () => {
    const api = await renderPage();
    const request = api.request.bind(api);
    vi.spyOn(api, 'request').mockImplementation((method, path, body) =>
      method === 'GET' && path !== '/me/documents'
        ? Promise.reject(new ApiError('offline', { status: 0 }))
        : request(method, path, body),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Download First' }));
    expect(
      await within(rowItemOf('First')).findByText(
        'That didn’t download. Check your connection, then try again.',
      ),
    ).toBeTruthy();
    expect(saveFile).not.toHaveBeenCalled();
  });

  it('renames one: the name selected, an empty one refused, focus back to its Rename', async () => {
    const api = await renderPage();
    const opener = moreFor('Second');
    fireEvent.click(await menuAction('Rename Second'));
    const sheet = await screen.findByRole('dialog', { name: 'Rename résumé' });
    const field = within(sheet).getByRole('textbox', { name: 'Name' }) as HTMLInputElement;
    await waitFor(() => expect(document.activeElement).toBe(field));
    expect(field.value).toBe('Second');
    // Selected, so typing replaces it.
    expect([field.selectionStart, field.selectionEnd]).toEqual([0, 'Second'.length]);
    fireEvent.change(field, { target: { value: '   ' } });
    fireEvent.click(within(sheet).getByRole('button', { name: 'Save name' }));
    expect(within(sheet).getByText('Enter a name.')).toBeTruthy();
    expect(field.getAttribute('aria-invalid')).toBe('true');
    fireEvent.change(field, { target: { value: '  Second, for design roles ' } });
    fireEvent.click(within(sheet).getByRole('button', { name: 'Save name' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() =>
      expect(statusText()).toContain('Renamed Second to Second, for design roles.'),
    );
    expect(rowOf('Second')).toBe('Second, for design rolesPDF · 180 kB');
    await waitFor(() => expect(document.activeElement).toBe(opener));
    expect((await documents(api))[0]?.title).toBe('Second, for design roles');
  });

  it('sends nothing when the name is unchanged, and Cancel keeps it', async () => {
    const api = await renderPage();
    const put = vi.spyOn(api, 'request');
    fireEvent.click(await menuAction('Rename First'));
    let sheet = await screen.findByRole('dialog', { name: 'Rename résumé' });
    fireEvent.click(within(sheet).getByRole('button', { name: 'Save name' }));
    await waitFor(() => expect(statusText()).toContain('First kept its name.'));
    fireEvent.click(await menuAction('Rename First'));
    sheet = await screen.findByRole('dialog', { name: 'Rename résumé' });
    fireEvent.change(within(sheet).getByRole('textbox'), { target: { value: 'Other' } });
    fireEvent.click(within(sheet).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(put.mock.calls.filter(([method]) => method === 'PUT')).toEqual([]);
    expect(rowOf('First')).toBeTruthy();
  });

  it('keeps the sheet open when the name changed elsewhere; saving again uses the typed name', async () => {
    const api = await renderPage();
    const [second] = await documents(api);
    fireEvent.click(await menuAction('Rename Second'));
    const sheet = await screen.findByRole('dialog', { name: 'Rename résumé' });
    await api.request('PUT', `/me/documents/${second?.documentId}`, {
      version: second?.version,
      title: 'Changed elsewhere',
    });
    fireEvent.change(within(sheet).getByRole('textbox'), { target: { value: 'Mine' } });
    fireEvent.click(within(sheet).getByRole('button', { name: 'Save name' }));
    expect(
      await within(sheet).findByText(
        'This résumé changed elsewhere since you opened this. Save again to use your name.',
      ),
    ).toBeTruthy();
    fireEvent.click(within(sheet).getByRole('button', { name: 'Save name' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect((await documents(api))[0]?.title).toBe('Mine');
    await waitFor(() => expect(statusText()).toContain('Renamed Changed elsewhere to Mine.'));
  });

  it('says why a rename failed, inside the sheet', async () => {
    const api = await renderPage();
    const request = api.request.bind(api);
    vi.spyOn(api, 'request').mockImplementation((method, path, body) =>
      method === 'PUT'
        ? Promise.reject(new ApiError('offline', { status: 0 }))
        : request(method, path, body),
    );
    fireEvent.click(await menuAction('Rename First'));
    const sheet = await screen.findByRole('dialog', { name: 'Rename résumé' });
    fireEvent.change(within(sheet).getByRole('textbox'), { target: { value: 'Other' } });
    fireEvent.click(within(sheet).getByRole('button', { name: 'Save name' }));
    expect(
      await within(sheet).findByText('That didn’t save. Check your connection, then try again.'),
    ).toBeTruthy();
    expect(screen.getByRole('dialog')).toBe(sheet);
  });
});

function pdf(name: string, size = 184_320): File {
  const file = new File(['%PDF'], name, { type: 'application/pdf' });
  Object.defineProperty(file, 'size', { value: size });
  return file;
}

/** Puts files in the Library's picker, as choosing them in the browser's dialog does. */
function pick(...files: File[]) {
  const input = document.querySelector<HTMLInputElement>('input[type="file"]');
  if (!input) throw new Error('No file picker on screen');
  Object.defineProperty(input, 'files', { value: files, configurable: true });
  fireEvent.change(input);
}

const adding = () => within(screen.getByRole('list', { name: 'Files you are adding' }));

describe('adding résumés on the Résumés page', { timeout: 30_000 }, () => {
  it('uploads a chosen file with its progress, then follows it in the library until ready', async () => {
    // The server's check on the test's own clock, so a slow run never skips a stage.
    let t = Date.now();
    await renderPage(['First.pdf'], createFakeApi({ delay: 30, checkMs: 100, now: () => t }));
    pick(pdf('Second.pdf'));
    expect(await screen.findByRole('progressbar', { name: 'Uploading Second.pdf' })).toBeTruthy();
    expect(adding().getByText('Uploading · step 1 of 3')).toBeTruthy();
    expect(adding().getByRole('button', { name: 'Cancel Second.pdf' })).toBeTruthy();
    await waitFor(() => expect(statusText()).toContain('Second.pdf is uploaded.'));
    expect(screen.queryByRole('list', { name: 'Files you are adding' })).toBeNull();
    expect(rowOf('Second')).toBe('SecondChecking it for malware · step 2 of 3');
    expect(screen.getByText('2 of 10')).toBeTruthy();
    t += 200;
    await waitFor(() => expect(statusText()).toContain('Second is ready.'));
    expect(rowOf('Second')).toBe('SecondPDF · 180 kB');
  });

  it('takes several files at once', async () => {
    await renderPage([]);
    pick(pdf('One.pdf'), pdf('Two.pdf'));
    await waitFor(() => expect(rows()).toHaveLength(2));
    expect(screen.getByText('2 of 10')).toBeTruthy();
  });

  it('takes dropped files', async () => {
    await renderPage([]);
    fireEvent.drop(screen.getByRole('button', { name: 'Choose files' }).parentElement as Element, {
      dataTransfer: { files: [pdf('Dropped.pdf')], types: ['Files'] },
    });
    await waitFor(() => expect(rows()).toHaveLength(1));
  });

  it('shows why a file can’t be added before sending it; Dismiss clears it', async () => {
    const api = await renderPage([]);
    const request = vi.spyOn(api, 'request');
    pick(pdf('notes.txt'));
    expect(await adding().findByText('Not added')).toBeTruthy();
    expect(adding().getByText(/notes\.txt isn’t a PDF or DOCX file\./)).toBeTruthy();
    expect(adding().queryByRole('button', { name: /Try again/ })).toBeNull();
    expect(request).not.toHaveBeenCalled();
    const dismiss = adding().getByRole('button', { name: 'Dismiss notes.txt' });
    dismiss.focus();
    fireEvent.click(dismiss);
    expect(screen.queryByRole('list', { name: 'Files you are adding' })).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Choose files' }));
    await waitFor(() => expect(statusText()).toContain('notes.txt dismissed.'));
  });

  it('keeps a file whose upload didn’t get through, to send again', async () => {
    const api = createFakeApi({ delay: 0, checkMs: 0 });
    vi.spyOn(api, 'upload').mockRejectedValueOnce(new ApiError('offline'));
    await renderPage([], api);
    pick(pdf('Flaky.pdf'));
    expect(
      await adding().findByText('The upload didn’t finish. Check your connection, then try again.'),
    ).toBeTruthy();
    // The started résumé is forgotten: nothing waits a day for a file that never came.
    await waitFor(async () => expect(await documents(api)).toEqual([]));
    fireEvent.click(adding().getByRole('button', { name: 'Try again Flaky.pdf' }));
    await waitFor(() => expect(rows()).toHaveLength(1));
    expect(screen.queryByRole('list', { name: 'Files you are adding' })).toBeNull();
  });

  it('says what happened to each file in a batch', async () => {
    // Good.pdf's upload never ends, so its "ready" message cannot replace the batch's
    // messages before they are read (it did on a busy machine with a 30 ms fake upload).
    const api = createFakeApi({ delay: 0, checkMs: 0 });
    vi.spyOn(api, 'upload').mockReturnValue(new Promise<void>(() => {}));
    await renderPage([], api);
    pick(pdf('notes.txt'), pdf('Good.pdf'));
    await waitFor(() => expect(statusText()).toContain('notes.txt isn’t a PDF or DOCX file.'));
    expect(statusText()).toContain('Uploading Good.pdf.');
  });

  it('offers no Try again when sending the same file can’t help', async () => {
    const api = createFakeApi({ delay: 0, checkMs: 0 });
    vi.spyOn(api, 'upload').mockRejectedValueOnce(new ApiError('invalid', { status: 403 }));
    await renderPage([], api);
    pick(pdf('Refused.pdf'));
    expect(await adding().findByText('The upload was refused. Try again.')).toBeTruthy();
    expect(adding().queryByRole('button', { name: 'Try again Refused.pdf' })).toBeNull();
    expect(adding().getByRole('button', { name: 'Dismiss Refused.pdf' })).toBeTruthy();
  });

  it('stops an upload on Cancel and keeps nothing', async () => {
    const api = await renderPage([], createFakeApi({ delay: 30, checkMs: 0 }));
    pick(pdf('Stop.pdf'));
    fireEvent.click(await adding().findByRole('button', { name: 'Cancel Stop.pdf' }));
    await waitFor(() => expect(statusText()).toContain('Upload of Stop.pdf cancelled.'));
    expect(screen.queryByRole('list', { name: 'Files you are adding' })).toBeNull();
    await waitFor(async () => expect(await documents(api)).toEqual([]));
  });

  it('adds only what fits in the 10, and says when the library is full', async () => {
    const names = Array.from({ length: 9 }, (_, n) => `Resume ${n}.pdf`);
    const api = await renderPage(names);
    pick(pdf('Tenth.pdf'), pdf('Eleventh.pdf'));
    expect(
      await adding().findByText(
        'There’s no room for Eleventh.pdf. Your deputy keeps up to 10 résumés.',
      ),
    ).toBeTruthy();
    await waitFor(() => expect(statusText()).toContain('Tenth is ready.'));
    // The count follows the library's refetch, which can land a render after the status line.
    expect(await screen.findByText('10 of 10')).toBeTruthy();
    expect(screen.getByText('Your library is full')).toBeTruthy();
    const choose = screen.getByRole('button', { name: 'Choose files' });
    expect(choose.getAttribute('aria-disabled')).toBe('true');
    const opened = vi.spyOn(HTMLInputElement.prototype, 'click');
    fireEvent.click(choose);
    expect(opened).not.toHaveBeenCalled();
    // A file dropped anyway is refused, and the page says why.
    const request = vi.spyOn(api, 'request');
    fireEvent.drop(choose.parentElement as Element, {
      dataTransfer: { files: [pdf('Twelfth.pdf')], types: ['Files'] },
    });
    await waitFor(() =>
      expect(statusText()).toContain('Your library is full. Delete a résumé to add another.'),
    );
    expect(request).not.toHaveBeenCalled();
    request.mockRestore();
    // With room again, the file that didn't fit goes in on Try again.
    fireEvent.click(await menuAction('Delete Resume 0'));
    const sheet = await screen.findByRole('alertdialog');
    fireEvent.click(within(sheet).getByRole('button', { name: 'Delete résumé' }));
    await waitFor(() => expect(screen.getByText('9 of 10')).toBeTruthy());
    fireEvent.click(adding().getByRole('button', { name: 'Try again Eleventh.pdf' }));
    await waitFor(() => expect(screen.getByText('10 of 10')).toBeTruthy());
    expect(rowOf('Eleventh')).toBeTruthy();
  });
});

describe('the Résumés page in the app', () => {
  it('is a place in the menu, at its own address, named in the tab', async () => {
    const auth = createFakeAuth({ delay: 0, signedInAs: 'new@example.com' });
    const api = createFakeApi({ delay: 0, checkMs: 0 });
    await api.request('PUT', '/me/profile', { version: 0, firstName: 'Alex', lastName: 'Morgan' });
    await renderApp(auth, {}, api);
    await screen.findByRole('heading', { level: 1, name: TODAY_TITLE });
    const nav = within(screen.getByRole('navigation', { name: 'Primary' }));
    fireEvent.click(nav.getByRole('link', { name: 'Résumés' }));
    const title = await screen.findByRole('heading', {
      level: 1,
      name: 'The résumés your deputy tailors from.',
    });
    expect(document.activeElement).toBe(title);
    expect(window.location.pathname).toBe('/resumes');
    expect(document.title).toBe('Résumés · JobDeputy');
    expect(nav.getByRole('link', { name: 'Résumés' }).getAttribute('aria-current')).toBe('page');
  });
});

describe('editing a résumé’s sections (#124)', () => {
  const dialogOf = async () => within(await screen.findByRole('dialog', { name: 'Edit First' }));

  it('says to tailor once first while there are no sections to edit', async () => {
    await renderPage(['First.pdf']);
    fireEvent.click(screen.getByRole('button', { name: /^Edit First/ }));
    const dialog = await dialogOf();
    await dialog.findByText(
      'Tailor a résumé once first: that reads this one into sections you can edit here.',
    );
  });

  it('edits the sections, says so, and shows the edit when opened again', async () => {
    const api = createFakeApi({ delay: 0, checkMs: 0, crawlMs: 0 });
    await api.request('POST', '/me/crawls', { url: 'https://boards.greenhouse.io/acme' });
    const { jobs } = await api.request<{ jobs: { companyKey: string }[] }>('GET', '/me/matches');
    await api.request('POST', '/me/tailorings', { companyKey: jobs[0]?.companyKey });
    await renderPage(['First.pdf'], api);
    const edit = screen.getByRole('button', { name: /^Edit First/ });
    fireEvent.click(edit);
    let dialog = await dialogOf();
    const summary = (await dialog.findByRole('textbox', {
      name: 'Summary',
    })) as HTMLTextAreaElement;
    fireEvent.change(summary, { target: { value: 'My base summary, my words.' } });
    fireEvent.click(dialog.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await screen.findByText(
      'Your changes to First are saved. New tailored résumés are made from them.',
    );
    fireEvent.click(edit);
    dialog = await dialogOf();
    expect(
      ((await dialog.findByRole('textbox', { name: 'Summary' })) as HTMLTextAreaElement).value,
    ).toBe('My base summary, my words.');
    // Saved with nothing changed: said so, the dialog stays, nothing is sent.
    fireEvent.click(dialog.getByRole('button', { name: 'Save changes' }));
    await dialog.findByText('Nothing changed, so there’s nothing to save.');
    expect(screen.getByRole('dialog')).toBeTruthy();
  });
});

/** #1022 (the app walk): the page's own parts, under the Library. */
describe('the Résumés page’s parts (#1022)', () => {
  it('lists its parts at the top, each a link to its section', async () => {
    await renderPage(['First.pdf']);
    const parts = within(screen.getByRole('navigation', { name: 'On this page' }));
    expect(
      parts.getAllByRole('link').map((link) => [link.textContent, link.getAttribute('href')]),
    ).toEqual([
      ['Library', '#library'],
      // Once a résumé is in, its readiness check.
      ['Readiness', '#check'],
      ['Drafts', '#drafts'],
      ['Templates', '#designs'],
    ]);
    for (const id of ['library', 'check', 'drafts', 'designs']) {
      expect(document.getElementById(id)).toBeTruthy();
    }
  });

  it('shows the drafts tailored for applications, each opening its application', async () => {
    const api = createFakeApi({ delay: 0, checkMs: 0 });
    const request = api.request.bind(api);
    vi.spyOn(api, 'request').mockImplementation(async (method, path, body) => {
      if (method === 'GET' && path.startsWith('/me/applications?')) {
        return {
          jobs: [
            {
              jobId: 'j1',
              title: 'Staff engineer',
              companyKey: 'greenhouse:globex',
              companyName: 'Globex',
              status: 'interviewing',
              match: { score: 86.4, resumeDocumentId: 'd1' },
              materials: { coverLetterDocumentId: 'c1' },
            },
            // Applied to with no tailored résumé: not a draft.
            { jobId: 'j2', title: 'Engineer', companyKey: 'greenhouse:acme', status: 'applied' },
          ],
        } as never;
      }
      return request(method, path, body);
    });
    await renderPage(['First.pdf'], api);
    const drafts = within(screen.getByRole('region', { name: 'Drafts your deputy prepared' }));
    const list = await drafts.findByRole('list', { name: 'Tailored drafts' });
    const [row] = within(list).getAllByRole('listitem');
    expect(within(list).getAllByRole('listitem')).toHaveLength(1);
    expect(row?.textContent).toContain('Staff engineer');
    expect(row?.textContent).toContain('Tailored résumé');
    expect(row?.textContent).toContain('Cover letter');
    expect(row?.textContent).toContain('86% match');
    fireEvent.click(
      within(row as HTMLElement).getByRole('button', { name: 'Open Staff engineer at Globex' }),
    );
    expect(window.location.pathname).toMatch(/^\/applications\b/);
  });

  it('says plainly when there are no drafts yet', async () => {
    await renderPage(['First.pdf']);
    const drafts = within(screen.getByRole('region', { name: 'Drafts your deputy prepared' }));
    expect(await drafts.findByText('No drafts yet')).toBeTruthy();
  });

  it('previews the six designs, one at a time, and promises nothing it doesn’t keep yet', async () => {
    await renderPage(['First.pdf']);
    const designs = within(screen.getByRole('region', { name: 'How your drafts look' }));
    const items = within(designs.getByRole('list', { name: 'Résumé designs' })).getAllByRole(
      'listitem',
    );
    expect(items).toHaveLength(6);
    const buttons = designs.getAllByRole('button', { name: /^Preview(ing)? / });
    expect(buttons).toHaveLength(6);
    const pressed = () => buttons.filter((each) => each.getAttribute('aria-pressed') === 'true');
    expect(pressed().map((each) => each.textContent)).toEqual(['✓Previewing Proven']);
    // The review: the choice isn't saved yet, so the page says so.
    expect(designs.getByText(/^Coming soon: your drafts in the design you choose\./)).toBeTruthy();
    const other = buttons[1] as HTMLElement;
    const name = (other.textContent ?? '').replace(/^Preview /, '');
    other.focus();
    fireEvent.click(other);
    await waitFor(() => expect(statusText()).toContain(`${name} chosen for this preview.`));
    expect(pressed()).toEqual([other]);
    // The button stays, so the focus does too.
    expect(document.activeElement).toBe(other);
  });

  it('puts Add another résumé after the list, on screen and in the reading order (the review)', async () => {
    await renderPage(['First.pdf']);
    const list = screen.getByRole('list', { name: 'Your résumés' });
    const add = screen.getByText('Add another résumé');
    expect(list.compareDocumentPosition(add) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('gives the sheet the focus when Delete is chosen from the ⋯ menu (the review)', async () => {
    await renderPage(['First.pdf']);
    fireEvent.click(await menuAction('Delete First'));
    const sheet = await screen.findByRole('alertdialog', { name: 'Delete First?' });
    await waitFor(() => expect(sheet.contains(document.activeElement)).toBe(true));
    // And keeps it: the closing menu doesn't take it back to the ⋯ behind the sheet.
    await act(() => new Promise((done) => setTimeout(done, 50)));
    expect(sheet.contains(document.activeElement)).toBe(true);
  });
});

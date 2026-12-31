import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ownUploads } from '../src/components/resumes/own-upload.ts';
import { ResumesPage } from '../src/components/resumes/resumes-page.tsx';
import { ApiError } from '../src/lib/api/client.ts';
import type { Document, StartedUpload } from '../src/lib/api/documents.ts';
import { createFakeApi, FAKE_DOWNLOAD_URL } from '../src/lib/api/fake.ts';
import { ApiContext } from '../src/lib/api/index.ts';
import { createFakeAuth } from '../src/lib/auth/fake.ts';
import { saveFile } from '../src/lib/save-file.ts';
import { DASHBOARD_TITLE, renderApp } from './render-app.tsx';

vi.mock('../src/lib/save-file.ts', () => ({ saveFile: vi.fn() }));

afterEach(() => {
  cleanup();
  vi.mocked(saveFile).mockClear();
  window.history.replaceState(null, '', '/');
  localStorage.clear();
  sessionStorage.clear();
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
  if ((await documents(api)).length > 0) await screen.findByRole('table', { name: 'Your résumés' });
  else await screen.findByText('No résumés yet');
  return Object.assign(api, { queries });
}

/** The rows (also while a sheet hides the page from assistive tech). */
const rowItems = () =>
  within(screen.getByRole('table', { name: 'Your résumés', hidden: true }))
    .getAllByRole('row', { hidden: true })
    .filter((row) => row.hasAttribute('data-document'));

/** The rows' names and what stands under them, without the page drawing. */
const rows = () =>
  rowItems().map((row) => {
    const copy = within(row)
      .getByRole('rowheader', { hidden: true })
      .cloneNode(true) as HTMLElement;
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
    await screen.findByRole('table', { name: 'Your résumés' });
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
    await screen.findByRole('heading', { level: 1, name: DASHBOARD_TITLE });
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
    // #1267: said before saving, where it is seen: what was sent never changes.
    expect(
      dialog.getByText(
        /^Your changes go into new tailored résumés\. The ones already made or sent stay as they are/,
      ),
    ).toBeTruthy();
    const summary = (await dialog.findByRole('textbox', {
      name: 'Summary',
    })) as HTMLTextAreaElement;
    fireEvent.change(summary, { target: { value: 'My base summary, my words.' } });
    fireEvent.click(dialog.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await screen.findByText(
      'Your changes to First are saved. New tailored résumés are made from them. The ones already made stay as they are.',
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

describe('why the person’s own words (#1267)', () => {
  const TITLE = 'Your own words make a better résumé';
  const card = async () => within(await screen.findByRole('region', { name: TITLE }));
  const pick = (name: string, selector = 'input[data-own-resume]') => {
    const file = new File(['%PDF'], name, { type: 'application/pdf' });
    fireEvent.change(document.querySelector(selector) as HTMLInputElement, {
      target: { files: [file] },
    });
  };
  const defaultOf = async (api: FakeApi) =>
    (await documents(api)).find((each) => each.isDefault)?.title;
  /** A default résumé read into jobs, as the worker does soon after an upload. */
  async function renderRead() {
    const api = createFakeApi({ delay: 0, checkMs: 0 });
    await upload(api, 'First.pdf');
    await api.request('GET', '/me/profile/suggestions');
    return renderPage([], api);
  }

  it('opens the questions on the latest job, and goes once something is written', async () => {
    await renderRead();
    fireEvent.click((await card()).getByRole('button', { name: 'Write about my latest job' }));
    const dialog = within(await screen.findByRole('dialog'));
    expect(dialog.getByText('Senior Software Engineer')).toBeTruthy();
    fireEvent.change(dialog.getByLabelText('What did you do, day to day?'), {
      target: { value: 'Kept the parcel tracking up.' },
    });
    fireEvent.click(dialog.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(screen.queryByText(TITLE)).toBeNull());
  });

  it('stays away after Not now, and leaves the jobs to write about', async () => {
    const api = await renderRead();
    fireEvent.click((await card()).getByRole('button', { name: 'Not now' }));
    expect(screen.queryByText(TITLE)).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'Library' }));
    cleanup();
    await renderPage([], api);
    await screen.findByRole('button', { name: /^Write it about Senior Software Engineer/ });
    expect(screen.queryByText(TITLE)).toBeNull();
  });

  it('makes a résumé they wrote the default once it is ready, and no other upload', async () => {
    const api = await renderRead();
    await card();
    pick('Other.pdf', 'input[type="file"]:not([data-own-resume])');
    await waitFor(() => expect(rowOf('Other')).toBeTruthy());
    expect(await defaultOf(api)).toBe('First');
    const button = (await card()).getByRole('button', { name: 'Upload my best résumé' });
    button.focus();
    pick('Mine.pdf');
    await waitFor(async () => expect(await defaultOf(api)).toBe('Mine'));
    await waitFor(() => expect(screen.queryByText(TITLE)).toBeNull());
    // The focus was on the card's button, which went with it.
    expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'Library' }));
    await waitFor(() => expect(statusText()).toContain('Mine is your default'));
  });

  it('keeps the old default and the card when the change fails', async () => {
    const api = await renderRead();
    await card();
    const request = api.request.bind(api);
    vi.spyOn(api, 'request').mockImplementation((method, path, body) => {
      if (method === 'PUT') throw new ApiError('server', { status: 500 });
      return request(method, path, body);
    });
    pick('Mine.pdf');
    await waitFor(() => expect(rowOf('Mine')).toContain('That didn’t change your default'));
    expect(await defaultOf(api)).toBe('First');
    expect(screen.getByText(TITLE)).toBeTruthy();
    expect(localStorage.length).toBe(0);
  });

  it('never makes a file with no words to read the default', async () => {
    const api = await renderRead();
    await card();
    const request = api.request.bind(api);
    vi.spyOn(api, 'request').mockImplementation(async (method, path, body) => {
      const answer = await request<{ documents?: Document[] }>(method, path, body);
      for (const each of answer?.documents ?? []) {
        if (each.title === 'Scan' && each.status === 'ready') each.text = { noText: true };
      }
      return answer as never;
    });
    pick('Scan.pdf');
    await waitFor(() => expect(rowOf('Scan')).toContain('no words your deputy can read'));
    expect(await defaultOf(api)).toBe('First');
  });

  it('makes it the default on coming back, when the page was left before it was ready', async () => {
    const api = createFakeApi({ delay: 0, checkMs: 0 });
    await upload(api, 'First.pdf');
    const { documentId } = await upload(api, 'Mine.pdf');
    sessionStorage.setItem('jobdeputy.own-uploads', JSON.stringify([documentId]));
    await renderPage([], api);
    await waitFor(async () => expect(await defaultOf(api)).toBe('Mine'));
  });

  it('waits for all of them, then takes the latest that can be read', () => {
    const file = (documentId: string, status: Document['status'], noText = false) =>
      ({ documentId, status, text: { noText } }) as Document;
    const ids = ['a', 'b', 'gone'];
    const waiting = ownUploads(ids, [file('a', 'ready'), file('b', 'processing')]);
    expect([waiting.next, waiting.checking?.documentId]).toEqual([undefined, 'b']);
    const next = (...list: Document[]) => ownUploads(ids, list).next?.documentId;
    expect(next(file('a', 'ready'), file('b', 'ready'))).toBe('b');
    expect(next(file('a', 'ready'), file('b', 'rejected'))).toBe('a');
    expect(next(file('a', 'ready'), file('b', 'ready', true))).toBe('a');
    expect(next(file('x', 'ready'))).toBeUndefined();
  });

  it('takes no upload with a full library, and says why', async () => {
    const api = createFakeApi({ delay: 0, checkMs: 0 });
    await upload(api, 'First.pdf');
    await api.request('GET', '/me/profile/suggestions');
    await renderPage(
      Array.from({ length: 9 }, (_, i) => `More-${i}.pdf`),
      api,
    );
    const why = await card();
    expect(why.getByText(/^Your library is full/)).toBeTruthy();
    const button = why.getByRole('button', { name: 'Upload my best résumé' });
    expect(button.getAttribute('aria-disabled')).toBe('true');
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
      // Once a résumé is in, what the person says about its jobs, and its readiness check.
      ['Your own words', '#own-words'],
      ['Readiness', '#check'],
      ['Templates', '#designs'],
    ]);
    for (const id of ['library', 'own-words', 'check', 'designs']) {
      expect(document.getElementById(id)).toBeTruthy();
    }
  });

  it('lists the six designs by name, and draws a page only once its name is pressed (#1267)', async () => {
    await renderPage(['First.pdf']);
    const designs = within(screen.getByRole('region', { name: 'How your drafts look' }));
    const names = within(designs.getByRole('list', { name: 'Résumé designs' })).getAllByRole(
      'button',
    );
    expect(names).toHaveLength(6);
    // The choice isn't saved yet, and the drafts' files are in none of the six (the worker's
    // render-pdf.ts has a layout of its own), so the page says so and marks none as used.
    expect(
      designs.getByText(
        /^Coming soon: your drafts in the design you choose\. Until then they all use one plain layout\./,
      ),
    ).toBeTruthy();
    expect(designs.queryByText('Used now')).toBeNull();
    expect(document.querySelectorAll('.resume-sheet')).toHaveLength(0);

    const executive = designs.getByRole('button', { name: /^Executive/ });
    fireEvent.click(executive);
    const sheet = await screen.findByRole('dialog', { name: 'Executive' });
    expect(within(sheet).getByText('ATS check 100')).toBeTruthy();
    const pages = document.querySelectorAll('.resume-sheet');
    expect([...pages].map((each) => each.getAttribute('data-design'))).toEqual(['executive']);

    fireEvent.click(within(sheet).getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(document.activeElement).toBe(executive);
  });

  it('puts Add another résumé after the list, on screen and in the reading order (the review)', async () => {
    await renderPage(['First.pdf']);
    const list = screen.getByRole('table', { name: 'Your résumés' });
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

/** #1267: the person's own résumés and the ones tailored for companies, in one table. */
describe('the table of every résumé (#1267)', () => {
  const job = (id: string, title: string, company: string, more: object = {}) => ({
    jobId: id,
    title,
    companyKey: `greenhouse:${company.toLowerCase()}`,
    companyName: company,
    status: 'applied',
    appliedAt: '2025-03-04T15:00:00.000Z',
    match: { score: 86.4, base: 60, resumeDocumentId: `d-${company}` },
    ...more,
  });
  const GLOBEX = [
    job('j1', 'Staff engineer', 'Globex', {
      status: 'interviewing',
      materials: { coverLetterDocumentId: 'c1' },
    }),
    job('j2', 'Data engineer', 'Globex', {
      appliedAt: '2025-02-01T15:00:00.000Z',
      match: { score: null, base: null, resumeDocumentId: 'd-Globex' },
    }),
  ];
  // Applied to with no tailored résumé: no row.
  const PLAIN = job('j3', 'Engineer', 'Acme', { match: undefined });

  /** The fake API, its Applications answered by `answer` (given the cursor asked for). */
  function withApplications(
    answer: (cursor: string | null) => unknown,
    latest: () => unknown = () => ({ tailorings: [], total: 0 }),
    matches: () => unknown = () => ({ jobs: [], truncated: false }),
  ) {
    const api = createFakeApi({ delay: 0, checkMs: 0 });
    const request = api.request.bind(api);
    vi.spyOn(api, 'request').mockImplementation(async (method, path, body) => {
      if (method === 'GET' && path.startsWith('/me/applications?')) {
        return answer(new URLSearchParams(path.split('?')[1]).get('cursor')) as never;
      }
      if (path === '/me/tailorings?latest=company') return latest() as never;
      if (path === '/me/matches') return matches() as never;
      return request(method, path, body);
    });
    return api;
  }
  const table = () => within(screen.getByRole('table', { name: 'Your résumés' }));
  const names = () =>
    table()
      .getAllByRole('rowheader')
      .map((each) => each.textContent);
  const show = (name: string) => screen.getByRole('button', { name });

  it('has one row a company, after the person’s own, with each job a link to its application', async () => {
    await renderPage(
      ['First.pdf'],
      withApplications(() => ({ jobs: [...GLOBEX, PLAIN] })),
    );
    const company = (await table().findByRole('rowheader', { name: /^Globex/ })).closest('tr');
    expect(names()).toHaveLength(2);
    expect(names()[0]).toContain('First');
    const row = within(company as HTMLElement);
    expect(row.getAllByRole('link').map((link) => link.textContent)).toEqual([
      'Staff engineer',
      'Data engineer',
    ]);
    expect(row.getByText('86% match · Interviewing · Cover letter')).toBeTruthy();
    // No score that counts: none is made up.
    expect(row.getByText('Applied')).toBeTruthy();
    // The newest of its jobs, with the year when it isn't this one.
    expect(row.getByText('Applied Mar 4, 2025')).toBeTruthy();
    fireEvent.click(row.getByRole('link', { name: 'Data engineer' }));
    expect(window.location.pathname).toBe('/applications/j2');
  });

  const tailored = (companyKey: string, companyName: string, tailoredScore: number | null) => ({
    documentId: `t-${companyKey}`,
    companyKey,
    companyName,
    jobIds: ['best', 'next'],
    status: 'ready',
    scores: [
      { jobId: 'next', base: 40, tailored: 81 },
      { jobId: 'best', base: 50, tailored: tailoredScore },
    ],
    createdAt: '2025-03-01T10:00:00.000Z',
  });

  it('has a company’s résumé as soon as it is tailored, once, with the way to its job', async () => {
    const globex = GLOBEX[0] as (typeof GLOBEX)[number];
    const latest = [
      tailored('greenhouse:umbrella', 'Umbrella', 88),
      tailored(globex.companyKey, 'Globex', 86),
    ];
    await renderPage(
      ['First.pdf'],
      withApplications(
        () => ({ jobs: GLOBEX }),
        () => ({ tailorings: latest, total: 2 }),
        // The best one has closed since.
        () => ({ jobs: [job('next', 'Site engineer', 'Umbrella')], truncated: false }),
      ),
    );
    await screen.findByText('3 résumés: 1 you added, 2 for companies.');
    // Globex was applied to: its applications' row, not a second one.
    expect(names().slice(1)).toEqual(['UmbrellaTailored résumé', 'GlobexTailored résumé']);
    const row = within(
      table()
        .getByRole('rowheader', { name: /^Umbrella/ })
        .closest('tr') as HTMLElement,
    );
    expect(await row.findByText('81% match')).toBeTruthy();
    expect(row.getByText('Tailored Mar 1, 2025')).toBeTruthy();
    expect(row.getAllByRole('link')).toHaveLength(1);
    fireEvent.click(row.getByRole('link', { name: 'Site engineer' }));
    expect(window.location.pathname).toBe('/matches/next');
  });

  it('says when none of its jobs is listed now, and names a skills-only score as one', async () => {
    const skills = tailored('greenhouse:initech', 'Initech', 90);
    for (const score of skills.scores) Object.assign(score, { keywordSource: 'word_list' });
    await renderPage(
      ['First.pdf'],
      withApplications(
        () => ({ jobs: [] }),
        () => ({
          tailorings: [
            { ...tailored('greenhouse:umbrella', 'Umbrella', 88), jobIds: ['closed'] },
            skills,
          ],
          total: 3,
        }),
        () => ({ jobs: [job('best', 'Analyst', 'Initech')], truncated: false }),
      ),
    );
    expect(await screen.findByText('Its jobs aren’t in Jobs for you now.')).toBeTruthy();
    expect(await screen.findByText('Skills match: 90%')).toBeTruthy();
    expect(screen.queryByText('90% match')).toBeNull();
    expect(screen.getByText('Only the newest 2 companies are shown here.')).toBeTruthy();
  });

  it('never shows a company applied to as only tailored: not while read, failed, or unscored', async () => {
    let down = true;
    const sent = job('j7', 'Engineer', 'Umbrella', { match: undefined, appliedResumeId: 'r1' });
    const api = withApplications(
      () => {
        if (down) throw new ApiError('server');
        return { jobs: [sent] };
      },
      () => ({ tailorings: [tailored(sent.companyKey, 'Umbrella', 88)], total: 1 }),
    );
    await renderPage(['First.pdf'], api);
    await screen.findByRole('alert');
    expect(names()).toHaveLength(1);
    down = false;
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await table().findByRole('rowheader', { name: /^Umbrella/ });
    expect(screen.queryByText(/^Tailored Mar/)).toBeNull();
    expect(table().getByRole('link', { name: 'Engineer' }).getAttribute('href')).toBe(
      '/applications/j7',
    );
  });

  it('says so when the list read again on coming back doesn’t load', async () => {
    let down = false;
    const api = withApplications(
      () => ({ jobs: GLOBEX }),
      () => {
        if (down) throw new ApiError('server');
        return { tailorings: [], total: 0 };
      },
    );
    const { queries } = await renderPage(['First.pdf'], api);
    await screen.findByText('2 résumés: 1 you added, 1 for companies.');
    down = true;
    await act(() => queries.refetchQueries({ queryKey: ['latest-tailorings'] }));
    expect((await screen.findByRole('alert')).textContent).toBe(
      'Some résumés for companies didn’t load.',
    );
    expect(screen.queryByText(/^\d+ résumés:/)).toBeNull();
  });

  it('keeps the applied ones when the tailored ones don’t load, says so, and tries again', async () => {
    let down = true;
    const api = withApplications(
      () => ({ jobs: GLOBEX }),
      () => {
        if (down) throw new ApiError('server');
        return { tailorings: [tailored('greenhouse:umbrella', 'Umbrella', null)], total: 1 };
      },
    );
    await renderPage(['First.pdf'], api);
    expect((await screen.findByRole('alert')).textContent).toBe(
      'Some résumés for companies didn’t load.',
    );
    expect(table().getByRole('rowheader', { name: /^Globex/ })).toBeTruthy();
    expect(screen.queryByText(/^\d+ résumés:/)).toBeNull();
    down = false;
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await table().findByRole('rowheader', { name: /^Umbrella/ })).toBeTruthy();
    // No score that counts: none is made up.
    expect(screen.queryByText(/^null|NaN/)).toBeNull();
  });

  it('says how many there are, and shows all, only the person’s own, or only the companies’', async () => {
    await renderPage(
      undefined,
      withApplications(() => ({ jobs: GLOBEX })),
    );
    expect(await screen.findByText('3 résumés: 2 you added, 1 for companies.')).toBeTruthy();
    expect(show('All 3').getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(show('Yours 2'));
    expect(names()).toHaveLength(2);
    expect(table().queryByText('Globex')).toBeNull();
    fireEvent.click(show('For companies 1'));
    expect(names()).toEqual(['GlobexTailored résumé']);
    expect(show('For companies 1').getAttribute('aria-pressed')).toBe('true');
  });

  it('shows a file just added, even while only the companies’ were shown', async () => {
    await renderPage(
      ['First.pdf'],
      withApplications(() => ({ jobs: GLOBEX })),
    );
    fireEvent.click(await screen.findByRole('button', { name: 'For companies 1' }));
    const file = new File(['%PDF'], 'New.pdf', { type: 'application/pdf' });
    fireEvent.change(document.querySelector('input[type="file"]') as HTMLInputElement, {
      target: { files: [file] },
    });
    expect(await table().findByRole('rowheader', { name: /^New/ })).toBeTruthy();
    expect(show('All 3').getAttribute('aria-pressed')).toBe('true');
  });

  it('says which of the person’s own is used, and offers no choice while there is one kind', async () => {
    await renderPage();
    const used = rowItems().map((row) => within(row).getAllByRole('cell')[0]?.textContent);
    expect(used).toEqual(['Every company', 'Not in use']);
    await waitFor(() => expect(screen.queryByText('Loading the résumés for companies')).toBeNull());
    expect(screen.queryByRole('button', { name: /^For companies/ })).toBeNull();
    expect(screen.getByText('One is your default. Keep up to 10.')).toBeTruthy();
  });

  it('keeps the companies’ résumés when the person has deleted every one of their own', async () => {
    await renderPage(
      [],
      withApplications(() => ({ jobs: GLOBEX })),
    );
    expect(await screen.findByRole('rowheader', { name: /^Globex/ })).toBeTruthy();
    expect(screen.getByText('No résumés yet')).toBeTruthy();
  });

  it('says when the companies’ didn’t load, even with none of the person’s own (the review)', async () => {
    let down = true;
    const api = withApplications(() => {
      if (down) throw new ApiError('server');
      return { jobs: GLOBEX };
    });
    await renderPage([], api);
    expect((await screen.findByRole('alert')).textContent).toBe(
      'The résumés for companies didn’t load.',
    );
    down = false;
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('rowheader', { name: /^Globex/ })).toBeTruthy();
  });

  it('names a company the board gave no name for in words, not by its key (the review)', async () => {
    const unnamed = job('j5', 'Engineer', 'Acme-Robotics', { companyName: undefined });
    await renderPage(
      ['First.pdf'],
      withApplications(() => ({ jobs: [unnamed] })),
    );
    expect(await table().findByRole('rowheader', { name: /^Acme Robotics/ })).toBeTruthy();
  });

  it('keeps Yours chosen when a file is added (the review)', async () => {
    await renderPage(
      ['First.pdf'],
      withApplications(() => ({ jobs: GLOBEX })),
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Yours 1' }));
    const file = new File(['%PDF'], 'New.pdf', { type: 'application/pdf' });
    fireEvent.change(document.querySelector('input[type="file"]') as HTMLInputElement, {
      target: { files: [file] },
    });
    expect(await table().findByRole('rowheader', { name: /^New/ })).toBeTruthy();
    expect(show('Yours 2').getAttribute('aria-pressed')).toBe('true');
  });

  it('shows six companies at first, then all', async () => {
    const many = Array.from({ length: 8 }, (_, n) => job(`m${n}`, 'Engineer', `Company${n}`));
    await renderPage(
      ['First.pdf'],
      withApplications(() => ({ jobs: many })),
    );
    const more = await screen.findByRole('button', { name: 'Show all 8 companies' });
    expect(names()).toHaveLength(7);
    fireEvent.click(more);
    expect(names()).toHaveLength(9);
    expect(screen.getByRole('button', { name: 'Show fewer companies' })).toBeTruthy();
  });

  it('still lists the person’s own when the companies’ don’t load, and tries again', async () => {
    let down = true;
    const api = withApplications(() => {
      if (down) throw new ApiError('server');
      return { jobs: GLOBEX };
    });
    await renderPage(['First.pdf'], api);
    expect((await screen.findByRole('alert')).textContent).toBe(
      'The résumés for companies didn’t load.',
    );
    expect(names()).toHaveLength(1);
    down = false;
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await table().findByRole('rowheader', { name: /^Globex/ })).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('counts nothing until every application is read, and says when the rest didn’t load', async () => {
    let down = true;
    const api = withApplications((cursor) => {
      if (!cursor) return { jobs: GLOBEX, nextCursor: 'next' };
      if (down) throw new ApiError('server');
      return { jobs: [job('j9', 'Engineer', 'Initech')] };
    });
    await renderPage(['First.pdf'], api);
    expect((await screen.findByRole('alert')).textContent).toBe(
      'Some résumés for companies didn’t load.',
    );
    expect(screen.queryByText(/^\d+ résumés:/)).toBeNull();
    // Nor on the choices (the review): only the person's own are all known.
    for (const name of ['All', 'Yours 1', 'For companies']) expect(show(name)).toBeTruthy();
    down = false;
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('3 résumés: 1 you added, 2 for companies.')).toBeTruthy();
  });
});

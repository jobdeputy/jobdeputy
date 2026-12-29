import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  addCompany,
  companiesText,
  companiesToSave,
  companyLines,
} from '../src/components/profile/companies.ts';
import { SearchSection } from '../src/components/profile/search-section.tsx';
import { copy } from '../src/copy/index.ts';
import { createFakeApi } from '../src/lib/api/fake.ts';
import { ApiContext } from '../src/lib/api/index.ts';

// #1036: More filters, in Profile's Your search.

afterEach(cleanup);

const text = copy.profilePage.search;
const PATH = '/me/preferences/search';
type Saved = Record<string, unknown> & { version: number };

const SAVED = { seniority: ['senior'], workplace: ['remote'], sponsorsOnly: true };

/** The form open, over what is saved; `puts` are the saves sent from it. */
async function open(settings: Record<string, unknown> = {}) {
  const api = createFakeApi({ delay: 0 });
  await api.request('PUT', PATH, { version: 0, ...SAVED, ...settings });
  const request = vi.spyOn(api, 'request');
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ApiContext.Provider value={api}>
        <SearchSection profile={{ version: 0 }} say={() => undefined} />
      </ApiContext.Provider>
    </QueryClientProvider>,
  );
  const edit = await screen.findByRole('button', { name: 'Edit More filters', hidden: true });
  fireEvent.click(edit);
  return {
    api,
    saved: () => api.request<Saved>('GET', PATH),
    puts: () => request.mock.calls.filter(([method]) => method === 'PUT').map(([, , body]) => body),
  };
}

const hidden = { hidden: true };
const company = () => screen.getByLabelText<HTMLInputElement>('Leave out companies');
const type = (value: string) => fireEvent.change(company(), { target: { value } });
const press = (name: string) => fireEvent.click(screen.getByRole('button', { name, ...hidden }));
const listed = () =>
  within(screen.queryByRole('list', { name: 'Companies left out', ...hidden }) ?? document.body)
    .queryAllByRole('listitem', hidden)
    .map((item) => item.querySelector('span')?.textContent);
/** The company field's reason, as a screen reader is given it. */
const reason = () => {
  expect(company().getAttribute('aria-invalid')).toBe('true');
  return (company().getAttribute('aria-describedby') ?? '')
    .split(' ')
    .map((id) => document.getElementById(id)?.textContent)
    .join(' ');
};
const add = (name: string) => {
  type(name);
  press('Add company');
};
const save = () => press('Save');
/** The form has closed: it saved. */
const closed = () =>
  waitFor(() => expect(screen.queryByLabelText('Leave out companies')).toBeNull());

describe('the companies to leave out', () => {
  it('are added by the button or Enter, listed, said, and removed', async () => {
    const { saved } = await open();
    add('Example Corp');
    expect(company().value).toBe('');
    expect(document.activeElement).toBe(company());
    await screen.findByText('Example Corp added.');
    type('  Contoso ');
    fireEvent.keyDown(company(), { key: 'Enter' });
    add('Litware');
    expect(listed()).toEqual(['Example Corp', 'Contoso', 'Litware']);
    // Only × shows; the name says which company it is for.
    expect(screen.getByRole('button', { name: 'Remove Contoso' }).textContent).toBe('×');
    press('Remove Contoso');
    expect(listed()).toEqual(['Example Corp', 'Litware']);
    // The focus goes on to the next one's button.
    expect(document.activeElement?.getAttribute('aria-label')).toBe('Remove Litware');
    await screen.findByText('Contoso removed.');
    press('Remove Litware');
    expect(document.activeElement?.getAttribute('aria-label')).toBe('Remove Example Corp');
    press('Remove Example Corp');
    expect(document.activeElement).toBe(company());
    add('Fabrikam');
    save();
    await closed();
    expect((await saved()).excludeCompanies).toEqual(['Fabrikam']);
  });

  it('are each there once, whatever the case', async () => {
    await open({ excludeCompanies: ['Example Corp'] });
    add('example CORP');
    expect(listed()).toEqual(['Example Corp']);
    expect(reason()).toContain('example CORP is already in your list.');
    // Typed on, the reason goes.
    type('example CORP 2');
    expect(company().getAttribute('aria-invalid')).toBeNull();
  });

  it('are at most 50, said beside the field, and one removed makes room', async () => {
    const names = Array.from({ length: 50 }, (_, at) => `Example ${at + 1}`);
    const { puts } = await open({ excludeCompanies: names });
    add('One More');
    expect(reason()).toContain('You can leave out up to 50 companies. Remove one to add another.');
    expect(listed()).toHaveLength(50);
    // Saved with it still typed: refused with the same reason, nothing sent.
    save();
    expect(reason()).toContain('You can leave out up to 50 companies.');
    expect(puts()).toEqual([]);
    press('Remove Example 7');
    expect(company().getAttribute('aria-invalid')).toBeNull();
    press('Add company');
    expect(listed()).toHaveLength(50);
  });

  it('have at most 100 characters', async () => {
    const { puts } = await open();
    add('x'.repeat(101));
    expect(reason()).toContain('Use at most 100 characters.');
    expect(listed()).toEqual([]);
    save();
    expect(reason()).toContain('Use at most 100 characters.');
    expect(puts()).toEqual([]);
    add('x'.repeat(100));
    expect(listed()).toEqual(['x'.repeat(100)]);
  });

  it('need a name to add', async () => {
    await open();
    press('Add company');
    expect(reason()).toContain('Type a company’s name first.');
  });

  it('take one typed and not added when saved', async () => {
    const { saved } = await open({ excludeCompanies: ['Contoso'] });
    type('Litware');
    save();
    await closed();
    expect((await saved()).excludeCompanies).toEqual(['Contoso', 'Litware']);
  });

  it('as one field: a name a line, then what is typed', () => {
    expect(companyLines(companiesText(['A', 'B'], 'c '))).toEqual({
      names: ['A', 'B'],
      draft: 'c ',
    });
    expect(companyLines('')).toEqual({ names: [], draft: '' });
    expect(companiesText(['Two\nlines'])).toBe('Two lines\n');
    expect(companiesToSave('A\nB\n a')).toEqual(['A', 'B']);
    expect(addCompany(['A'], '  ')).toEqual(['A']);
  });
});

describe('the other filters, and the save', () => {
  it.each([
    ['day', 'In the last day'],
    ['three_days', 'In the last 3 days'],
    ['week', 'In the last week'],
    ['month', 'In the last month'],
  ])('posted within: %s', async (value, label) => {
    const { saved } = await open();
    const posted = screen.getByLabelText<HTMLSelectElement>('Posted');
    expect(posted.value).toBe('');
    expect(within(posted).getByRole('option', { name: 'Any time', ...hidden })).toBeTruthy();
    expect(within(posted).getByRole('option', { name: label, ...hidden })).toBeTruthy();
    fireEvent.change(posted, { target: { value } });
    save();
    await closed();
    expect((await saved()).postedWithin).toBe(value);
    expect(screen.getByText(label)).toBeTruthy();
  });

  it('sends what changed, and the rest as it was', async () => {
    const { puts } = await open();
    fireEvent.click(screen.getByLabelText('Only jobs that state pay'));
    save();
    await closed();
    const [body] = puts() as Saved[];
    expect(puts()).toHaveLength(1);
    expect(body).toMatchObject({ ...SAVED, version: 1, payStatedOnly: true });
    expect(body).not.toHaveProperty('excludeCompanies');
    expect(body).not.toHaveProperty('postedWithin');
  });

  it('turned off, each is no longer saved', async () => {
    const { saved } = await open({
      excludeCompanies: ['Contoso'],
      postedWithin: 'week',
      payStatedOnly: true,
      excludeKeywords: ['crypto'],
    });
    press('Remove Contoso');
    fireEvent.change(screen.getByLabelText('Posted'), { target: { value: '' } });
    fireEvent.click(screen.getByLabelText('Only jobs that state pay'));
    fireEvent.change(screen.getByLabelText('Leave out jobs that mention'), {
      target: { value: '' },
    });
    save();
    await closed();
    const now = await saved();
    expect(now).toMatchObject({ ...SAVED, version: 2, excludeKeywords: [] });
    for (const key of ['excludeCompanies', 'postedWithin', 'payStatedOnly']) {
      expect(now).not.toHaveProperty(key);
    }
  });

  it('is in sight with nothing set, and says what it is for', async () => {
    await open();
    press('Cancel');
    const group = document.querySelector<HTMLElement>('#search-more');
    expect(group?.hidden).toBe(false);
    // #1241: the Profile page shows each filter, Off until one is on.
    expect(group?.textContent).toContain(text.leaveOut.off);
  });

  it('says what each does and does not do', async () => {
    await open();
    expect(company().getAttribute('aria-describedby')).toBeTruthy();
    for (const words of [
      text.leaveOut.companiesHint,
      text.leaveOut.postedHint,
      text.leaveOut.payHint,
      text.leaveOut.applies,
    ]) {
      expect(screen.getByText(words)).toBeTruthy();
    }
  });

  it('saved elsewhere meanwhile: another setting keeps what was set here, and Save works again', async () => {
    const { api, saved } = await open();
    await api.request('PUT', PATH, { version: 1, ...SAVED, workplace: ['hybrid'] });
    add('Contoso');
    save();
    await screen.findByText(text.savedMeanwhile);
    expect(listed()).toEqual(['Contoso']);
    save();
    await closed();
    expect(await saved()).toMatchObject({
      version: 3,
      workplace: ['hybrid'],
      excludeCompanies: ['Contoso'],
    });
  });

  it('saved elsewhere meanwhile: these filters show as they are now, not overwritten', async () => {
    const { api, saved } = await open();
    await api.request('PUT', PATH, { version: 1, ...SAVED, excludeCompanies: ['Litware'] });
    add('Contoso');
    save();
    await screen.findByText(text.changedElsewhere);
    expect(listed()).toEqual(['Litware']);
    expect((await saved()).excludeCompanies).toEqual(['Litware']);
  });
});

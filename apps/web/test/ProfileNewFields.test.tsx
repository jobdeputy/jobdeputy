import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { ProfilePage } from '../src/components/profile/profile-page.tsx';
import { workAnswered, workCountriesOf } from '../src/components/profile/work-countries.ts';
import { copy } from '../src/copy/index.ts';
import { createFakeApi } from '../src/lib/api/fake.ts';
import { ApiContext } from '../src/lib/api/index.ts';
import { type Profile, useProfile } from '../src/lib/api/profile.ts';
import { factText } from './fact-text.ts';

// #1241: what the Profile page can now hold that it couldn't before: places to search in, a
// postal code, a time zone, a summary, languages, and the work questions of each country searched
// in (US, UK, India). Synthetic data only.

afterEach(() => {
  cleanup();
  window.history.replaceState(null, '', '/');
});

type Api = ReturnType<typeof createFakeApi>;
const text = copy.profilePage;

function Page() {
  const profile = useProfile();
  return profile.data ? <ProfilePage profile={profile.data} /> : null;
}

async function show({
  profile = {},
  search,
}: {
  profile?: Record<string, unknown>;
  search?: Record<string, unknown>;
} = {}): Promise<Api> {
  const api = createFakeApi({ delay: 0 });
  await api.request('PUT', '/me/profile', {
    version: 0,
    firstName: 'Sam',
    lastName: 'Example',
    ...profile,
  });
  if (search) await api.request('PUT', '/me/preferences/search', { version: 0, ...search });
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ApiContext.Provider value={api}>
        <Page />
      </ApiContext.Provider>
    </QueryClientProvider>,
  );
  await waitFor(() => {
    expect(document.querySelector('#answers')).toBeTruthy();
    expect(document.querySelector('[aria-busy="true"]')).toBeNull();
  });
  return api;
}

const group = (id: string) => within(document.getElementById(id) as HTMLElement);
const facts = (id: string) =>
  Array.from((document.getElementById(id) as HTMLElement).querySelectorAll('dt')).map(
    (dt) => `${dt.textContent}: ${factText(dt.nextElementSibling)}`,
  );
const edit = (id: string, title: string) =>
  fireEvent.click(group(id).getByRole('button', { name: `Edit ${title}` }));
const type = (id: string, label: string, value: string) =>
  fireEvent.change(group(id).getByLabelText(label), { target: { value } });
const save = (id: string) => fireEvent.click(group(id).getByRole('button', { name: 'Save' }));
const profileOf = (api: Api) => api.request<Profile>('GET', '/me/profile');

describe('Contact and location (#1241)', () => {
  it('saves a postal code and a time zone, and keeps the rest', async () => {
    const api = await show({ profile: { location: { city: 'Austin', country: 'US' } } });
    edit('about-contact', text.about.contact.title);
    type('about-contact', 'Postal code', ' 78701 ');
    type('about-contact', 'Time zone', 'America/Chicago');
    save('about-contact');
    await waitFor(() => expect(facts('about-contact')).toContain('Postal code: 78701'));
    expect(facts('about-contact')).toContain('Time zone: Central Time (US)');
    expect(await profileOf(api)).toMatchObject({
      location: { city: 'Austin', country: 'US', postalCode: '78701' },
      timezone: 'America/Chicago',
    });
  });

  it('shows a saved time zone it has no name for, as it is', async () => {
    await show({ profile: { timezone: 'Pacific/Auckland' } });
    expect(facts('about-contact')).toContain('Time zone: Pacific/Auckland');
  });
});

describe('the summary (#1241)', () => {
  it('is edited with the name and headline, in the top card', async () => {
    const api = await show();
    fireEvent.click(screen.getByRole('button', { name: text.parts.editName }));
    fireEvent.change(screen.getByLabelText(text.about.name.summary), {
      target: { value: '  Five years of data pipelines.  ' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(async () =>
      expect((await profileOf(api)).summary).toBe('Five years of data pipelines.'),
    );
  });
});

describe('Languages (#1241)', () => {
  it('lists each with how well, and saves a new one, kept beside the rest', async () => {
    const api = await show({ profile: { languages: [{ name: 'English', level: 'native' }] } });
    expect(facts('skills-languages')).toEqual(['Languages: English (Native or fluent)']);
    edit('skills-languages', text.languages.title);
    fireEvent.click(group('skills-languages').getByRole('button', { name: text.languages.add }));
    type('skills-languages', 'Language 2', 'Spanish');
    type('skills-languages', 'How well, language 2', 'conversational');
    save('skills-languages');
    await waitFor(() =>
      expect(facts('skills-languages')).toEqual([
        'Languages: English (Native or fluent)Spanish (Conversational)',
      ]),
    );
    expect((await profileOf(api)).languages).toEqual([
      { name: 'English', level: 'native' },
      { name: 'Spanish', level: 'conversational' },
    ]);
  });

  it('removes one emptied, and says Not added with none', async () => {
    const api = await show({ profile: { languages: [{ name: 'English', level: 'native' }] } });
    edit('skills-languages', text.languages.title);
    type('skills-languages', 'Language 1', '  ');
    save('skills-languages');
    await waitFor(() => expect(facts('skills-languages')).toEqual(['Languages: Not added']));
    expect((await profileOf(api)).languages ?? []).toEqual([]);
  });
});

describe('Places (#1241)', () => {
  it('saves the places to search in, each with its country, and lists them', async () => {
    const api = await show();
    edit('search-where', text.search.where.title);
    type('search-where', 'City 1', 'London');
    type('search-where', 'Country 1', 'GB');
    save('search-where');
    await waitFor(async () =>
      expect(
        (await api.request<Record<string, unknown>>('GET', '/me/preferences/search')).locations,
      ).toEqual([{ city: 'London', country: 'GB' }]),
    );
    await waitFor(() => expect(group('search-where').getByText(/London/)).toBeTruthy());
  });
  it('keeps a saved region with no city when only the pay is changed', async () => {
    const api = await show({ search: { locations: [{ region: 'California', country: 'US' }] } });
    edit('search-where', text.search.where.title);
    type('search-where', 'Lowest pay (USD a year)', '150000');
    save('search-where');
    await waitFor(async () =>
      expect(
        await api.request<Record<string, unknown>>('GET', '/me/preferences/search'),
      ).toMatchObject({
        locations: [{ region: 'California', country: 'US' }],
        minSalary: { amount: 150000 },
      }),
    );
  });
});

describe('work authorization, for each country searched in (#1241)', () => {
  it('asks each country in its own words, the UK’s and India’s too', async () => {
    await show({ search: { locations: [{ country: 'GB' }, { country: 'IN' }] } });
    const answers = within(document.getElementById('answers') as HTMLElement);
    const titles = answers.getAllByRole('heading', { level: 3 }).map((each) => each.textContent);
    expect(titles).toEqual(
      expect.arrayContaining(['Work authorization: United Kingdom', 'Work authorization: India']),
    );
    expect(titles).not.toContain('Work authorization: United States');
  });

  it('finds the countries from the places, then the home country, and the US with neither', () => {
    expect(
      workCountriesOf({ location: { country: 'IN' } }, { locations: [{ country: 'GB' }] }),
    ).toEqual(['GB', 'IN']);
    expect(workCountriesOf({ location: { country: 'FR' } }, { locations: [] })).toEqual(['US']);
    expect(workCountriesOf(undefined, undefined)).toEqual(['US']);
  });

  it('counts a country answered only when both its questions are', () => {
    const both = {
      workAuthorization: [{ country: 'GB', authorized: true, needsSponsorship: false }],
    };
    const half = { workAuthorization: [{ country: 'GB', authorized: true }] };
    expect(workAnswered(both, ['GB'])).toBe(true);
    expect(workAnswered(half, ['GB'])).toBe(false);
    expect(workAnswered(both, ['GB', 'IN'])).toBe(false);
  });
});

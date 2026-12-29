import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { ProfilePage } from '../src/components/profile/profile-page.tsx';
import { RolesGroup } from '../src/components/profile/roles-group.tsx';
import { copy } from '../src/copy/index.ts';
import { createFakeApi } from '../src/lib/api/fake.ts';
import { ApiContext } from '../src/lib/api/index.ts';
import { useProfile } from '../src/lib/api/profile.ts';

// #1241: the Profile page as three sections, a top card that says what is missing, and each
// missing detail one click from the form that fills it in. Synthetic data only.

afterEach(() => {
  cleanup();
  window.history.replaceState(null, '', '/');
});

type Api = ReturnType<typeof createFakeApi>;
const text = copy.profilePage;
const details = text.overview.details;

function Page() {
  const profile = useProfile();
  return profile.data ? <ProfilePage profile={profile.data} /> : null;
}

/** The page for a person with these saved, everything on it read. */
async function show({
  profile = {},
  roles = [],
  search,
  applicant,
}: {
  profile?: Record<string, unknown>;
  roles?: readonly string[];
  search?: Record<string, unknown>;
  applicant?: Record<string, unknown>;
} = {}): Promise<Api> {
  const api = createFakeApi({ delay: 0 });
  await api.request('PUT', '/me/profile', {
    version: 0,
    firstName: 'Sam',
    lastName: 'Example',
    ...profile,
  });
  for (const title of roles) await api.request('POST', '/me/roles', { title });
  if (search) await api.request('PUT', '/me/preferences/search', { version: 0, ...search });
  if (applicant) await api.request('PUT', '/me/applicant', { version: 0, ...applicant });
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
    expect(card().textContent).toMatch(/complete/);
  });
  return api;
}

/** Every required detail, and every optional one. */
const FULL = {
  profile: {
    preferredName: 'Sam',
    headline: 'Data engineer',
    yearsExperience: 5,
    phone: { countryCode: '+1', number: '5125550100' },
    location: { city: 'Austin', country: 'US' },
    links: { linkedin: 'https://www.linkedin.com/in/sam-example', other: [] },
    skills: ['SQL'],
  },
  roles: ['Data engineer'],
  search: {
    seniority: ['senior'],
    workplace: ['remote'],
    locations: [],
    minSalary: { amount: 120000, currency: 'USD', period: 'year' },
  },
  applicant: {
    workAuthorization: [{ country: 'US', authorized: true, needsSponsorship: false }],
    workSetups: ['remote'],
    expectedSalary: { min: 130000, max: 150000, currency: 'USD', period: 'year' },
    noticePeriodDays: 14,
  },
};

const card = () =>
  document.querySelector<HTMLElement>(
    'section[aria-labelledby="profile-overview-name"]',
  ) as HTMLElement;
/** The Details to add, as they read (without their "!" or "+", and what a screen reader adds). */
const chips = () =>
  within(card())
    .queryAllByRole('link')
    .map((each) =>
      each.textContent?.replace(/^[!+]/, '').replace(/\s*\((Required|Optional)\).*$/, ''),
    );
const section = (id: string) => document.getElementById(id) as HTMLElement;

describe('the top card (#1241)', () => {
  it('says who they are, how complete the profile is, and how many details forms still need', async () => {
    await show({
      profile: { headline: 'Data engineer', location: { city: 'Austin', country: 'US' } },
    });
    const top = within(card());
    expect(top.getByRole('heading', { level: 2, name: 'Sam Example' })).toBeTruthy();
    expect(card().textContent).toContain('Data engineer · Austin, United States');
    // Name, city and headline of 15: 20%.
    expect(card().textContent).toContain('Profile 20% complete');
    expect(card().textContent).toContain('4 details needed to apply');
    expect(card().textContent).not.toContain(text.overview.readyToApply);
  });

  it('lists what to add, the required first, five at a time', async () => {
    await show();
    expect(chips()).toEqual([
      details.roles.add,
      details.phone.add,
      details.city.add,
      details.workAuthorization.add,
      details.expectedPay.add,
    ]);
    // Each says whether it is needed, and why, to a screen reader too.
    const phone = within(card()).getByRole('link', { name: /^Add a phone number/ });
    expect(phone.textContent).toContain(`(Required). ${details.phone.why}`);
    fireEvent.click(within(card()).getByRole('button', { name: '9 more' }));
    expect(chips()).toHaveLength(14);
    expect(chips().at(-1)).toBe(details.start.add);
    const optional = within(card()).getByRole('link', { name: /^Add skills/ });
    expect(optional.textContent).toContain('(Optional)');
    fireEvent.click(within(card()).getByRole('button', { name: text.overview.showFewer }));
    expect(chips()).toHaveLength(5);
  });

  it('says Ready to apply, and that nothing is left, when everything is there', async () => {
    await show(FULL);
    expect(card().textContent).toContain('Profile 100% complete');
    expect(card().textContent).toContain(text.overview.readyToApply);
    expect(card().textContent).toContain(text.overview.allAdded);
    expect(chips()).toEqual([]);
  });

  it('opens the form that fills a missing detail, where it is on the page', async () => {
    await show();
    fireEvent.click(within(card()).getByRole('link', { name: /^Add a phone number/ }));
    expect(window.location.hash).toBe('#about-contact');
    const contact = within(section('about-contact'));
    expect(await contact.findByLabelText('Phone number')).toBeTruthy();
  });

  it('edits the name and headline in place, and shows what was saved', async () => {
    const api = await show();
    fireEvent.click(within(card()).getByRole('button', { name: text.parts.editName }));
    fireEvent.change(within(card()).getByLabelText('Headline'), {
      target: { value: 'Analytics engineer' },
    });
    fireEvent.click(within(card()).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(card().textContent).toContain('Analytics engineer'));
    expect(await api.request('GET', '/me/profile')).toMatchObject({
      headline: 'Analytics engineer',
    });
    expect(document.activeElement).toBe(
      within(card()).getByRole('button', { name: text.parts.editName }),
    );
  });
});

describe('the review’s findings (#1241)', () => {
  it('names the name form, and the card, while it is open', async () => {
    await show();
    fireEvent.click(within(card()).getByRole('button', { name: text.parts.editName }));
    expect(screen.getByRole('form', { name: 'Sam Example' })).toBeTruthy();
    expect(screen.getByRole('region', { name: 'Sam Example' })).toBe(card());
  });

  it('says Not saved yet on the page’s section while one of its forms is open', async () => {
    await show();
    fireEvent.click(
      within(section('about-contact')).getByRole('button', {
        name: `Edit ${text.about.contact.title}`,
      }),
    );
    expect(section('about').querySelector('[data-slot="section-state"]')?.textContent).toBe(
      text.section.unsaved,
    );
  });

  it('never wipes the forms’ remote, hybrid or on-site with a search that means any', async () => {
    const api = await show({ applicant: { workAuthorization: [], workSetups: ['remote'] } });
    fireEvent.click(
      within(section('search-kind')).getByRole('button', {
        name: `Edit ${text.search.kind.title}`,
      }),
    );
    fireEvent.click(within(section('search-kind')).getByLabelText('Senior'));
    fireEvent.click(within(section('search-kind')).getByRole('button', { name: 'Save' }));
    await waitFor(async () =>
      expect(
        (await api.request<Record<string, unknown>>('GET', '/me/preferences/search')).seniority,
      ).toEqual(['senior']),
    );
    expect(await api.request('GET', '/me/applicant')).toMatchObject({ workSetups: ['remote'] });
  });
});

describe('the sections (#1241)', () => {
  it('are three, each with one purpose, and say which still need something', async () => {
    await show();
    const titles = [...document.querySelectorAll('section h2')].map((each) => each.textContent);
    expect(titles).toEqual(
      expect.arrayContaining([
        expect.stringContaining(text.parts.looking.title),
        expect.stringContaining(text.parts.about.title),
        expect.stringContaining(text.answers.title),
      ]),
    );
    for (const id of ['looking', 'about', 'answers']) {
      expect(section(id).textContent).toContain(text.overview.missing);
    }
  });

  it('ask the name and remote, hybrid or on-site once each', async () => {
    await show(FULL);
    // The name is the top card's; the sections have no group for it.
    expect(screen.queryByRole('button', { name: 'Edit Name and headline' })).toBeNull();
    // How they work is asked in the search; the answers ask only about relocation.
    expect(section('search-kind').textContent).toContain('Remote');
    expect(section('answers').textContent).not.toContain('Remote');
  });

  it('save how they work for the forms too, when the search saves it', async () => {
    const api = await show(FULL);
    fireEvent.click(
      within(section('search-kind')).getByRole('button', {
        name: `Edit ${text.search.kind.title}`,
      }),
    );
    fireEvent.click(within(section('search-kind')).getByLabelText('Hybrid'));
    fireEvent.click(within(section('search-kind')).getByRole('button', { name: 'Save' }));
    await waitFor(async () =>
      expect(await api.request('GET', '/me/applicant')).toMatchObject({
        workSetups: ['remote', 'hybrid'],
      }),
    );
  });

  it('are listed in On this page, each with its parts', async () => {
    await show();
    const nav = within(screen.getByRole('navigation', { name: text.overview.onThisPage }));
    const hrefs = nav.getAllByRole('link').map((each) => each.getAttribute('href'));
    expect(hrefs).toEqual([
      '#looking',
      '#preferences-roles',
      '#search-kind',
      '#search-where',
      '#answers-pay',
      '#about',
      '#about-contact',
      '#resume-experience',
      '#skills',
      '#answers',
      '#answers-work',
      '#answers-availability',
    ]);
  });

  it.each(['looking', 'about', 'answers'])(
    'open at their address, with the focus: #%s',
    async (id) => {
      window.history.replaceState(null, '', `/profile#${id}`);
      await show(FULL);
      expect(document.activeElement).toBe(section(id));
    },
  );

  it('a group’s address opens its form, focus in it, and so does a new address', async () => {
    window.history.replaceState(null, '', '/profile#about-contact');
    await show(FULL);
    await waitFor(() =>
      expect(section('about-contact').contains(document.activeElement)).toBe(true),
    );
    expect(within(section('about-contact')).getByLabelText('Phone number')).toBeTruthy();
    window.history.replaceState(null, '', '/profile#answers-availability');
    act(() => void window.dispatchEvent(new HashChangeEvent('hashchange')));
    await waitFor(() =>
      expect(section('answers-availability').contains(document.activeElement)).toBe(true),
    );
  });

  it('have one id each: a part never repeats its section’s address', async () => {
    await show();
    const ids = [...document.querySelectorAll('[id]')].map((each) => each.id);
    expect(ids.filter((each, at) => ids.indexOf(each) !== at)).toEqual([]);
  });

  it('leave the page as it is at an address that names nothing on it', async () => {
    window.history.replaceState(null, '', '/profile#nowhere');
    await show(FULL);
    expect(document.activeElement).toBe(screen.getByRole('heading', { level: 1 }));
  });

  it('end with the way to Settings, where Delete account is now', async () => {
    await show();
    expect(screen.queryByRole('region', { name: 'Delete account' })).toBeNull();
    const link = screen.getByRole('link', { name: text.parts.deleteInSettings });
    expect(link.getAttribute('href')).toBe('/settings#delete-account');
  });
});

it('leaves the groups shown outside the Profile as they were (#856)', async () => {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ApiContext.Provider value={createFakeApi({ delay: 0 })}>
        <RolesGroup id="elsewhere" title="Job titles" say={() => undefined} />
      </ApiContext.Provider>
    </QueryClientProvider>,
  );
  fireEvent.click(await screen.findByRole('button', { name: 'Edit Job titles' }));
  expect(screen.getByRole('button', { name: 'Save' })).toBeTruthy();
});

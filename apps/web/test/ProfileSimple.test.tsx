import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { QUESTIONS } from '../src/components/profile/help-questions.tsx';
import { ProfilePage } from '../src/components/profile/profile-page.tsx';
import { RolesGroup } from '../src/components/profile/roles-group.tsx';
import { copy } from '../src/copy/index.ts';
import { ApiError } from '../src/lib/api/client.ts';
import { createFakeApi } from '../src/lib/api/fake.ts';
import { ApiContext } from '../src/lib/api/index.ts';
import { type Profile, useProfile } from '../src/lib/api/profile.ts';
import { moreButtons, openProfileSections } from './open-profile.ts';

// #856: the Profile page as a summary, one question at a time, and closed sections.

afterEach(() => {
  cleanup();
  window.history.replaceState(null, '', '/');
});

type Api = ReturnType<typeof createFakeApi>;

function Page() {
  const profile = useProfile();
  return profile.data ? <ProfilePage profile={profile.data} onSignedOut={() => undefined} /> : null;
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
  });
  return api;
}

/** Everything the questions ask, answered. */
const ANSWERED = {
  profile: {
    headline: 'Data engineer',
    yearsExperience: 5,
    searchStatus: 'open',
    phone: { countryCode: '+1', number: '5125550100' },
    location: { city: 'Austin', country: 'US' },
    links: { linkedin: 'https://www.linkedin.com/in/sam', other: [] },
  },
  roles: ['Data engineer'],
  search: { seniority: ['senior'], locations: [{ country: 'US' }] },
  applicant: {
    workAuthorization: [{ country: 'US', authorized: true, needsSponsorship: false }],
    noticePeriodDays: 14,
  },
};
const without = (key: string) => {
  const { [key]: _, ...profile } = ANSWERED.profile as Record<string, unknown>;
  return { ...ANSWERED, profile };
};

const block = () => within(screen.getByRole('region', { name: copy.profilePage.help.title }));
const asked = () => block().getByRole('heading', { level: 3 }).textContent;
const count = () => document.querySelector('[data-slot="help-count"]')?.textContent;
const press = (name: string) => fireEvent.click(block().getByRole('button', { name }));
const title = (id: (typeof QUESTIONS)[number]['id']) => copy.profilePage.help.questions[id].title;
const sectionOf = (id: string) => document.getElementById(id) as HTMLElement;
const detailsOf = (id: string) => sectionOf(id).querySelector('details') as HTMLDetailsElement;
const stateOf = (id: string) =>
  sectionOf(id).querySelector('[data-slot="section-state"]')?.textContent;

describe('the summary (#856)', () => {
  it('says who they are and what they look for, from what is saved', async () => {
    await show(ANSWERED);
    expect(
      within(screen.getByRole('region', { name: 'In short' })).getByText(
        'Data engineer, 5 years, Austin. Looking for senior roles in the US, as Data engineer.',
      ),
    ).toBeTruthy();
  });

  it('asks for the résumé when nothing is known', async () => {
    await show();
    const summary = within(screen.getByRole('region', { name: 'In short' }));
    expect(summary.getByText(copy.profilePage.summary.nothing)).toBeTruthy();
    expect(summary.getByRole('link', { name: 'Add your résumé' }).getAttribute('href')).toBe(
      '/resumes',
    );
  });
});

describe('the questions (#856)', () => {
  it('asks what decides matching first, then what forms ask, one at a time', async () => {
    await show();
    const seen: string[] = [];
    for (let at = 1; at <= QUESTIONS.length; at++) {
      expect(count()).toBe(`${at} of ${QUESTIONS.length}`);
      expect(block().getAllByRole('heading', { level: 3 })).toHaveLength(1);
      seen.push(asked() ?? '');
      press('Skip');
    }
    expect(seen).toEqual(
      (
        [
          'roles',
          'levels',
          'work',
          'headline',
          'phone',
          'city',
          'linkedin',
          'start',
          'years',
          'status',
        ] as const
      ).map(title),
    );
    expect(asked()).toBe('That’s all for now.');
    expect(document.activeElement).toBe(block().getByRole('heading', { level: 3 }));
  });

  it('never asks a voluntary answer, nor sends one', async () => {
    const api = await show();
    const sent = vi.spyOn(api, 'request');
    const words = copy.profilePage.answers.voluntary;
    const never = [
      words.title,
      words.gender,
      words.hispanicLatino,
      words.race,
      words.veteran,
      words.disability,
      words.decline,
    ];
    for (const _ of QUESTIONS) {
      const shown = screen.getByRole('region', { name: copy.profilePage.help.title }).textContent;
      for (const label of never) expect(shown).not.toContain(label);
      press('Skip');
    }
    expect(sent.mock.calls.filter(([, path]) => path === '/me/voluntary')).toEqual([]);
  });

  it('saves an answer by the row’s own call, says so, and shows the next', async () => {
    const api = await show({ ...without('phone'), applicant: {} });
    const sent = vi.spyOn(api, 'request');
    // Asked in order, whatever is answered: work authorization, phone, start date.
    expect(asked()).toBe(title('work'));
    expect(count()).toBe('1 of 3');
    fireEvent.change(block().getByLabelText(copy.profilePage.answers.work.authorized), {
      target: { value: 'yes' },
    });
    // Half an answer is not one.
    press('Save answer');
    expect(block().getByText('Answer this, or press Skip.')).toBeTruthy();
    expect(sent).not.toHaveBeenCalled();
    fireEvent.change(block().getByLabelText(copy.profilePage.answers.work.sponsorship), {
      target: { value: 'no' },
    });
    press('Save answer');
    await waitFor(() => expect(asked()).toBe(title('phone')));
    expect(sent.mock.calls.map(([method, path]) => `${method} ${path}`)).toEqual([
      'PUT /me/applicant',
    ]);
    expect(await api.request('GET', '/me/applicant')).toMatchObject({
      workAuthorization: [{ country: 'US', authorized: true, needsSponsorship: false }],
    });
    expect(count()).toBe('2 of 3');
    // Focus is on the question that came, and it is said politely.
    expect(document.activeElement?.textContent).toBe(title('phone'));
    expect(await screen.findByText(`Saved. 2 of 3: ${title('phone')}`)).toBeTruthy();

    fireEvent.change(block().getByLabelText('Phone number'), { target: { value: '5125550199' } });
    press('Save answer');
    await waitFor(() => expect(asked()).toBe(title('start')));
    // The rest of the profile went along unchanged.
    expect(await api.request<Profile>('GET', '/me/profile')).toMatchObject({
      phone: { countryCode: '+1', number: '5125550199' },
      headline: 'Data engineer',
      location: { city: 'Austin', country: 'US' },
      links: { linkedin: 'https://www.linkedin.com/in/sam' },
    });
    // It shows in its section too.
    await openProfileSections();
    expect(screen.getByText('+1 5125550199')).toBeTruthy();
  });

  it.each([
    ['city', 'location', 'City', 'Dallas', { location: { city: 'Dallas', country: 'US' } }],
    ['headline', 'headline', 'Headline', 'Nurse', { headline: 'Nurse' }],
    [
      'linkedin',
      'links',
      'LinkedIn',
      'linkedin.com/in/sam',
      { links: { linkedin: 'https://linkedin.com/in/sam' } },
    ],
    ['years', 'yearsExperience', 'Years of experience', '7', { yearsExperience: 7 }],
  ] as const)('saves the %s, and keeps the rest', async (id, key, label, typed, now) => {
    const api = await show(without(key));
    expect(asked()).toBe(title(id));
    expect(count()).toBe('1 of 1');
    // Nothing typed is not an answer: it asks for one, or Skip.
    press('Save answer');
    expect(block().getByText('Answer this, or press Skip.')).toBeTruthy();
    fireEvent.change(block().getByLabelText(label), { target: { value: typed } });
    press('Save answer');
    await waitFor(() => expect(asked()).toBe('That’s all for now.'));
    const { [key]: _, ...rest } = ANSWERED.profile as Record<string, unknown>;
    expect(await api.request('GET', '/me/profile')).toMatchObject({ ...rest, ...now });
  });

  it('saves the job titles, the level and the start date', async () => {
    const api = await show({
      ...ANSWERED,
      roles: [],
      search: { workplace: ['remote'] },
      applicant: { workAuthorization: ANSWERED.applicant.workAuthorization },
    });
    fireEvent.change(block().getByLabelText('Job title'), { target: { value: 'Data engineer' } });
    fireEvent.click(block().getByRole('button', { name: 'Add' }));
    fireEvent.click(block().getByRole('checkbox', { name: 'Engineering manager' }));
    press('Save answer');
    // Both are saved before it goes on: the first one saved doesn't end the question.
    await waitFor(() => expect(asked()).toBe(title('levels')));
    const { roles } = await api.request<{ roles: { title: string }[] }>('GET', '/me/roles');
    expect(roles.map((role) => role.title)).toEqual(['Data engineer', 'Engineering manager']);
    fireEvent.click(block().getByRole('checkbox', { name: 'Senior' }));
    press('Save answer');
    await waitFor(() => expect(asked()).toBe(title('start')));
    expect(await api.request('GET', '/me/preferences/search')).toMatchObject({
      seniority: ['senior'],
      workplace: ['remote'],
    });
    fireEvent.change(block().getByLabelText('Earliest start date'), {
      target: { value: '2027-02-01' },
    });
    press('Save answer');
    await waitFor(() => expect(asked()).toBe('That’s all for now.'));
    expect(await api.request('GET', '/me/applicant')).toMatchObject({
      earliestStartDate: '2027-02-01',
      workAuthorization: [{ country: 'US', authorized: true, needsSponsorship: false }],
    });
  });

  it('saves how actively they look, which the set-up asked before (#852)', async () => {
    const api = await show(without('searchStatus'));
    expect(asked()).toBe('How actively are you looking?');
    press('Save answer');
    expect(block().getByText('Answer this, or press Skip.')).toBeTruthy();
    fireEvent.click(block().getByRole('radio', { name: 'Just exploring' }));
    press('Save answer');
    await waitFor(() => expect(asked()).toBe('That’s all for now.'));
    expect(await api.request('GET', '/me/profile')).toMatchObject({
      searchStatus: 'exploring',
      headline: 'Data engineer',
    });
  });

  it('goes on without saving on Skip', async () => {
    const api = await show({ ...without('phone'), roles: [] });
    const sent = vi.spyOn(api, 'request');
    expect(asked()).toBe(title('roles'));
    fireEvent.change(block().getByLabelText('Job title'), { target: { value: 'Nurse' } });
    press('Skip');
    expect(asked()).toBe(title('phone'));
    expect(count()).toBe('2 of 2');
    expect(sent.mock.calls.filter(([method]) => method !== 'GET')).toEqual([]);
  });

  it('is not shown when nothing is missing', async () => {
    await show(ANSWERED);
    expect(screen.queryByRole('region', { name: copy.profilePage.help.title })).toBeNull();
  });

  it('keeps what was typed when a save fails, and says why', async () => {
    const api = await show(without('phone'));
    vi.spyOn(api, 'request').mockRejectedValue(new ApiError('server', { status: 500 }));
    fireEvent.change(block().getByLabelText('Phone number'), { target: { value: '5125550199' } });
    press('Save answer');
    await waitFor(() => expect(block().getByRole('alert').textContent).not.toBe(''));
    expect((block().getByLabelText('Phone number') as HTMLInputElement).value).toBe('5125550199');
    expect(asked()).toBe(title('phone'));
  });
});

/** Every group and row the page had before its sections closed (#33 to #674). */
const EVERYTHING: Record<string, Record<string, readonly string[]>> = {
  about: {
    'Name and headline': ['First name', 'Last name', 'Preferred name', 'Headline'],
    'Contact and location': ['Email', 'Phone', 'City', 'Country'],
    Links: ['LinkedIn', 'GitHub', 'Portfolio', 'Website', 'Other links'],
  },
  'resume-read': { 'Recent roles': [], Education: [], Experience: ['Years of experience'] },
  skills: { 'Skills you have': [], 'Skills you’ll learn': [], 'Not for you': [] },
  preferences: { 'Target roles': [], 'Visa sponsorship': ['Only employers known to sponsor'] },
  search: {
    'Search status': ['How actively you’re looking'],
    'Level and how you work': ['Levels', 'Where', 'Job type'],
    'Places and pay': ['Places', 'Lowest pay'],
    'More filters': ['Leave out companies', 'Leave out jobs that mention', 'Posted', 'Stated pay'],
  },
  answers: {
    'Work authorization': ['Allowed to work in the US', 'Needs visa sponsorship'],
    Availability: ['Notice period', 'Earliest start date'],
    Pay: ['Expected pay'],
    'Work setup': ['Open to', 'Willing to relocate'],
    'Other questions': [
      '18 or older',
      'Security clearance',
      'Pronouns',
      'How you heard about the job',
    ],
    'Voluntary self-identification': [],
    'Your questions': [],
  },
  'delete-account': {},
};
/** Read here, changed elsewhere: the résumé's own Edit, and each skill's Remove. */
const NO_EDIT = [
  'Recent roles',
  'Education',
  'Skills you have',
  'Skills you’ll learn',
  'Not for you',
];

describe('the sections (#856)', () => {
  it('are closed at first, each heading saying what is inside', async () => {
    await show(ANSWERED);
    const sections = Array.from(document.querySelectorAll('section > details'));
    expect(sections.map((each) => each.parentElement?.id)).toEqual(Object.keys(EVERYTHING));
    expect(sections.some((each) => (each as HTMLDetailsElement).open)).toBe(false);
    expect(Object.keys(EVERYTHING).map(stateOf)).toEqual([
      '8 of 13 filled',
      'No résumé yet',
      'No skills yet',
      'Data engineer',
      '3 of 10 filled',
      '3 of 11 filled',
      undefined,
    ]);
  });

  it('list no unanswered row, but one line that brings them out; every row is in reach', async () => {
    await show();
    expect(screen.queryByText('Not added')).toBeNull();
    expect(screen.queryByText('Not answered')).toBeNull();
    expect(moreButtons().map((button) => button.textContent)).toEqual([
      '10 more you can add',
      '1 you can add',
      '10 you can add',
      '11 you can add',
    ]);
    await openProfileSections();
    for (const [id, groups] of Object.entries(EVERYTHING)) {
      const section = within(sectionOf(id));
      expect(
        section.queryAllByRole('heading', { level: 3 }).map((heading) => heading.textContent),
      ).toEqual(Object.keys(groups));
      for (const [group, rows] of Object.entries(groups)) {
        const heading = section.getByRole('heading', { level: 3, name: group });
        const list = heading.parentElement?.parentElement as HTMLElement;
        if (rows.length > 0) {
          expect(Array.from(list.querySelectorAll('dt')).map((row) => row.textContent)).toEqual(
            rows,
          );
        }
        if (!NO_EDIT.includes(group)) {
          expect(section.getByRole('button', { name: `Edit ${group}` })).toBeTruthy();
        }
      }
    }
    expect(within(sectionOf('delete-account')).getByRole('button')).toBeTruthy();
  });

  it('keep a group in sight when its last answer is cleared, its Edit focused', async () => {
    await show({ ...ANSWERED, applicant: { ...ANSWERED.applicant, over18: true } });
    detailsOf('answers').open = true;
    fireEvent.click(screen.getByRole('button', { name: 'Edit Availability' }));
    fireEvent.change(screen.getByLabelText('Notice period, in days'), { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    const edit = await screen.findByRole('button', { name: 'Edit Availability' });
    expect(document.activeElement).toBe(edit);
  });

  it.each(Object.keys(EVERYTHING))('open at their address, with the focus: #%s', async (id) => {
    window.history.replaceState(null, '', `/profile#${id}`);
    await show(ANSWERED);
    expect(detailsOf(id).open).toBe(true);
    expect(document.activeElement).toBe(sectionOf(id));
    const others = Object.keys(EVERYTHING).filter((each) => each !== id);
    expect(others.some((each) => detailsOf(each).open)).toBe(false);
  });

  it('open at the target roles’ own address, and when the address changes', async () => {
    window.history.replaceState(null, '', '/profile#preferences-roles');
    await show(ANSWERED);
    expect(detailsOf('preferences').open).toBe(true);
    expect(document.activeElement).toBe(sectionOf('preferences-roles'));
    window.history.replaceState(null, '', '/profile#delete-account');
    act(() => void window.dispatchEvent(new HashChangeEvent('hashchange')));
    expect(detailsOf('delete-account').open).toBe(true);
    expect(document.activeElement).toBe(sectionOf('delete-account'));
  });

  it('leave the page as it is at an address that names nothing on it', async () => {
    window.history.replaceState(null, '', '/profile#nowhere');
    await show(ANSWERED);
    expect(document.activeElement).toBe(screen.getByRole('heading', { level: 1 }));
  });

  it('keep an unsaved edit: open through other changes, and typed still if closed by hand', async () => {
    const api = await show(without('phone'));
    detailsOf('about').open = true;
    fireEvent.click(screen.getByRole('button', { name: 'Edit Name and headline' }));
    const about = within(sectionOf('about'));
    fireEvent.change(about.getByLabelText('Headline'), { target: { value: 'Half typed' } });
    expect(stateOf('about')).toBe('Not saved yet');
    // An answer saved above, and another section gone to, leave it as it is.
    fireEvent.change(block().getByLabelText('Phone number'), { target: { value: '5125550199' } });
    press('Save answer');
    await waitFor(() => expect(asked()).toBe('That’s all for now.'));
    window.history.replaceState(null, '', '/profile#skills');
    act(() => void window.dispatchEvent(new HashChangeEvent('hashchange')));
    expect(detailsOf('about').open).toBe(true);
    // Closed by the person and opened again: still there, and it saves.
    detailsOf('about').open = false;
    expect(stateOf('about')).toBe('Not saved yet');
    detailsOf('about').open = true;
    const headline = about.getByLabelText('Headline') as HTMLInputElement;
    expect(headline.value).toBe('Half typed');
    fireEvent.click(about.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(stateOf('about')).toBe('8 of 13 filled'));
    expect(await api.request('GET', '/me/profile')).toMatchObject({
      headline: 'Half typed',
      phone: { number: '5125550199' },
    });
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
  // The set-up's and Profile's own words: Save, not the questions' Save answer.
  expect(screen.getByRole('button', { name: 'Save' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Save answer' })).toBeNull();
});

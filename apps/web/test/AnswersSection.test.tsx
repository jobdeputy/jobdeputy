import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { createFakeApi } from '../src/lib/api/fake.ts';
import { createFakeAuth } from '../src/lib/auth/fake.ts';
import { factText } from './fact-text.ts';
import { openProfileSections } from './open-profile.ts';
import { renderApp } from './render-app.tsx';

// #53: the Profile page's Application answers, against the in-memory API (its schemas are the
// API's own, so a body the API would refuse is refused here too).

afterEach(() => {
  cleanup();
  window.history.replaceState(null, '', '/');
});

type Api = ReturnType<typeof createFakeApi>;

/** The app on the Profile page with a saved profile, and `answers` saved first if given. */
async function onProfile(
  answers?: Record<string, unknown>,
  voluntary?: Record<string, unknown>,
  /** Changes the API before the app starts (an answer saved under an older schema). */
  before?: (api: Api) => void,
) {
  const auth = createFakeAuth({ delay: 0, signedInAs: 'alex@example.com' });
  const api = createFakeApi({ delay: 0 });
  await api.request('PUT', '/me/profile', { version: 0, firstName: 'Alex', lastName: 'Morgan' });
  if (answers) await api.request('PUT', '/me/applicant', { version: 0, ...answers });
  if (voluntary) await api.request('PUT', '/me/voluntary', { version: 0, ...voluntary });
  before?.(api);
  window.history.replaceState(null, '', '/profile');
  await renderApp(auth, {}, api);
  await screen.findByRole('heading', { level: 2, name: 'Application answers' });
  await openProfileSections();
  return api;
}

function groupOf(group: string): HTMLElement {
  const heading = screen.getByRole('heading', { level: 3, name: group });
  return heading.parentElement?.parentElement as HTMLElement;
}

/** A group's facts as "label: value" lines, once they have loaded. */
async function facts(group: string): Promise<string[]> {
  const list = await waitFor(() => {
    const found = groupOf(group).querySelector('dl');
    if (!found) throw new Error(`No facts under ${group}`);
    return found;
  });
  return Array.from(list.querySelectorAll('dt')).map(
    (dt) => `${dt.textContent}: ${factText(dt.nextElementSibling)}`,
  );
}

async function edit(group: string): Promise<HTMLElement> {
  fireEvent.click(await screen.findByRole('button', { name: `Edit ${group}` }));
  return screen.getByRole('form', { name: group });
}
const choose = (form: HTMLElement, label: string, value: string) =>
  fireEvent.change(within(form).getByLabelText(label), { target: { value } });
const save = (form: HTMLElement) =>
  fireEvent.click(within(form).getByRole('button', { name: 'Save' }));
const applicant = (api: Api) => api.request<Record<string, unknown>>('GET', '/me/applicant');

describe('Application answers (#53)', () => {
  it('shows every group unanswered at first, and the voluntary answers as not shared', async () => {
    await onProfile();
    expect(await facts('Work authorization')).toEqual([
      'Allowed to work in the US: Not answered',
      'Needs visa sponsorship: Not answered',
    ]);
    expect(await facts('Pay')).toEqual(['Expected pay: Not answered']);
    const voluntary = groupOf('Voluntary self-identification');
    expect(
      await within(voluntary).findByText('Not shared: forms get “I don’t wish to answer”.'),
    ).toBeTruthy();
    expect(screen.getByText(/never answers these for you/)).toBeTruthy();
  });

  it('saves work authorization for the US, and goes back to the facts with Saved', async () => {
    const api = await onProfile();
    const form = await edit('Work authorization');
    await waitFor(() =>
      expect(document.activeElement).toBe(
        within(form).getByLabelText('Can you legally work in the United States?'),
      ),
    );
    choose(form, 'Can you legally work in the United States?', 'yes');
    choose(form, 'Will you need visa sponsorship (such as H-1B), now or in the future?', 'no');
    save(form);
    await waitFor(async () =>
      expect(await facts('Work authorization')).toEqual([
        'Allowed to work in the US: Yes',
        'Needs visa sponsorship: No',
      ]),
    );
    expect(document.activeElement).toBe(
      screen.getByRole('button', { name: 'Edit Work authorization' }),
    );
    expect(await screen.findByText('Work authorization saved.')).toBeTruthy();
    expect((await applicant(api)).workAuthorization).toEqual([
      { country: 'US', authorized: true, needsSponsorship: false },
    ]);
  });

  it('asks for both work questions, or neither, beside the unanswered one', async () => {
    await onProfile();
    const form = await edit('Work authorization');
    choose(form, 'Can you legally work in the United States?', 'yes');
    save(form);
    const sponsorship = within(form).getByLabelText(
      'Will you need visa sponsorship (such as H-1B), now or in the future?',
    );
    await waitFor(() => expect(document.activeElement).toBe(sponsorship));
    expect(sponsorship.getAttribute('aria-invalid')).toBe('true');
    expect(within(form).getByText('Answer both questions, or neither.')).toBeTruthy();
  });

  it('saves a pay range typed with $ and commas, and keeps the other answers unchanged', async () => {
    const api = await onProfile({ noticePeriodDays: 14, workSetups: ['remote'] });
    const form = await edit('Pay');
    choose(form, 'Expected pay, from (USD)', '$150,000');
    choose(form, 'Up to (USD)', '180,000');
    save(form);
    await waitFor(async () =>
      expect(await facts('Pay')).toEqual(['Expected pay: $150,000–$180,000 a year']),
    );
    expect(await applicant(api)).toMatchObject({
      expectedSalary: { min: 150000, max: 180000, currency: 'USD', period: 'year' },
      noticePeriodDays: 14,
      workSetups: ['remote'],
    });
  });

  it('refuses a range upside down beside its top, and a top without a bottom', async () => {
    await onProfile();
    const form = await edit('Pay');
    choose(form, 'Expected pay, from (USD)', '200000');
    choose(form, 'Up to (USD)', '100000');
    save(form);
    expect(
      await within(form).findByText('Use a whole number, at least where the range starts.'),
    ).toBeTruthy();
    choose(form, 'Expected pay, from (USD)', '');
    save(form);
    expect(
      await within(form).findByText('Enter where the range starts, or clear it.'),
    ).toBeTruthy();
  });

  it('clears the pay when both amounts are emptied', async () => {
    const api = await onProfile({
      expectedSalary: { min: 100000, currency: 'USD', period: 'year' },
    });
    const form = await edit('Pay');
    choose(form, 'Expected pay, from (USD)', '');
    save(form);
    await waitFor(async () => expect(await facts('Pay')).toEqual(['Expected pay: Not answered']));
    expect('expectedSalary' in (await applicant(api))).toBe(false);
  });

  it('saves notice and start date, and refuses a notice over a year', async () => {
    const api = await onProfile();
    const form = await edit('Availability');
    choose(form, 'Notice period, in days', '400');
    save(form);
    expect(await within(form).findByText('Use whole days, from 0 to 365.')).toBeTruthy();
    choose(form, 'Notice period, in days', '14');
    choose(form, 'Earliest start date', '2027-01-04');
    save(form);
    await waitFor(async () =>
      expect(await facts('Availability')).toEqual([
        'Notice period: 14 days',
        'Earliest start date: Jan 4, 2027',
      ]),
    );
    expect(await applicant(api)).toMatchObject({
      noticePeriodDays: 14,
      earliestStartDate: '2027-01-04',
    });
  });

  it('asks only about relocation; remote, hybrid or on-site is the search’s, kept (#1241)', async () => {
    const api = await onProfile({ workAuthorization: [], workSetups: ['remote', 'onsite'] });
    const form = await edit('Work setup');
    expect(within(form).queryByLabelText('On-site')).toBeNull();
    choose(form, 'Willing to relocate?', 'no');
    save(form);
    await waitFor(async () => expect((await applicant(api)).willingToRelocate).toBe(false));
    expect(await facts('Work setup')).toEqual(['Willing to relocate: No']);
    expect((await applicant(api)).workSetups).toEqual(['remote', 'onsite']);
  });

  it('saves the other questions, and an emptied choice is left out', async () => {
    const api = await onProfile({ securityClearance: 'secret' });
    const form = await edit('Other questions');
    choose(form, 'Are you 18 or older?', 'yes');
    choose(form, 'Security clearance', '');
    choose(form, 'Pronouns', 'they/them');
    choose(form, 'How did you hear about us?', 'company_website');
    save(form);
    await waitFor(async () =>
      expect(await facts('Other questions')).toEqual([
        '18 or older: Yes',
        'Security clearance: Not answered',
        'Pronouns: they/them',
        'How you heard about the job: Company website',
      ]),
    );
    const now = await applicant(api);
    expect(now).toMatchObject({
      over18: true,
      pronouns: 'they/them',
      heardAbout: 'company_website',
    });
    expect('securityClearance' in now).toBe(false);
  });

  it('opens the voluntary questions at “I don’t wish to answer”, and saves a choice', async () => {
    const api = await onProfile();
    const form = await edit('Voluntary self-identification');
    for (const label of [
      'Gender',
      'Are you Hispanic or Latino?',
      'Race',
      'Veteran status',
      'Disability',
    ]) {
      expect((within(form).getByLabelText(label) as HTMLSelectElement).value).toBe('decline');
    }
    choose(form, 'Race', 'asian');
    save(form);
    await waitFor(async () =>
      expect(await facts('Voluntary self-identification')).toEqual([
        'Gender: I don’t wish to answer',
        'Hispanic or Latino: I don’t wish to answer',
        'Race: Asian',
        'Veteran status: I don’t wish to answer',
        'Disability: I don’t wish to answer',
      ]),
    );
    expect(await api.request('GET', '/me/voluntary')).toMatchObject({ version: 1, race: 'asian' });
  });

  it('shows the saved answers another tab changed, rather than overwriting them', async () => {
    const api = await onProfile({ over18: true });
    const form = await edit('Other questions');
    // Saved elsewhere meanwhile: this form's version is out of date.
    await api.request('PUT', '/me/applicant', { version: 1, over18: false });
    choose(form, 'Pronouns', 'he/him');
    save(form);
    expect(
      await within(form).findByText(
        'Your answers changed somewhere else. They show here now: check them, then save.',
      ),
    ).toBeTruthy();
    expect((within(form).getByLabelText('Are you 18 or older?') as HTMLSelectElement).value).toBe(
      'no',
    );
  });

  it('refuses a start date typed in part, rather than saving it as unanswered', async () => {
    const api = await onProfile({ earliestStartDate: '2027-01-04' });
    const form = await edit('Availability');
    const start = within(form).getByLabelText('Earliest start date') as HTMLInputElement;
    // What a browser reports for a date typed in part: no value, and bad input.
    fireEvent.change(start, { target: { value: '' } });
    Object.defineProperty(start, 'validity', { value: { badInput: true }, configurable: true });
    save(form);
    expect(await within(form).findByText('Use a real date.')).toBeTruthy();
    await waitFor(() => expect(document.activeElement).toBe(start));
    expect((await applicant(api)).earliestStartDate).toBe('2027-01-04');
  });

  it('reads a saved choice the form no longer offers as unanswered, and never sends it back', async () => {
    let sent: unknown;
    await onProfile({ heardAbout: 'referral', over18: true }, undefined, (api) => {
      const real = api.request.bind(api);
      api.request = (async (
        method: Parameters<Api['request']>[0],
        path: Parameters<Api['request']>[1],
        body?: unknown,
      ) => {
        if (path !== '/me/applicant') return real(method, path, body);
        if (method === 'PUT') sent = body;
        const saved = await real<Record<string, unknown>>(method, path, body);
        // As if saved before a later change dropped the choice.
        return { ...saved, heardAbout: 'job_fair' };
      }) as never;
    });
    const form = await edit('Other questions');
    const heard = within(form).getByLabelText('How did you hear about us?') as HTMLSelectElement;
    expect(heard.value).toBe('');
    choose(form, 'Pronouns', 'she/her');
    save(form);
    await waitFor(() => expect(sent).toBeTruthy());
    expect(sent).not.toHaveProperty('heardAbout');
  });

  it('says an hourly range with “an hour”, and clears the pay when both amounts are emptied', async () => {
    const api = await onProfile();
    let form = await edit('Pay');
    choose(form, 'Per', 'hour');
    choose(form, 'Expected pay, from (USD)', '50');
    choose(form, 'Up to (USD)', '70');
    save(form);
    await waitFor(async () =>
      expect(await facts('Pay')).toEqual(['Expected pay: $50–$70 an hour']),
    );
    expect((await applicant(api)).expectedSalary).toEqual({
      min: 50,
      max: 70,
      currency: 'USD',
      period: 'hour',
    });
    form = await edit('Pay');
    expect((within(form).getByLabelText('Per') as HTMLSelectElement).value).toBe('hour');
    choose(form, 'Expected pay, from (USD)', '');
    choose(form, 'Up to (USD)', '');
    save(form);
    await waitFor(async () => expect(await facts('Pay')).toEqual(['Expected pay: Not answered']));
  });

  it('keeps a saved currency, naming it in the fields', async () => {
    const api = await onProfile({
      expectedSalary: { min: 50000, currency: 'GBP', period: 'year' },
    });
    expect(await facts('Pay')).toEqual(['Expected pay: £50,000 a year']);
    const form = await edit('Pay');
    choose(form, 'Expected pay, from (GBP)', '60000');
    save(form);
    await waitFor(async () => expect(await facts('Pay')).toEqual(['Expected pay: £60,000 a year']));
    expect((await applicant(api)).expectedSalary).toMatchObject({ currency: 'GBP', min: 60000 });
  });
});

describe('Your questions (#119)', () => {
  const questions = (api: Api) =>
    api.request<{ version: number; entries: { question: string; answer: string }[] }>(
      'GET',
      '/me/questions',
    );

  it('says none are saved yet, then adds, edits and removes them, saved at the version read', async () => {
    const api = await onProfile();
    expect(
      await within(groupOf('Your questions')).findByText(/None yet\. When a form asks something/),
    ).toBeTruthy();

    let form = await edit('Your questions');
    fireEvent.click(within(form).getByRole('button', { name: 'Add a question' }));
    // The new question takes the focus.
    await waitFor(() =>
      expect(document.activeElement).toBe(within(form).getByLabelText('Question 1')),
    );
    choose(form, 'Question 1', 'Why do you want to work here?');
    choose(form, 'Your answer, Question 1', 'The mission.');
    fireEvent.click(within(form).getByRole('button', { name: 'Add a question' }));
    choose(form, 'Question 2', 'Favourite tool?');
    choose(form, 'Your answer, Question 2', 'Vim');
    save(form);
    expect(await facts('Your questions')).toEqual([
      'Why do you want to work here?: The mission.',
      'Favourite tool?: Vim',
    ]);
    expect((await questions(api)).version).toBe(1);

    form = await edit('Your questions');
    choose(form, 'Your answer, Question 1', 'The team.');
    fireEvent.click(within(form).getByRole('button', { name: 'Remove question 2' }));
    save(form);
    expect(await facts('Your questions')).toEqual(['Why do you want to work here?: The team.']);
    expect((await questions(api)).entries).toHaveLength(1);
  });

  it('says what to fix before sending: no answer, the same question twice however worded', async () => {
    const api = await onProfile();
    const form = await edit('Your questions');
    fireEvent.click(within(form).getByRole('button', { name: 'Add a question' }));
    choose(form, 'Question 1', 'Your notice period?');
    save(form);
    expect(await within(form).findByText('Enter your answer.')).toBeTruthy();
    choose(form, 'Your answer, Question 1', '2 weeks');
    fireEvent.click(within(form).getByRole('button', { name: 'Add a question' }));
    choose(form, 'Question 2', 'NOTICE PERIOD (optional)');
    choose(form, 'Your answer, Question 2', 'a month');
    save(form);
    expect(await within(form).findByText('You have this question already.')).toBeTruthy();
    await waitFor(() =>
      expect(document.activeElement).toBe(within(form).getByLabelText('Question 2')),
    );
    expect((await questions(api)).version).toBe(0);
  });

  it('shows what is saved now when they changed elsewhere, and saves nothing over it', async () => {
    const api = await onProfile();
    const form = await edit('Your questions');
    // The extension saves an answer meanwhile.
    await api.request('PUT', '/me/questions', {
      version: 0,
      entries: [{ question: 'Saved elsewhere?', answer: 'Yes' }],
    });
    fireEvent.click(within(form).getByRole('button', { name: 'Add a question' }));
    choose(form, 'Question 1', 'Typed here?');
    choose(form, 'Your answer, Question 1', 'No');
    save(form);
    expect((await within(form).findByRole('alert')).textContent).toBe(
      'Your questions changed somewhere else. They show here now: check them, then save again.',
    );
    // What was typed is kept, beside what was saved elsewhere; nothing saved over it yet.
    const typed = within(form)
      .getAllByRole('textbox')
      .filter((box) => box.tagName === 'INPUT')
      .map((box) => (box as HTMLInputElement).value);
    expect(typed).toEqual(['Typed here?', 'Saved elsewhere?']);
    expect((await questions(api)).entries.map((e) => e.question)).toEqual(['Saved elsewhere?']);
    // Saved again: both kept.
    save(form);
    expect(await facts('Your questions')).toEqual(['Typed here?: No', 'Saved elsewhere?: Yes']);
  });

  it('says a question of marks alone needs words, and a saved one emptied needs its text', async () => {
    const api = await onProfile(undefined, undefined, (fake) => {
      void fake.request('PUT', '/me/questions', {
        version: 0,
        entries: [{ question: 'Saved?', answer: 'Yes' }],
      });
    });
    expect(await facts('Your questions')).toEqual(['Saved?: Yes']);
    const form = await edit('Your questions');
    choose(form, 'Question 1', '');
    choose(form, 'Your answer, Question 1', '');
    fireEvent.click(within(form).getByRole('button', { name: 'Add a question' }));
    choose(form, 'Question 2', '(Required)');
    choose(form, 'Your answer, Question 2', 'x');
    save(form);
    expect(await within(form).findByText('Enter the question.')).toBeTruthy();
    expect(within(form).getByText('Ask the question in words.')).toBeTruthy();
    expect((await questions(api)).entries).toHaveLength(1);
  });

  it('opens at Add a question when none are saved yet', async () => {
    await onProfile();
    const form = await edit('Your questions');
    await waitFor(() =>
      expect(document.activeElement).toBe(
        within(form).getByRole('button', { name: 'Add a question' }),
      ),
    );
  });

  it('closes without saving when nothing changed', async () => {
    const api = await onProfile();
    const form = await edit('Your questions');
    save(form);
    await screen.findByRole('button', { name: 'Edit Your questions' });
    expect((await questions(api)).version).toBe(0);
  });
});

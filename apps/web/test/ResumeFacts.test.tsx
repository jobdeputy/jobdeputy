import type { StructuredResume } from '@jobdeputy/shared/resume';
import { type ResumeFindingId, resumeFindings } from '@jobdeputy/shared/resume-findings';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { type EditorPlace, ResumeForm } from '../src/components/jobs/resume-editor.tsx';
import { editFor } from '../src/components/resumes/finding-words.ts';
import { Dialog } from '../src/components/ui/dialog.tsx';

// #1022, #1039: the base résumé's own facts in its editor: contact details, links, dates.

afterEach(cleanup);

const RESUME: StructuredResume = {
  contact: {
    name: 'Sam Example',
    headline: 'Map maker',
    email: 'sam@example.com',
    phone: '+1 206 555 0100',
    location: 'Seattle, WA',
    links: ['linkedin.com/in/sam-example', 'sam.example.com'],
  },
  summary: 'Draws maps.',
  skills: [{ group: 'Tools', items: ['QGIS'] }],
  experience: [
    {
      id: 'e1',
      title: 'Map Editor',
      employer: 'Example Maps',
      location: 'Seattle, WA',
      start: 'Mar 2021',
      end: 'Present',
      bullets: ['Drew 40 maps.'],
    },
    { id: 'e2', title: 'Clerk', employer: 'Sample Bank', start: '2018', end: '2020', bullets: [] },
  ],
  education: [{ id: 'd1', school: 'State University', end: '2018', details: [] }],
  certifications: [{ id: 'c1', name: 'Survey licence', date: '2019' }],
  projects: [{ id: 'p1', name: 'Trail Finder', link: 'trail.example.com', bullets: ['Made it.'] }],
};

function open(
  original: StructuredResume = RESUME,
  { startAt, facts = true }: { startAt?: EditorPlace | undefined; facts?: boolean } = {},
) {
  const submit = vi.fn(async (_: StructuredResume): Promise<string | null> => null);
  render(
    <Dialog open>
      <ResumeForm
        original={original}
        pending={false}
        setPending={() => {}}
        kept={undefined}
        onDraft={() => {}}
        submit={submit}
        onDone={() => {}}
        startAt={startAt}
        facts={facts}
      />
    </Dialog>,
  );
  return submit;
}

const field = (name: string, within_ = within(document.body)) =>
  within_.getByRole('textbox', { name }) as HTMLInputElement;
const dates = (job: string) => within(screen.getByRole('group', { name: `Dates of ${job}` }));
const type = (input: HTMLElement, value: string) => {
  fireEvent.focus(input);
  fireEvent.change(input, { target: { value } });
};
const save = () => fireEvent.click(screen.getByRole('button', { name: /^Save/ }));
/** What was sent, once it was. */
async function sent(submit: ReturnType<typeof open>) {
  await waitFor(() => expect(submit).toHaveBeenCalledTimes(1));
  return submit.mock.calls[0]?.[0];
}

const EDITOR = 'Map Editor, Example Maps';
const CLERK = 'Clerk, Sample Bank';
const [job, clerk] = RESUME.experience as [
  StructuredResume['experience'][number],
  StructuredResume['experience'][number],
];
const contact = (change: Partial<StructuredResume['contact']>) => ({
  ...RESUME,
  contact: { ...RESUME.contact, ...change },
});

describe('the base résumé’s facts', () => {
  it.each<[string, () => HTMLElement, string, StructuredResume]>([
    ['the name', () => field('Name'), 'Sam Q. Example', contact({ name: 'Sam Q. Example' })],
    ['the email', () => field('Email'), 'sam@mail.example', contact({ email: 'sam@mail.example' })],
    ['the phone', () => field('Phone'), '206 555 0199', contact({ phone: '206 555 0199' })],
    ['the location', () => field('Location'), 'Austin, TX', contact({ location: 'Austin, TX' })],
    [
      'a link',
      () => field('Link 2'),
      'maps.example.com',
      contact({ links: ['linkedin.com/in/sam-example', 'maps.example.com'] }),
    ],
    [
      'a start date',
      () => field('Start date', dates(CLERK)),
      'Jun 2018',
      { ...RESUME, experience: [job, { ...clerk, start: 'Jun 2018' }] },
    ],
    [
      'an end date',
      () => field('End date', dates(EDITOR)),
      'Jul 2024',
      { ...RESUME, experience: [{ ...job, end: 'Jul 2024' }, clerk] },
    ],
    [
      'a project’s link',
      () => field('Link for Trail Finder'),
      'https://trails.example.com',
      {
        ...RESUME,
        projects: [
          {
            id: 'p1',
            name: 'Trail Finder',
            link: 'https://trails.example.com',
            bullets: ['Made it.'],
          },
        ],
      },
    ],
  ])('saves %s as typed, and nothing else changes', async (_, input, typed, expected) => {
    const submit = open();
    type(input(), `  ${typed} `);
    save();
    expect(await sent(submit)).toEqual(expected);
  });

  it('adds a link and removes one, up to four', async () => {
    const submit = open();
    const add = () => screen.queryByRole('button', { name: 'Add a link' });
    fireEvent.click(add() as HTMLElement);
    type(field('Link 3'), 'github.com/sam-example');
    fireEvent.click(add() as HTMLElement);
    expect(add()).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Remove link 1' }));
    save();
    // The one left blank isn't saved.
    expect(await sent(submit)).toEqual(
      contact({ links: ['sam.example.com', 'github.com/sam-example'] }),
    );
  });

  it('leaves out a detail or a date that was cleared', async () => {
    const submit = open();
    type(field('Phone'), '');
    type(field('End date', dates(CLERK)), ' ');
    save();
    const resume = await sent(submit);
    expect(resume?.contact).not.toHaveProperty('phone');
    expect(resume?.experience[1]).not.toHaveProperty('end');
  });

  it.each(['Present', 'present', 'Now', 'Current'])(
    'takes “%s” for a job that goes on, as the check reads it',
    async (typed) => {
      const { end: _, ...going } = job;
      const submit = open({ ...RESUME, experience: [going, clerk] });
      type(field('End date', dates(EDITOR)), typed);
      save();
      const resume = await sent(submit);
      expect(resume?.experience[0]?.end).toBe(typed);
      const { findings } = resumeFindings(resume, { now: new Date() });
      expect(
        findings.filter((f) => f.where?.field === 'end' && f.section === 'experience'),
      ).toEqual([]);
    },
  );

  it('sends nothing when nothing changed', () => {
    const submit = open();
    save();
    screen.getByText('Nothing changed, so there’s nothing to save.');
    expect(submit).not.toHaveBeenCalled();
  });
});

describe('the help in the form', () => {
  const described = (input: HTMLElement) =>
    document.getElementById(input.getAttribute('aria-describedby') ?? '')?.textContent;

  it('comes once the person goes on, tied to its field, goes when right, and never stops a save', async () => {
    const submit = open();
    const email = field('Email');
    type(email, 'sam@example');
    expect(email.getAttribute('aria-invalid')).toBeNull();
    fireEvent.focus(field('Phone'));
    expect(email.getAttribute('aria-invalid')).toBe('true');
    expect(described(email)).toMatch(/^This doesn’t look like one full email address/);
    type(email, 'sam@example.org');
    expect(email.getAttribute('aria-invalid')).toBeNull();
    type(email, 'sam@example');
    save();
    expect((await sent(submit))?.contact.email).toBe('sam@example');
  });

  it('waits while a button is pressed: it would move the button away', () => {
    open();
    type(field('Link 2'), 'my page');
    fireEvent.focus(screen.getByRole('button', { name: 'Add a link' }));
    expect(field('Link 2').getAttribute('aria-invalid')).toBeNull();
  });

  it.each<[string, () => HTMLElement, string, RegExp]>([
    ['a phone number', () => field('Phone'), '555 01', /^This looks too short/],
    ['a link', () => field('Link 1'), 'my page', /^This doesn’t look like a web address/],
    ['a project’s link', () => field('Link for Trail Finder'), 'my page', /a web address/],
    ['an odd date', () => field('Start date', dates(CLERK)), '01/19', /more than one way/],
    ['a year to come', () => field('End date', dates(CLERK)), '2098', /in the future/],
    ['an end before its start', () => field('End date', dates(CLERK)), '2011', /before the start/],
  ])('says what to look at in %s', (_, input, typed, words) => {
    open();
    type(input(), typed);
    fireEvent.focus(field('Name'));
    expect(described(input())).toMatch(words);
    // Only there.
    expect(document.querySelectorAll('[aria-invalid="true"]')).toHaveLength(1);
  });

  it('asks for a name, which the API takes no résumé without', () => {
    const submit = open();
    type(field('Name'), ' ');
    save();
    expect(screen.getByRole('alert').textContent).toMatch(/^Write your name/);
    expect(described(field('Name'))).toMatch(/^Write your name/);
    expect(submit).not.toHaveBeenCalled();
  });

  it('shows no name where none was found, and still saves the rest', async () => {
    const submit = open(contact({ name: 'Résumé' }));
    expect(field('Name').value).toBe('');
    type(field('Location'), 'Austin, TX');
    save();
    expect(await sent(submit)).toEqual(contact({ name: 'Résumé', location: 'Austin, TX' }));
  });
});

describe('opened from a finding', () => {
  /** Résumés each with one of the findings the facts can clear, and the field it opens at. */
  const one = (change: Partial<StructuredResume['experience'][number]>) => {
    const { start: _, end: __, ...undated } = clerk;
    return { ...RESUME, experience: [job, { ...undated, ...change }] };
  };
  const { email: _e, phone: _p, location: _l, ...bare } = RESUME.contact;
  it.each<[ResumeFindingId, StructuredResume, string]>([
    ['contact-name-missing', contact({ name: 'Résumé' }), 'Name'],
    ['contact-email-missing', { ...RESUME, contact: bare }, 'Email'],
    ['contact-email-invalid', contact({ email: 'sam@example' }), 'Email'],
    ['contact-phone-missing', { ...RESUME, contact: bare }, 'Phone'],
    ['contact-phone-unclear', contact({ phone: '555 01' }), 'Phone'],
    ['contact-location-missing', { ...RESUME, contact: bare }, 'Location'],
    ['contact-links-missing', contact({ links: [] }), 'Add a link'],
    ['link-invalid', contact({ links: ['a.example.com', 'my page'] }), 'Link 2'],
    [
      'link-invalid',
      { ...RESUME, projects: [{ id: 'p1', name: 'Trail Finder', link: 'my page', bullets: [] }] },
      'Link for Trail Finder',
    ],
    ['experience-dates-missing', one({}), 'Start date'],
    ['experience-dates-partial', one({ start: '2018' }), 'End date'],
    ['experience-dates-partial', one({ end: '2018' }), 'Start date'],
    ['dates-reversed', one({ start: '2018', end: '2016' }), 'End date'],
    ['date-unclear', one({ start: '01/19', end: '2020' }), 'Start date'],
    ['date-in-future', one({ start: '2018', end: '2098' }), 'End date'],
    ['employment-overlap', one({ start: 'Jan 2020', end: 'Dec 2022' }), 'Start date'],
  ])('%s: the focus is in its field', (id, resume, name) => {
    const finding = resumeFindings(resume, { now: new Date() }).findings.find((f) => f.id === id);
    if (!finding) throw new Error(`No ${id}`);
    const edit = editFor(finding, resume);
    expect(edit?.label).toMatch(/^Edit (contact details|dates|link)$/);
    open(resume, { startAt: edit?.at });
    const at = document.activeElement as HTMLInputElement;
    expect(at.labels?.[0]?.textContent ?? at.textContent).toBe(name);
    if (finding.section === 'experience') {
      const n = finding.where?.entryIndex ?? 0;
      expect(dates([EDITOR, CLERK][n] as string).getByRole('textbox', { name })).toBe(at);
    }
  });
});

describe('a tailored version’s editor', () => {
  it('has none of these fields, and says they stay', () => {
    open(RESUME, { facts: false });
    const names = screen
      .getAllByRole('textbox')
      .map((el) => (el as HTMLInputElement).labels?.[0]?.textContent);
    expect(names).toEqual([
      'Summary',
      'Group 1',
      'Skills in group 1',
      `Point 1 for ${EDITOR}`,
      'Point 1 for Trail Finder',
    ]);
    expect(screen.queryByRole('button', { name: 'Add a link' })).toBeNull();
    screen.getByText('Your contact details, education, and certifications stay as they are.');
  });

  it('keeps contact details, links and dates as they were in what it saves', async () => {
    const submit = open(RESUME, { facts: false });
    type(field('Summary'), 'My own words.');
    save();
    expect(await sent(submit)).toEqual({ ...RESUME, summary: 'My own words.' });
  });
});

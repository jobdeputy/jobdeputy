import type { StructuredResume } from '@jobdeputy/shared/resume';
import { checkTailored, evidenceText } from '@jobdeputy/shared/resume-checks';
import { type ResumeFindingId, resumeFindings } from '@jobdeputy/shared/resume-findings';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  type Draft,
  draftOf,
  type EditorPlace,
  ResumeForm,
} from '../src/components/jobs/resume-editor.tsx';
import { editFor } from '../src/components/resumes/finding-words.ts';
import { Dialog } from '../src/components/ui/dialog.tsx';

// #1022, #1039: the base résumé's own facts in its editor: contact details, links, jobs, education,
// certifications and projects.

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
  {
    startAt,
    facts = true,
    kept,
  }: { startAt?: EditorPlace | undefined; facts?: boolean; kept?: Draft } = {},
) {
  const submit = vi.fn(async (_: StructuredResume): Promise<string | null> => null);
  render(
    <Dialog open>
      <ResumeForm
        original={original}
        pending={false}
        setPending={() => {}}
        kept={kept}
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
const [project] = RESUME.projects as [StructuredResume['projects'][number]];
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

const entry = (name: string) => within(screen.getByRole('group', { name }));
const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const STUDIED: StructuredResume = {
  ...RESUME,
  education: [
    {
      id: 'd1',
      school: 'State University',
      degree: 'BSc',
      field: 'Geography',
      start: '2014',
      end: '2018',
      details: ['Honours'],
    },
    { id: 'd3', school: 'City College', details: [] },
  ],
  certifications: [
    { id: 'c1', name: 'Survey licence', issuer: 'Example Board', date: '2019' },
    { id: 'c2', name: 'First aid', date: '2020' },
  ],
};
const [uni, college] = STUDIED.education as [
  StructuredResume['education'][number],
  StructuredResume['education'][number],
];
const [licence, aid] = STUDIED.certifications as [
  StructuredResume['certifications'][number],
  StructuredResume['certifications'][number],
];
const UNI = 'BSc at State University';

describe('education and certifications', () => {
  it.each<[string, string, string, string, Partial<StructuredResume>]>([
    [
      'a school',
      UNI,
      'School or university',
      'North University',
      { education: [{ ...uni, school: 'North University' }, college] },
    ],
    ['a degree', UNI, 'Degree', 'BA', { education: [{ ...uni, degree: 'BA' }, college] }],
    [
      'a field of study',
      'City College',
      'Field of study',
      'Drawing',
      { education: [uni, { ...college, field: 'Drawing' }] },
    ],
    [
      'a certification’s name',
      'First aid',
      'Certification',
      'First aid at work',
      { certifications: [licence, { ...aid, name: 'First aid at work' }] },
    ],
    [
      'a start date',
      UNI,
      'Start date',
      'Sep 2014',
      { education: [{ ...uni, start: 'Sep 2014' }, college] },
    ],
    [
      'an end date',
      'City College',
      'End date',
      '2012',
      { education: [uni, { ...college, end: '2012' }] },
    ],
    [
      'an issuer',
      'First aid',
      'Issued by',
      'Sample Clinic',
      { certifications: [licence, { ...aid, issuer: 'Sample Clinic' }] },
    ],
    [
      'a certification’s date',
      'Survey licence',
      'Date',
      'May 2021',
      { certifications: [{ ...licence, date: 'May 2021' }, aid] },
    ],
  ])('saves %s as typed, and nothing else changes', async (_, group, name, typed, change) => {
    const submit = open(STUDIED);
    type(field(name, entry(group)), `  ${typed} `);
    save();
    expect(await sent(submit)).toEqual({ ...STUDIED, ...change });
  });

  it('leaves out a date or an issuer that was cleared', async () => {
    const submit = open(STUDIED);
    type(field('Start date', entry(UNI)), '');
    type(field('Issued by', entry('Survey licence')), ' ');
    save();
    const { start: _, ...undated } = uni;
    const { issuer: __, ...bare } = licence;
    expect(await sent(submit)).toEqual({
      ...STUDIED,
      education: [undated, college],
      certifications: [bare, aid],
    });
  });

  it('adds a school with an ID of its own, and leaves out one left empty', async () => {
    const submit = open(STUDIED);
    click('Add a school');
    click('Add a school');
    type(field('School or university', entry('New school 1')), 'Example Institute');
    type(field('End date', entry('New school 1')), '2022');
    save();
    expect(await sent(submit)).toEqual({
      ...STUDIED,
      education: [
        uni,
        college,
        { id: 'd2', school: 'Example Institute', end: '2022', details: [] },
      ],
    });
  });

  it('removes a school and a certification, and the others keep what they had', async () => {
    const submit = open(STUDIED);
    click(`Remove ${UNI}`);
    click('Remove Survey licence');
    type(field('End date', entry('City College')), '2012');
    save();
    expect(await sent(submit)).toEqual({
      ...STUDIED,
      education: [{ ...college, end: '2012' }],
      certifications: [aid],
    });
  });

  it('takes up to six schools, and no field more than the API does', () => {
    open(STUDIED);
    for (let n = 0; n < 4; n += 1) click('Add a school');
    expect(screen.queryByRole('button', { name: 'Add a school' })).toBeNull();
    const school = entry(UNI);
    expect(field('School or university', school).maxLength).toBe(160);
    expect(field('Degree', school).maxLength).toBe(160);
    expect(field('Field of study', school).maxLength).toBe(160);
    expect(field(`Detail 1 for ${UNI}`, school).maxLength).toBe(300);
    expect(field('Certification', entry('First aid')).maxLength).toBe(160);
    expect(field('Start date', school).maxLength).toBe(40);
    expect(field('End date', school).maxLength).toBe(40);
    expect(field('Issued by', entry('First aid')).maxLength).toBe(120);
    expect(field('Date', entry('First aid')).maxLength).toBe(40);
  });

  it.each([
    ['one in the résumé', UNI, 'School or university', ' '],
    ['a new one with only a date', 'New school 1', 'End date', '2020'],
  ])(
    'asks for the school’s name, which the API takes none without: %s',
    (_, group, name, typed) => {
      const submit = open(STUDIED);
      click('Add a school');
      type(field(name, entry(group)), typed);
      save();
      expect(screen.getByRole('alert').textContent).toMatch(/^Write the school’s name/);
      const school = field('School or university', entry(group));
      expect(school.getAttribute('aria-invalid')).toBe('true');
      expect(
        document.getElementById(school.getAttribute('aria-describedby') ?? '')?.textContent,
      ).toMatch(/^Write the school’s name/);
      expect(submit).not.toHaveBeenCalled();
    },
  );

  it.each([
    ['an end before its start', 'End date', '2011', /before the start/],
    ['an odd date', 'Start date', '09/14', /more than one way/],
  ])(
    'says what to look at in %s, at that school only, and still saves',
    async (_, name, typed, words) => {
      const submit = open(STUDIED);
      // The one above is gone: the help still finds its own school.
      click('Remove City College');
      click('Add a school');
      type(field('School or university', entry('New school 1')), 'Example Institute');
      const input = field(name, entry(UNI));
      type(input, typed);
      fireEvent.focus(field('Name'));
      expect(
        document.getElementById(input.getAttribute('aria-describedby') ?? '')?.textContent,
      ).toMatch(words);
      // Advice, not a mistake: only there, and never marked as an error.
      expect(screen.getAllByText(words)).toHaveLength(1);
      expect(document.querySelectorAll('[aria-invalid="true"]')).toHaveLength(0);
      save();
      expect((await sent(submit))?.education).toHaveLength(2);
    },
  );

  it('adds a certification, and leaves out one left empty', async () => {
    const submit = open({ ...STUDIED, certifications: [] });
    click('Add a certification');
    click('Add a certification');
    const added = entry('New certification 1');
    type(field('Certification', added), ' Example Mapping Certificate ');
    type(field('Issued by', added), 'Example Board');
    type(field('Date', added), '2023');
    save();
    expect(await sent(submit)).toEqual({
      ...STUDIED,
      certifications: [
        {
          id: 'c1',
          name: 'Example Mapping Certificate',
          issuer: 'Example Board',
          date: '2023',
        },
      ],
    });
  });

  it('adds a school with its degree, and changes and removes details', async () => {
    const submit = open(STUDIED);
    click(`Remove detail 1 from ${UNI}`);
    click(`Add a detail to ${UNI}`);
    type(field(`Detail 1 for ${UNI}`), ' Thesis on river maps ');
    click('Add a school');
    const added = entry('New school 1');
    type(field('School or university', added), 'Example Institute');
    type(field('Degree', added), 'MSc');
    type(field('Field of study', added), 'Cartography');
    save();
    expect(await sent(submit)).toEqual({
      ...STUDIED,
      education: [
        { ...uni, details: ['Thesis on river maps'] },
        college,
        {
          id: 'd2',
          school: 'Example Institute',
          degree: 'MSc',
          field: 'Cartography',
          details: [],
        },
      ],
    });
  });

  it('takes up to four details and ten certifications', () => {
    open(STUDIED);
    for (let n = 0; n < 3; n += 1) click(`Add a detail to ${UNI}`);
    expect(screen.queryByRole('button', { name: `Add a detail to ${UNI}` })).toBeNull();
    for (let n = 0; n < 8; n += 1) click('Add a certification');
    expect(screen.queryByRole('button', { name: 'Add a certification' })).toBeNull();
  });

  it.each([
    ['one in the résumé', 'First aid', 'Certification', ''],
    ['a new one with only an issuer', 'New certification 1', 'Issued by', 'Example Board'],
  ])('asks for a certification’s name: %s', (_, group, name, typed) => {
    const submit = open(STUDIED);
    click('Add a certification');
    type(field(name, entry(group)), typed);
    save();
    expect(screen.getByRole('alert').textContent).toMatch(/^A certification needs its name/);
    expect(field('Certification', entry(group)).getAttribute('aria-invalid')).toBe('true');
    expect(submit).not.toHaveBeenCalled();
  });
});

describe('jobs and projects', () => {
  it.each<[string, string, string, string, Partial<StructuredResume>]>([
    ['a title', CLERK, 'Job title', 'Teller', { experience: [job, { ...clerk, title: 'Teller' }] }],
    [
      'an employer',
      EDITOR,
      'Employer',
      'Sample Atlas',
      { experience: [{ ...job, employer: 'Sample Atlas' }, clerk] },
    ],
    [
      'a job’s place',
      CLERK,
      'Job location',
      'Austin, TX',
      { experience: [job, { ...clerk, location: 'Austin, TX' }] },
    ],
    [
      'a project’s name',
      'Trail Finder',
      'Project name',
      'Path Finder',
      { projects: [{ ...project, name: 'Path Finder' }] },
    ],
  ])('saves %s as typed, and nothing else changes', async (_, group, name, typed, change) => {
    const submit = open();
    type(field(name, entry(group)), `  ${typed} `);
    save();
    expect(await sent(submit)).toEqual({ ...RESUME, ...change });
  });

  it('adds the first job, with its dates and points, and leaves out one left empty', async () => {
    const submit = open({ ...RESUME, experience: [] });
    click('Add a job');
    click('Add a job');
    const added = entry('New job 1');
    type(field('Job title', added), 'Volunteer');
    type(field('Employer', added), 'Example Library');
    type(field('Start date', added), 'Jan 2022');
    type(field('End date', added), 'Present');
    type(field('Point 1 for New job 1', added), 'Shelved 200 books a week.');
    fireEvent.click(added.getByRole('button', { name: 'Add a point to New job 1' }));
    save();
    expect(await sent(submit)).toEqual({
      ...RESUME,
      experience: [
        {
          id: 'e1',
          title: 'Volunteer',
          employer: 'Example Library',
          start: 'Jan 2022',
          end: 'Present',
          bullets: ['Shelved 200 books a week.'],
        },
      ],
    });
  });

  it.each([
    ['newer than all', 'Jan 2024', ['e3', 'e1', 'e2']],
    ['between two', '06/2020', ['e1', 'e3', 'e2']],
    ['older than all', '2010', ['e1', 'e2', 'e3']],
    ['with no start', '', ['e1', 'e2', 'e3']],
    ['with a start that can’t be read', 'a while ago', ['e1', 'e2', 'e3']],
  ])('puts an added job above the ones that started before it: %s', async (_, start, ids) => {
    const submit = open();
    click('Add a job');
    const added = entry('New job 1');
    type(field('Job title', added), 'Guide');
    type(field('Employer', added), 'Self-employed');
    type(field('Start date', added), start);
    save();
    const resume = await sent(submit);
    expect(resume?.experience.map(({ id }) => id)).toEqual(ids);
    // The others are as they were.
    expect(resume?.experience.filter(({ id }) => id !== 'e3')).toEqual(RESUME.experience);
  });

  it('removes a job, and the others keep what they had and what was typed', async () => {
    const submit = open();
    type(field('End date', dates(CLERK)), 'May 2020');
    click(`Remove ${EDITOR}`);
    save();
    expect(await sent(submit)).toEqual({
      ...RESUME,
      experience: [{ ...clerk, end: 'May 2020' }],
    });
  });

  it('adds a project and removes one', async () => {
    const submit = open();
    click('Add a project');
    type(field('Project name', entry('New project 1')), 'Bird Map');
    type(field('Link for New project 1'), 'birds.example.com');
    type(field('Point 1 for New project 1'), 'Mapped 30 birds.');
    click('Remove Trail Finder');
    save();
    expect(await sent(submit)).toEqual({
      ...RESUME,
      projects: [
        { id: 'p2', name: 'Bird Map', link: 'birds.example.com', bullets: ['Mapped 30 birds.'] },
      ],
    });
  });

  it.each([
    ['a title cleared', CLERK, 'Job title', ' ', 'Job title', /^A job needs its title/],
    ['an employer cleared', EDITOR, 'Employer', '', 'Employer', /^A job needs its employer/],
    [
      'a new job with only a title',
      'New job 1',
      'Job title',
      'Guide',
      'Employer',
      /^A job needs its employer/,
    ],
    [
      'a new job with only a point',
      'New job 1',
      'Point 1 for New job 1',
      'Led walks.',
      'Job title',
      /^A job needs its title/,
    ],
    [
      'a project’s name cleared',
      'Trail Finder',
      'Project name',
      '',
      'Project name',
      /^A project needs its name/,
    ],
  ])('asks for what the API takes no entry without: %s', (_, group, name, typed, needed, words) => {
    const submit = open();
    click('Add a job');
    type(field(name, entry(group)), typed);
    save();
    expect(screen.getByRole('alert').textContent).toMatch(words);
    const input = field(needed, entry(group));
    expect(input.getAttribute('aria-invalid')).toBe('true');
    expect(
      document.getElementById(input.getAttribute('aria-describedby') ?? '')?.textContent,
    ).toMatch(words);
    expect(submit).not.toHaveBeenCalled();
  });

  it('gives help at the right job once one above it is gone', () => {
    open();
    click(`Remove ${EDITOR}`);
    const end = field('End date', dates(CLERK));
    type(end, '2011');
    fireEvent.focus(field('Name'));
    expect(
      document.getElementById(end.getAttribute('aria-describedby') ?? '')?.textContent,
    ).toMatch(/before the start/);
  });

  it('takes up to twelve jobs and eight projects, and no field more than the API does', () => {
    open();
    for (let n = 0; n < 10; n += 1) click('Add a job');
    for (let n = 0; n < 7; n += 1) click('Add a project');
    expect(screen.queryByRole('button', { name: 'Add a job' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Add a project' })).toBeNull();
    const added = entry('New job 1');
    for (const name of ['Job title', 'Employer', 'Job location']) {
      expect(field(name, added).maxLength, name).toBe(120);
    }
    expect(field('Start date', added).maxLength).toBe(40);
    expect(field('Project name', entry('Trail Finder')).maxLength).toBe(120);
  });
});

describe('what counts as proof of a skill in the honesty checks (#1022)', () => {
  const NONE = { ...RESUME, experience: [], education: [], certifications: [], projects: [] };

  it('takes typed titles, degrees and certifications exactly as uploaded ones', async () => {
    const submit = open(NONE);
    click('Add a job');
    type(field('Job title', entry('New job 1')), 'Kubernetes Engineer');
    type(field('Employer', entry('New job 1')), 'Example Maps');
    click('Add a school');
    type(field('School or university', entry('New school 1')), 'State University');
    type(field('Degree', entry('New school 1')), 'BSc');
    type(field('Field of study', entry('New school 1')), 'Robotics');
    click('Add a detail to New school 1');
    type(field('Detail 1 for New school 1'), 'Thesis in Fortran');
    click('Add a certification');
    type(field('Certification', entry('New certification 1')), 'Example Terraform Certificate');
    save();
    const typed = await sent(submit);
    if (!typed) throw new Error('nothing sent');
    const uploaded: StructuredResume = {
      ...NONE,
      experience: [
        { id: 'e1', title: 'Kubernetes Engineer', employer: 'Example Maps', bullets: [] },
      ],
      education: [
        {
          id: 'd1',
          school: 'State University',
          degree: 'BSc',
          field: 'Robotics',
          details: ['Thesis in Fortran'],
        },
      ],
      certifications: [{ id: 'c1', name: 'Example Terraform Certificate' }],
    };
    expect(evidenceText(typed, [])).toBe(evidenceText(uploaded, []));
    for (const words of [
      'Kubernetes Engineer',
      'BSc',
      'Robotics',
      'Thesis in Fortran',
      'Example Terraform Certificate',
    ]) {
      expect(evidenceText(typed, []).split('\n')).toContain(words);
    }
    // A tailored version may now list the skill, and could not before.
    const parts = {
      summary: 'Draws maps.',
      skills: [{ group: 'Tools', items: ['Terraform'] }],
      experience: [],
      projects: [],
    };
    expect(checkTailored(typed, parts, [], [])).toEqual([]);
    expect(checkTailored(NONE, parts, [], []).map(({ kind }) => kind)).toEqual([
      'unsupported-skill',
    ]);
  });

  it('takes no employer, school, issuer, place, date or link typed as proof', async () => {
    const submit = open(STUDIED);
    const inputs = [
      ...[EDITOR, CLERK].flatMap((name) =>
        ['Employer', 'Job location', 'Start date', 'End date'].map((f) => field(f, entry(name))),
      ),
      ...[UNI, 'City College'].flatMap((name) =>
        ['School or university', 'Start date', 'End date'].map((f) => field(f, entry(name))),
      ),
      ...['Survey licence', 'First aid'].flatMap((name) =>
        ['Issued by', 'Date'].map((f) => field(f, entry(name))),
      ),
      field('Link for Trail Finder'),
    ];
    for (const input of inputs) type(input, 'Kubernetes');
    save();
    const resume = await sent(submit);
    if (!resume) throw new Error('nothing sent');
    expect(JSON.stringify(resume).match(/Kubernetes/g)).toHaveLength(inputs.length);
    expect(evidenceText(resume, [])).toBe(evidenceText(STUDIED, []));
  });

  it('says that what is written is used, by the jobs and by the education', () => {
    open();
    screen.getByText(/^Your deputy tailors résumés from what you write here, so it should be true/);
    screen.getByText(/^Your deputy tailors résumés from your degrees and certifications too/);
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

  it.each<[string, () => HTMLElement, string, RegExp, 'wrong'?]>([
    ['a phone number', () => field('Phone'), '555 01', /^This looks too short/],
    ['a link', () => field('Link 1'), 'my page', /^This doesn’t look like a web address/, 'wrong'],
    ['a project’s link', () => field('Link for Trail Finder'), 'my page', /a web address/, 'wrong'],
    ['an odd date', () => field('Start date', dates(CLERK)), '01/19', /more than one way/],
    ['a year to come', () => field('End date', dates(CLERK)), '2098', /in the future/],
    ['an end before its start', () => field('End date', dates(CLERK)), '2011', /before the start/],
  ])(
    'says what to look at in %s, as an error only where it is wrong as written',
    (_, input, typed, words, wrong) => {
      open();
      type(input(), typed);
      fireEvent.focus(field('Name'));
      // In place of the field's usual hint, and only there.
      expect(described(input())).toMatch(words);
      expect(screen.getAllByText(words)).toHaveLength(1);
      expect(document.querySelectorAll('[aria-invalid="true"]')).toHaveLength(wrong ? 1 : 0);
      expect(input().getAttribute('aria-invalid')).toBe(wrong ? 'true' : null);
    },
  );

  it('asks for a name, which the API takes no résumé without', () => {
    const submit = open();
    type(field('Name'), ' ');
    save();
    expect(screen.getByRole('alert').textContent).toMatch(/^Write your name/);
    expect(described(field('Name'))).toMatch(/^Write your name/);
    expect(field('Name').getAttribute('aria-invalid')).toBe('true');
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
  const EMPTY: StructuredResume = {
    contact: { name: 'Résumé', links: [] },
    skills: [],
    experience: [],
    education: [],
    certifications: [],
    projects: [],
  };
  it.each<[ResumeFindingId, StructuredResume, string]>([
    ['resume-empty', EMPTY, 'Name'],
    ['experience-empty', { ...RESUME, experience: [] }, 'Add a job'],
    ['employment-gap', one({ start: '2015', end: 'Mar 2018' }), 'Add a job'],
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
    ['education-empty', { ...RESUME, education: [] }, 'Add a school'],
    ['education-dates-missing', { ...STUDIED, education: [uni, college] }, 'End date'],
    ['dates-reversed', { ...STUDIED, education: [{ ...uni, end: '2011' }] }, 'End date'],
    ['date-unclear', { ...STUDIED, education: [{ ...uni, start: '09/14' }] }, 'Start date'],
  ])('%s: the focus is in its field', (id, resume, name) => {
    const finding = resumeFindings(resume, { now: new Date() }).findings.find((f) => f.id === id);
    if (!finding) throw new Error(`No ${id}`);
    const edit = editFor(finding, resume);
    expect(edit?.label).toMatch(/^Edit (résumé|contact details|experience|dates|link|education)$/);
    open(resume, { startAt: edit?.at });
    const at = document.activeElement as HTMLInputElement;
    expect(at.labels?.[0]?.textContent ?? at.textContent).toBe(name);
    if (finding.section === 'experience' && name !== 'Add a job') {
      const n = finding.where?.entryIndex ?? 0;
      expect(dates([EDITOR, CLERK][n] as string).getByRole('textbox', { name })).toBe(at);
    }
    if (finding.section === 'education' && finding.where) {
      const n = finding.where.entryIndex ?? 0;
      expect(entry([UNI, 'City College'][n] as string).getByRole('textbox', { name })).toBe(at);
    }
  });
});

it('opens where a job is added when the finding’s own was removed in a kept draft', () => {
  const draft = draftOf(RESUME, true);
  open(RESUME, {
    startAt: { part: 'experience', entry: 1, field: 'end' },
    kept: { ...draft, experience: draft.experience.slice(0, 1) },
  });
  expect(document.activeElement?.textContent).toBe('Add a job');
});

it.each<[ResumeFindingId, StructuredResume]>([
  ['experience-empty', { ...RESUME, experience: [] }],
  [
    'employment-gap',
    { ...RESUME, education: [], experience: [job, { ...clerk, end: 'Mar 2018' }] },
  ],
])('%s is gone once a job is added', async (id, resume) => {
  const has = (one?: StructuredResume) =>
    resumeFindings(one, { now: new Date() }).findings.some((f) => f.id === id);
  expect(has(resume)).toBe(true);
  const submit = open(resume);
  click('Add a job');
  const added = entry('New job 1');
  type(field('Job title', added), 'Guide');
  type(field('Employer', added), 'Self-employed');
  type(field('Start date', added), 'Apr 2018');
  type(field('End date', added), 'Feb 2021');
  save();
  expect(has(await sent(submit))).toBe(false);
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
    const buttons = screen
      .getAllByRole('button')
      .map((el) => el.getAttribute('aria-label') ?? el.textContent);
    expect(buttons).toEqual([
      'Remove Group 1',
      'Add a group',
      `Remove point 1 from ${EDITOR}`,
      `Add a point to ${EDITOR}`,
      `Add a point to ${CLERK}`,
      'Remove point 1 from Trail Finder',
      'Add a point to Trail Finder',
      'Save as a new version',
      'Cancel',
    ]);
    screen.getByText('Your contact details, education, and certifications stay as they are.');
  });

  it('keeps contact details, links, dates and education as they were in what it saves', async () => {
    const submit = open(STUDIED, { facts: false });
    type(field('Summary'), 'My own words.');
    save();
    expect(await sent(submit)).toEqual({ ...STUDIED, summary: 'My own words.' });
  });

  it('shows no jobs or projects part where the résumé has none', () => {
    open({ ...RESUME, experience: [], projects: [] }, { facts: false });
    expect(screen.queryByText('Experience')).toBeNull();
    expect(screen.queryByText('Projects')).toBeNull();
  });
});

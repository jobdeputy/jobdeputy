import type { StructuredResume } from '@jobdeputy/shared/resume';
import {
  type FindingSeverity,
  MAX_FINDINGS,
  RESUME_FINDINGS,
  type ResumeFinding,
  type ResumeFindingId,
  resumeFindings,
} from '@jobdeputy/shared/resume-findings';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { countsLine, editFor, findingWords } from '../src/components/resumes/finding-words.ts';
import { Findings } from '../src/components/resumes/resume-check.tsx';
import { ResumesPage } from '../src/components/resumes/resumes-page.tsx';
import { ApiError } from '../src/lib/api/client.ts';
import { markUploadedHere, type StartedUpload } from '../src/lib/api/documents.ts';
import { createFakeApi, tidyResume } from '../src/lib/api/fake.ts';
import { ApiContext } from '../src/lib/api/index.ts';

afterEach(cleanup);

/** A made-up résumé with a job, a school and a project for each finding to point at. */
const RESUME: StructuredResume = {
  contact: {
    name: 'Sam Example',
    email: 'sam@example',
    phone: '555 01',
    links: ['my portfolio'],
  },
  summary: 'A team player.',
  skills: [{ group: 'Tools', items: ['GraphQL', 'Terraform'] }],
  experience: [
    {
      id: 'e1',
      title: 'Map Editor',
      employer: 'Example Maps',
      start: '01/19',
      end: 'Mar 2099',
      bullets: ['Drew maps.', 'Drew charts.', 'Drew plans.'],
    },
    { id: 'e2', title: 'Clerk', employer: 'Sample Bank', bullets: [] },
  ],
  education: [{ id: 'd1', school: 'State University', degree: 'BSc', details: [] }],
  certifications: [],
  projects: [{ id: 'p1', name: 'Trail Finder', link: 'see my site', bullets: ['Made it.'] }],
};

type Sample = Omit<ResumeFinding, 'id' | 'severity'> & { says: string };
const job = { entryIndex: 0, field: 'bullets' } as const;
const point = { entryIndex: 0, bulletIndex: 1 } as const;

/** Every finding, as the rules give it, and what it says. */
const SAMPLES: Record<ResumeFindingId, Sample> = {
  'resume-empty': { section: 'resume', says: 'No words were found' },
  'contact-name-missing': {
    section: 'contact',
    where: { field: 'name' },
    says: 'Your name isn’t in',
  },
  'contact-email-missing': {
    section: 'contact',
    where: { field: 'email' },
    says: 'have no email address',
  },
  'contact-email-invalid': {
    section: 'contact',
    where: { field: 'email' },
    says: '“sam@example” in your contact details',
  },
  'contact-phone-missing': {
    section: 'contact',
    where: { field: 'phone' },
    says: 'have no phone number',
  },
  'link-invalid': {
    section: 'contact',
    where: { field: 'links', entryIndex: 0 },
    says: 'The link “my portfolio” in your contact details',
  },
  'skills-empty': { section: 'skills', says: 'no skills section' },
  'experience-dates-missing': {
    section: 'experience',
    where: { entryIndex: 1, field: 'start' },
    says: 'Clerk at Sample Bank has no dates.',
  },
  'dates-reversed': {
    section: 'experience',
    where: { entryIndex: 1, field: 'end' },
    says: 'Clerk at Sample Bank ends before it starts.',
  },
  'contact-phone-unclear': {
    section: 'contact',
    where: { field: 'phone' },
    says: 'The phone number “555 01”',
  },
  'contact-location-missing': {
    section: 'contact',
    where: { field: 'location' },
    says: 'don’t say where you are',
  },
  'summary-missing': { section: 'summary', says: 'There is no summary.' },
  'summary-long': {
    section: 'summary',
    data: { words: 95, limit: 80 },
    says: 'Your summary is 95 words long. Up to 80',
  },
  'skills-not-listed': {
    section: 'skills',
    data: { count: 12, names: ['Go', 'Rust'] },
    says: 'Your points mention Go, Rust, and 10 more, but your skills section doesn’t list them.',
  },
  'experience-empty': { section: 'experience', says: 'There are no jobs listed.' },
  'experience-dates-partial': {
    section: 'experience',
    where: { entryIndex: 0, field: 'end' },
    says: 'Map Editor at Example Maps has a start date but no end date.',
  },
  'date-unclear': {
    section: 'experience',
    where: { entryIndex: 0, field: 'start' },
    says: 'The start date of Map Editor at Example Maps, “01/19”,',
  },
  'date-in-future': {
    section: 'experience',
    where: { entryIndex: 0, field: 'end' },
    says: 'The end date of Map Editor at Example Maps, “Mar 2099”, is in the future.',
  },
  'bullets-missing': {
    section: 'experience',
    where: { entryIndex: 1, field: 'bullets' },
    says: 'Clerk at Sample Bank has no points yet.',
  },
  'bullets-many': {
    section: 'experience',
    where: job,
    data: { count: 9, limit: 8 },
    says: 'Map Editor at Example Maps has 9 points. Up to 8',
  },
  'bullets-without-number': {
    section: 'experience',
    where: job,
    data: { count: 2, of: 3 },
    says: '2 of the 3 points under Map Editor at Example Maps have no number',
  },
  'bullets-repeated-opening': {
    section: 'experience',
    where: job,
    data: { count: 3, of: 3, phrase: 'drew' },
    says: '3 points under Map Editor at Example Maps start with “drew”.',
  },
  'bullet-long': {
    section: 'projects',
    where: point,
    data: { words: 41, limit: 35 },
    says: 'Point 2 under Trail Finder is 41 words long. Up to 35',
  },
  'bullet-weak-opening': {
    section: 'experience',
    where: point,
    data: { phrase: 'worked on' },
    says: 'Point 2 under Map Editor at Example Maps starts with “worked on”.',
  },
  'first-person': {
    section: 'experience',
    where: point,
    says: 'Point 2 under Map Editor at Example Maps uses a word such as “I” or “my”.',
  },
  cliche: {
    section: 'summary',
    data: { phrase: 'team player' },
    says: 'Your summary says “team player”.',
  },
  'length-short': {
    section: 'resume',
    data: { words: 133, limit: 250 },
    says: 'has 133 words in all. Most have at least 250',
  },
  'length-long': {
    section: 'resume',
    data: { words: 1300, limit: 1200 },
    says: 'has 1,300 words in all. Up to 1,200',
  },
  'contact-links-missing': { section: 'contact', where: { field: 'links' }, says: 'have no links' },
  'skills-not-shown': {
    section: 'skills',
    where: { entryIndex: 0, bulletIndex: 0, field: 'items' },
    data: { count: 1, names: ['GraphQL'] },
    says: 'Your skills section lists GraphQL, but no job or project mentions it.',
  },
  'employment-gap': {
    section: 'experience',
    where: { entryIndex: 0, field: 'start' },
    data: { months: 8, otherEntryIndex: 1 },
    says: 'There are 8 months between Clerk at Sample Bank and Map Editor at Example Maps.',
  },
  'employment-overlap': {
    section: 'experience',
    where: { entryIndex: 0, field: 'start' },
    data: { months: 3, otherEntryIndex: 1 },
    says: 'Clerk at Sample Bank and Map Editor at Example Maps overlap by 3 months.',
  },
  'education-empty': { section: 'education', says: 'No education is listed.' },
  'education-dates-missing': {
    section: 'education',
    where: { entryIndex: 0, field: 'end' },
    says: 'BSc at State University has no date.',
  },
};
const IDS = Object.keys(RESUME_FINDINGS) as ResumeFindingId[];
const sample = (id: ResumeFindingId, change: Partial<ResumeFinding> = {}): ResumeFinding => {
  const { says: _, ...rest } = SAMPLES[id];
  return { id, severity: RESUME_FINDINGS[id], ...rest, ...change };
};

/** Each finding's button. A new finding has none here until someone chooses where it is changed. */
const IN_EDITOR: Partial<Record<ResumeFindingId, string>> = {
  'resume-empty': 'Edit résumé',
  'experience-empty': 'Edit experience',
  'employment-gap': 'Edit experience',
  'contact-name-missing': 'Edit contact details',
  'contact-email-missing': 'Edit contact details',
  'contact-email-invalid': 'Edit contact details',
  'contact-phone-missing': 'Edit contact details',
  'contact-phone-unclear': 'Edit contact details',
  'contact-location-missing': 'Edit contact details',
  'contact-links-missing': 'Edit contact details',
  'link-invalid': 'Edit contact details',
  'summary-missing': 'Edit summary',
  'summary-long': 'Edit summary',
  cliche: 'Edit summary',
  'skills-empty': 'Edit skills',
  'skills-not-listed': 'Edit skills',
  'skills-not-shown': 'Edit skills',
  'experience-dates-missing': 'Edit dates',
  'experience-dates-partial': 'Edit dates',
  'dates-reversed': 'Edit dates',
  'date-unclear': 'Edit dates',
  'date-in-future': 'Edit dates',
  'employment-overlap': 'Edit dates',
  'education-empty': 'Edit education',
  'education-dates-missing': 'Edit education',
  'bullets-missing': 'Edit points',
  'bullets-many': 'Edit points',
  'bullets-without-number': 'Edit points',
  'bullets-repeated-opening': 'Edit points',
  'bullet-long': 'Edit point 2',
  'bullet-weak-opening': 'Edit point 2',
  'first-person': 'Edit point 2',
  'length-short': 'Edit résumé',
  'length-long': 'Edit résumé',
};

describe('a finding’s words (#1022)', () => {
  it.each(IDS)('%s says what and where', (id) => {
    const words = findingWords(sample(id), RESUME);
    expect(words).toContain(SAMPLES[id].says);
    // Every slot filled, and nothing that judges the person.
    expect(words).not.toMatch(/[{}]|undefined|“”/);
    expect(words).not.toMatch(/\b(bad|weak|poor|wrong|score|grade)\b|%/i);
    // Nor a word that would claim more than the résumé says ("helped with" is not "led").
    expect(words).not.toMatch(/\b(led|managed|headed|spearheaded)\b/i);
  });

  it('has its other forms: one of a kind, a project’s link, no start date, a point in a job', () => {
    const says = (id: ResumeFindingId, change: Partial<ResumeFinding>) =>
      findingWords(sample(id, change), RESUME);
    expect(says('bullets-without-number', { data: { count: 1, of: 1 } })).toContain(
      'The only point under Map Editor at Example Maps has no number',
    );
    expect(says('bullets-without-number', { data: { count: 3, of: 3 } })).toContain(
      'None of the 3 points under Map Editor at Example Maps has a number',
    );
    expect(says('skills-not-listed', { data: { count: 1, names: ['Go'] } })).toBe(
      'Your points mention Go, but your skills section doesn’t list it.',
    );
    expect(says('skills-not-shown', { data: { count: 2, names: ['GraphQL', 'Go'] } })).toBe(
      'Your skills section lists GraphQL and Go, but no job or project mentions them.',
    );
    expect(says('length-short', { data: { words: 1, limit: 250 } })).toContain('has 1 word in all');
    expect(
      says('link-invalid', { section: 'projects', where: { entryIndex: 0, field: 'link' } }),
    ).toContain('The link “see my site” in Trail Finder');
    expect(says('experience-dates-partial', { where: { entryIndex: 0, field: 'start' } })).toBe(
      'Map Editor at Example Maps has an end date but no start date.',
    );
    expect(says('cliche', { section: 'experience', where: point })).toContain('Point 2 under Map');
  });

  it('tells two alike jobs apart, and never reads a résumé’s words as a template', () => {
    const [first] = RESUME.experience;
    if (!first) throw new Error('no job');
    const twice = { ...RESUME, experience: [first, { ...first, title: 'Map Editor' }] };
    expect(findingWords(sample('bullets-missing', { where: { entryIndex: 1 } }), twice)).toContain(
      'Map Editor at Example Maps (2)',
    );
    const odd = { ...RESUME, experience: [{ ...first, title: '{employer} {count}' }] };
    expect(findingWords(sample('bullets-many'), odd)).toContain('{employer} {count} at Example');
  });
});

describe('where a finding is changed', () => {
  it('opens the editor for every finding', () => {
    expect(Object.keys(IN_EDITOR).sort()).toEqual([...IDS].sort());
    for (const id of IDS) expect(editFor(sample(id), RESUME).label, id).toBe(IN_EDITOR[id]);
  });

  it.each<ResumeFindingId>([
    'dates-reversed',
    'date-unclear',
    'date-in-future',
    'education-dates-missing',
  ])('%s about a school opens its date', (id) => {
    const school = { section: 'education', where: { entryIndex: 0, field: 'end' } } as const;
    expect(editFor(sample(id, school), RESUME)).toEqual({
      label: 'Edit education',
      of: 'for BSc at State University',
      at: { part: 'education', entry: 0, field: 'end' },
    });
  });

  it('opens it at the place', () => {
    expect(editFor(sample('cliche'), RESUME)?.at).toEqual({ part: 'summary' });
    expect(editFor(sample('skills-not-shown'), RESUME)?.at).toEqual({ part: 'skills', entry: 0 });
    expect(editFor(sample('bullet-long'), RESUME)).toEqual({
      label: 'Edit point 2',
      of: 'under Trail Finder',
      at: { part: 'projects', entry: 0, point: 1 },
    });
    expect(editFor(sample('link-invalid'), RESUME)).toEqual({
      label: 'Edit contact details',
      of: 'at your links',
      at: { part: 'contact', entry: 0, field: 'links' },
    });
    expect(editFor(sample('experience-dates-missing'), RESUME)).toEqual({
      label: 'Edit dates',
      of: 'of Clerk at Sample Bank',
      at: { part: 'experience', entry: 1, field: 'start' },
    });
    const link = { section: 'projects', where: { entryIndex: 0, field: 'link' } } as const;
    expect(editFor(sample('link-invalid', link), RESUME)).toEqual({
      label: 'Edit link',
      of: 'of Trail Finder',
      at: { part: 'projects', entry: 0, field: 'link' },
    });
    expect(editFor(sample('length-short'), RESUME)).toEqual({ label: 'Edit résumé' });
    expect(editFor(sample('experience-empty'), RESUME).at).toEqual({
      part: 'experience',
      field: 'add',
    });
    // Two gaps have buttons told apart.
    expect(editFor(sample('employment-gap'), RESUME)).toEqual({
      label: 'Edit experience',
      of: 'before Map Editor at Example Maps',
      at: { part: 'experience', entry: 0, field: 'add' },
    });
  });
});

describe('the line of counts', () => {
  it.each([
    [{ fix: 2, improve: 5, note: 1 }, '2 things to fix, 5 to improve, 1 to note.'],
    [{ fix: 1, improve: 0, note: 0 }, '1 thing to fix.'],
    [{ fix: 0, improve: 1, note: 0 }, 'Nothing to fix, 1 to improve.'],
    [
      { fix: 0, improve: 0, note: 0 },
      'Nothing to fix. The check found nothing to change in this résumé.',
    ],
  ])('%o', (counts, words) => {
    expect(countsLine(counts satisfies Record<FindingSeverity, number>)).toBe(words);
  });
});

describe('the list', () => {
  const groups = () => screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent);

  it('groups the findings under real headings, with where each is changed', () => {
    const onEdit = vi.fn();
    // With a gap between the two jobs.
    const [first, second] = RESUME.experience;
    const [school] = RESUME.education;
    if (!first || !second || !school) throw new Error('no job or school');
    const resume = {
      ...RESUME,
      experience: [
        { ...first, start: 'Mar 2021', end: 'Present' },
        { ...second, start: 'Jan 2015', end: 'Mar 2018' },
      ],
      education: [
        school,
        { ...school, id: 'd2', school: 'City College', start: '2014', end: '2011' },
      ],
    };
    render(<Findings resume={resume} onEdit={onEdit} />);
    expect(groups()).toEqual(['To fix', 'Could be better', 'Worth a look']);
    const fix = within(screen.getByRole('list', { name: 'To fix' }));
    const email = fix.getByText(/doesn’t look like one full email/).closest('li');
    expect(email?.textContent).not.toContain('own file');
    within(email as HTMLElement).getByRole('button', {
      name: 'Edit contact details at your email',
    });
    const dates = fix.getByText('BSc at City College ends before it starts. Check both dates.');
    within(dates.closest('li') as HTMLElement).getByRole('button', {
      name: 'Edit education for BSc at City College',
    });
    const note = within(screen.getByRole('list', { name: 'Worth a look' }));
    const gap = note.getByText(/^There are \d+ months between Clerk/).closest('li');
    within(gap as HTMLElement).getByRole('button', {
      name: 'Edit experience before Map Editor at Example Maps',
    });
    // Everything found can be changed here: nothing sends the person back to their file.
    expect(screen.queryByText(/your own file/)).toBeNull();
    for (const item of screen.getAllByRole('listitem')) within(item).getByRole('button');
    const open = screen.getAllByRole('button', {
      name: 'Edit points under Map Editor at Example Maps',
    })[0] as HTMLElement;
    fireEvent.click(open);
    expect(onEdit).toHaveBeenCalledWith(open, {
      part: 'experience',
      entry: 0,
      point: undefined,
    });
  });

  it('shows a long group’s first five, and the rest when asked', () => {
    render(<Findings resume={RESUME} onEdit={() => {}} />);
    const list = () =>
      within(screen.getByRole('list', { name: 'Could be better' })).getAllByRole('listitem').length;
    expect(list()).toBe(5);
    const more = screen.getByRole('button', { name: /^Show \d+ more$/ });
    expect(more.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(more);
    expect(list()).toBeGreaterThan(5);
    fireEvent.click(screen.getByRole('button', { name: 'Show fewer' }));
    expect(list()).toBe(5);
  });

  it('says how many more there are than the list holds', () => {
    const [first] = RESUME.experience;
    if (!first) throw new Error('no job');
    const many: StructuredResume = {
      ...RESUME,
      experience: Array.from({ length: 12 }, (_, i) => ({
        ...first,
        id: `e${i}`,
        bullets: Array.from({ length: 10 }, () => 'Worked on the map with my team for the city.'),
      })),
    };
    const { counts } = resumeFindings(many, { now: new Date() });
    const beyond = counts.fix + counts.improve + counts.note - MAX_FINDINGS;
    expect(beyond).toBeGreaterThan(0);
    render(<Findings resume={many} onEdit={() => {}} />);
    // The page's check also reads the skills the points name: at most one finding more.
    const said = Number(
      /^(\d+) more aren’t listed/.exec(
        screen.getByText(/more aren’t listed/).textContent ?? '',
      )?.[1],
    );
    expect(said - beyond).toBeGreaterThanOrEqual(0);
    expect(said - beyond).toBeLessThanOrEqual(1);
  });

  it('says so plainly when there is nothing', () => {
    render(<Findings resume={tidyResume()} onEdit={() => {}} />);
    screen.getByText('Nothing to fix. The check found nothing to change in this résumé.');
    expect(screen.queryAllByRole('heading')).toEqual([]);
    expect(screen.queryByRole('button')).toBeNull();
  });
});

type FakeApi = ReturnType<typeof createFakeApi>;

async function upload(api: FakeApi, fileName: string) {
  const started = await api.request<StartedUpload>('POST', '/me/documents', {
    fileName,
    contentType: 'application/pdf',
  });
  const file = new File(['%PDF'], fileName, { type: 'application/pdf' });
  Object.defineProperty(file, 'size', { value: 184_320 });
  await api.upload(started.upload, file);
  return started.document.documentId;
}

function renderPage(api: FakeApi) {
  const queries = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={queries}>
      <ApiContext.Provider value={api}>
        <ResumesPage checkEvery={20} />
      </ApiContext.Provider>
    </QueryClientProvider>,
  );
}

const check = async () => within(await screen.findByRole('region', { name: 'Readiness' }));

describe('the check on the Résumés page', () => {
  async function withSections() {
    const api = createFakeApi({ delay: 0, checkMs: 0 });
    await upload(api, 'First.pdf');
    // Read on upload: its sections exist.
    await api.request('GET', '/me/profile/suggestions');
    return api;
  }

  it('opens the editor at the place; the saved edit clears the finding', async () => {
    renderPage(await withSections());
    const section = await check();
    await section.findByText(/The only point under Software Engineer at Sample Bank has no number/);
    fireEvent.click(
      section.getByRole('button', { name: 'Edit points under Software Engineer at Sample Bank' }),
    );
    const dialog = within(await screen.findByRole('dialog', { name: 'Edit First' }));
    const field = (await dialog.findByRole('textbox', {
      name: 'Point 1 for Software Engineer, Sample Bank',
    })) as HTMLTextAreaElement;
    expect(document.activeElement).toBe(field);
    fireEvent.change(field, { target: { value: 'Built a ledger for 30,000 payments a day.' } });
    fireEvent.click(dialog.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(section.queryByText(/The only point under Software Engineer at Sample Bank/)).toBeNull();
    // Its button is gone with it: the focus goes to the check's title.
    await waitFor(() =>
      expect(document.activeElement).toBe(section.getByRole('heading', { name: 'Readiness' })),
    );
  });

  it('clears a contact finding and a dates finding, each from its own button', async () => {
    const api = createFakeApi({ delay: 0, checkMs: 0 });
    // A made-up draft: no phone number, and a job with no end date.
    await upload(api, 'First_Draft.pdf');
    renderPage(api);
    const section = await check();
    fireEvent.click(await section.findByRole('button', { name: /^Show \d+ more$/ }));
    for (const [says, button, input, typed] of [
      [
        'Your contact details have no phone number.',
        /^Edit contact details at your phone/,
        'Phone',
        '206 555 0100',
      ],
      [/has a start date but no end date/, /^Edit dates of Web Developer/, 'End date', 'Present'],
    ] as const) {
      await section.findByText(says);
      fireEvent.click(section.getByRole('button', { name: button }));
      const dialog = within(await screen.findByRole('dialog'));
      await dialog.findByRole('textbox', { name: 'Phone' });
      const field = document.activeElement as HTMLInputElement;
      expect(field.labels?.[0]?.textContent).toBe(input);
      fireEvent.change(field, { target: { value: typed } });
      fireEvent.click(dialog.getByRole('button', { name: 'Save changes' }));
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      expect(section.queryByText(says)).toBeNull();
    }
  });

  it('gives the focus back to the finding when the editor closes unsaved', async () => {
    renderPage(await withSections());
    const section = await check();
    const row = (await section.findByText(/^Your skills section lists/)).closest('li');
    const open = within(row as HTMLElement).getByRole('button', { name: 'Edit skills' });
    fireEvent.click(open);
    const dialog = within(await screen.findByRole('dialog', { name: 'Edit First' }));
    expect(document.activeElement).toBe(
      await dialog.findByRole('textbox', { name: 'Skills in group 1' }),
    );
    fireEvent.click(dialog.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(document.activeElement).toBe(open));
  });

  it('says a résumé with no sections has to be read first, and where that happens', async () => {
    const api = createFakeApi({ delay: 0, checkMs: 0 });
    markUploadedHere(await upload(api, 'First.pdf'));
    renderPage(api);
    const section = await check();
    await section.findByText(/^The check needs this résumé read into sections first\./);
    expect(section.getByRole('link', { name: 'Go to Jobs for you' }).getAttribute('href')).toBe(
      '/matches',
    );
    expect(section.queryByRole('list')).toBeNull();
    // One just added is asked about again: once it is read, the check shows by itself.
    await api.request('GET', '/me/profile/suggestions');
    await section.findByRole('list', { name: 'To fix' });
  });

  it('shows no check without a ready default résumé', async () => {
    const api = createFakeApi({ delay: 0, checkMs: 0 });
    await upload(api, 'malware.pdf');
    renderPage(api);
    await screen.findByRole('table', { name: 'Your résumés' });
    expect(screen.queryByRole('region', { name: 'Readiness' })).toBeNull();
  });

  it('says when the sections didn’t load, and tries again', async () => {
    const api = await withSections();
    const request = api.request.bind(api);
    let down = true;
    api.request = (async (method: 'GET', path: `/${string}`, body?: unknown) => {
      if (down && path.endsWith('/structured')) throw new ApiError('server', { status: 503 });
      return request(method, path, body);
    }) as FakeApi['request'];
    renderPage(api);
    const section = await check();
    await section.findByText(/Your résumé didn’t load, so it isn’t checked yet\./);
    down = false;
    fireEvent.click(section.getByRole('button', { name: 'Try again' }));
    await section.findByRole('list', { name: 'To fix' });
  });
});

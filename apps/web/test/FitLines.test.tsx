import type { FitLines } from '@jobdeputy/shared/fit-lines';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { FitSummary, SkillsNamed } from '../src/components/jobs/fit-lines.tsx';
import { JobPreview } from '../src/components/jobs/job-preview.tsx';
import { SkillsSection } from '../src/components/profile/skills-section.tsx';
import { Sheet, SheetContent } from '../src/components/ui/sheet.tsx';
import { createFakeApi } from '../src/lib/api/fake.ts';
import { type ApiClient, ApiContext, ApiError, type ApiMethod } from '../src/lib/api/index.ts';
import type { JobSummary } from '../src/lib/api/jobs.ts';
import type { Profile } from '../src/lib/api/profile.ts';

afterEach(cleanup);

type Skills = NonNullable<FitLines['skills']>;
const skills = (some: Partial<Skills>): Skills => ({
  have: [],
  notInProfile: [],
  learning: [],
  notForMe: [],
  ...some,
});
const summaryOf = (lines: FitLines | undefined) =>
  render(<FitSummary skills={lines?.skills} level={lines?.level} />).container.textContent;

describe('the fit lines in one line (#1023)', () => {
  it.each<[string, FitLines | undefined, string]>([
    [
      'some',
      { skills: skills({ count: { have: 6, of: 8 } }) },
      'You have 6 of the 8 skills it names.',
    ],
    [
      'one',
      { skills: skills({ count: { have: 1, of: 3 } }) },
      'You have 1 of the 3 skills it names.',
    ],
    ['all', { skills: skills({ count: { have: 3, of: 3 } }) }, 'You have all 3 skills it names.'],
    [
      'none',
      { skills: skills({ count: { have: 0, of: 4 } }) },
      'None of the 4 skills it names are in your profile yet.',
    ],
    ['too few for a count', { skills: skills({ have: ['Go'] }) }, ''],
    [
      'a level asked for',
      { level: { job: 'senior', askedFor: ['mid', 'senior'], isAskedFor: true } },
      'Senior: a level you asked for.',
    ],
    [
      'a level not asked for',
      { level: { job: 'senior', askedFor: ['mid'], isAskedFor: false } },
      'Senior: you asked for Mid-level.',
    ],
    [
      'several levels asked for',
      { level: { job: 'senior', askedFor: ['intern', 'junior', 'mid'], isAskedFor: false } },
      'Senior: you asked for Intern, Junior, or Mid-level.',
    ],
    [
      'both',
      {
        skills: skills({ count: { have: 2, of: 5 } }),
        level: { job: 'lead', askedFor: ['lead'], isAskedFor: true },
      },
      'You have 2 of the 5 skills it names. Lead: a level you asked for.',
    ],
    ['no lines', undefined, ''],
  ])('%s', (_, lines, words) => {
    expect(summaryOf(lines)).toBe(words);
  });
});

describe('the skills a job names, by name (#1023)', () => {
  const labels = {
    have: 'In your profile',
    notInProfile: 'Not in your profile yet',
    learning: 'Learning',
    notForMe: 'Not for you',
  };

  it('are a list for each group, in words', () => {
    render(
      <SkillsNamed
        skills={{
          have: ['Go', 'AWS'],
          notInProfile: ['Kafka'],
          learning: ['Terraform'],
          notForMe: ['PHP'],
        }}
      />,
    );
    const names = (list: string) =>
      within(screen.getByRole('list', { name: list }))
        .getAllByRole('listitem')
        .map((each) => each.textContent);
    expect(names(labels.have)).toEqual(['✓Go', '✓AWS']);
    expect(names(labels.notInProfile)).toEqual(['Kafka']);
    expect(names(labels.learning)).toEqual(['Terraform']);
    expect(names(labels.notForMe)).toEqual(['PHP']);
    // The state is each list's label, in sight: the ✓ and the colour say it to nobody alone.
    for (const label of Object.values(labels)) {
      expect(screen.getByText(label).closest('.sr-only, [aria-hidden]')).toBeNull();
    }
    for (const mark of screen.getAllByText('✓')) {
      expect(mark.getAttribute('aria-hidden')).toBe('true');
    }
  });

  it.each(Object.entries(labels))('with only %s, says only that group', (group, label) => {
    render(<SkillsNamed skills={skills({ [group]: ['Go'] })} />);
    expect(screen.getAllByRole('list')).toEqual([screen.getByRole('list', { name: label })]);
  });

  it('are nothing without the line', () => {
    expect(render(<SkillsNamed skills={undefined} />).container.innerHTML).toBe('');
    expect(render(<SkillsNamed skills={skills({})} />).container.innerHTML).toBe('');
  });
});

/**
 * The first job of the fake's `board` in its pane, for a person with these profile skills. The
 * job names TypeScript, Node.js, PostgreSQL, AWS, Docker and Terraform.
 */
async function open({
  board = 'job-facts',
  held = ['TypeScript', 'AWS'],
  levels,
  answer,
}: {
  board?: string;
  held?: string[];
  /** The levels their search asks for. */
  levels?: string[];
  /** Answers a call in the fake's place, or lets it through (undefined). */
  answer?: (method: ApiMethod, path: string) => Promise<unknown> | undefined;
} = {}) {
  const fake = createFakeApi({ delay: 0, crawlMs: 0 });
  const api: ApiClient = {
    ...fake,
    request<T>(m: ApiMethod, p: `/${string}`, body?: unknown): Promise<T> {
      return (answer?.(m, p) as Promise<T> | undefined) ?? fake.request<T>(m, p, body);
    },
  };
  await fake.request('PUT', '/me/profile', {
    version: 0,
    firstName: 'Sam',
    lastName: 'Example',
    skills: held,
  });
  if (levels) {
    await fake.request('PUT', '/me/preferences/search', { version: 0, seniority: levels });
  }
  await fake.request('POST', '/me/crawls', { url: `https://boards.greenhouse.io/${board}` });
  const { jobs } = await fake.request<{ jobs: JobSummary[] }>('GET', '/me/matches');
  const job = jobs.find((each) => each.title === 'Senior Backend Engineer') as JobSummary;
  const queries = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={queries}>
      <ApiContext.Provider value={api}>
        <Sheet open>
          <SheetContent aria-labelledby="job-preview-title" aria-describedby={undefined}>
            <JobPreview summary={job} onClose={() => {}} />
          </SheetContent>
        </Sheet>
      </ApiContext.Provider>
    </QueryClientProvider>,
  );
  await screen.findByRole('heading', { name: 'Skills in the posting' });
  return { fake, job, queries, box: within(screen.getByRole('region', { name: /^Fit: / })) };
}
const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));

describe('the fit box, before a résumé is tailored (#1023)', () => {
  it('says the count above a closed Why?, the names in it, and asks one skill at a time', async () => {
    const { box } = await open();
    const line = await box.findByText('You have 2 of the 6 skills it names.');
    expect(line.closest('details')).toBeNull();
    const note = await box.findByText('4 skills to check');
    expect(note.closest('details')?.open).toBe(false);
    expect(box.getByRole('list', { name: 'Not in your profile yet' }).textContent).toBe(
      'Node.jsPostgreSQLDockerTerraform',
    );
    expect(box.getByText('This job names Node.js. Do you have it?')).toBeTruthy();
    expect(box.getAllByRole('button', { name: /^I have this: / })).toHaveLength(1);
    // Nothing of a résumé that isn't there yet.
    expect(box.queryByText(/re-tailor|Raise your score|missing/i)).toBeNull();
  });

  it('counts a skill at once when the person has it, and asks the next', async () => {
    const { box } = await open();
    await box.findByText('4 skills to check');
    press('I have this: Node.js');
    expect(await box.findByText('You have 3 of the 6 skills it names.')).toBeTruthy();
    expect(box.getByText('Node.js was added to your profile.')).toBeTruthy();
    expect(box.getByText('3 skills to check')).toBeTruthy();
    // The one just added keeps its place: the second of the same four.
    expect(box.getByText('2 of 4')).toBeTruthy();
    const next = box.getByText('This job names PostgreSQL. Do you have it?');
    await waitFor(() => expect(document.activeElement).toBe(next));
  });

  it('moves the other two answers to their own lists, and Undo takes one back', async () => {
    const { box } = await open({ held: ['TypeScript', 'AWS', 'Node.js', 'PostgreSQL'] });
    await box.findByText('2 skills to check');
    press('I’ll learn it: Docker');
    const learning = await box.findByRole('list', { name: 'Learning' });
    expect(learning.textContent).toBe('Docker');
    press('Not for me: Terraform');
    expect((await box.findByRole('list', { name: 'Not for you' })).textContent).toBe('Terraform');
    expect(box.getByText('Terraform is marked as not for you.')).toBeTruthy();
    expect(box.getByText('That’s every skill to check for this job.')).toBeTruthy();
    expect(box.queryByRole('list', { name: 'Not in your profile yet' })).toBeNull();
    expect(box.getByText('You have 4 of the 6 skills it names.')).toBeTruthy();
    press('Undo: Terraform');
    expect((await box.findByRole('list', { name: 'Not in your profile yet' })).textContent).toBe(
      'Terraform',
    );
    expect(box.getByText('This job names Terraform. Do you have it?')).toBeTruthy();
  });

  it('keeps the count and the question when an answer can’t be saved', async () => {
    const { box } = await open({
      answer: (m, p) =>
        m === 'POST' && p === '/me/profile/skills'
          ? Promise.reject(new ApiError('server', { status: 500 }))
          : undefined,
    });
    await box.findByText('4 skills to check');
    press('I have this: Node.js');
    expect(await box.findByText('Couldn’t add Node.js. Try again.')).toBeTruthy();
    expect(box.getByText('You have 2 of the 6 skills it names.')).toBeTruthy();
    expect(box.getByText('This job names Node.js. Do you have it?')).toBeTruthy();
  });

  it('asks nothing when the person has them all, or saved no skill', async () => {
    const all = await open({
      held: ['TypeScript', 'Node.js', 'PostgreSQL', 'AWS', 'Docker', 'Terraform'],
    });
    expect(await all.box.findByText('You have all 6 skills it names.')).toBeTruthy();
    expect(all.box.queryByText('Skills to check')).toBeNull();
    cleanup();
    const none = await open({ held: [] });
    expect(none.box.queryByText(/skills it names|Skills this job names|to check/)).toBeNull();
    expect(none.box.getByText('Why?')).toBeTruthy();
  });

  it('shows the lines without a number for a job with no score', async () => {
    const { box } = await open({ board: 'job-facts-no-ai' });
    expect(box.getByRole('heading', { name: 'Fit: not scored yet' })).toBeTruthy();
    expect(await box.findByText('You have 2 of the 6 skills it names.')).toBeTruthy();
    expect(box.queryByText(/of 100/)).toBeNull();
  });

  describe('says one skills story at a time, the level always', () => {
    const PROFILE_STORY = /skills it names|Skills this job names|^In your profile$|^Not in your/;
    const TAILORED_STORY = /^This job asks for|Raise your score/;
    const LEVEL = 'Senior: a level you asked for.';
    /** The pane with the résumés' read held; `read` answers it, with one scored for the job or none. */
    async function reading() {
      let send: (body: unknown) => void = () => {};
      const versions = new Promise((done) => {
        send = done;
      });
      const { box, job } = await open({
        levels: ['senior'],
        answer: (m, p) => (m === 'GET' && p.startsWith('/me/tailorings?') ? versions : undefined),
      });
      const scored = {
        documentId: '1'.padStart(26, '0'),
        companyKey: job.companyKey,
        jobIds: [job.jobId],
        status: 'ready',
        result: 'ok',
        scores: [
          {
            jobId: job.jobId,
            base: 40,
            tailored: 52,
            missingProven: [],
            missingUnproven: ['Kafka'],
          },
        ],
        createdAt: '2026-11-25T14:00:00.000Z',
        finishedAt: '2026-11-25T14:02:00.000Z',
      };
      const read = (has: 'scored' | 'none') =>
        send({
          tailorings: has === 'scored' ? [scored] : [],
          allowance: { used: 0, perMonth: 10, nextAt: '2026-12-01T00:00:00.000Z' },
        });
      return { box, read };
    }

    it('while the résumés are being read: neither list, no question', async () => {
      const { box } = await reading();
      expect(box.getByText(LEVEL)).toBeTruthy();
      expect(box.queryByText(PROFILE_STORY)).toBeNull();
      expect(box.queryByText(TAILORED_STORY)).toBeNull();
      expect(box.queryByText(/to check/)).toBeNull();
    });

    it('with no résumé: the posting’s skills next to the profile', async () => {
      const { box, read } = await reading();
      read('none');
      expect(await box.findByText(`You have 2 of the 6 skills it names. ${LEVEL}`)).toBeTruthy();
      expect(box.getByRole('heading', { name: 'Skills this job names' })).toBeTruthy();
      expect(box.getByText('4 skills to check')).toBeTruthy();
      expect(box.queryByText(TAILORED_STORY)).toBeNull();
    });

    it('with a résumé scored for the job: only what that résumé lacks', async () => {
      const { box, read } = await reading();
      read('scored');
      expect(await box.findByText('1 skill to check')).toBeTruthy();
      expect(box.getByText('This job asks for Kafka. Do you have it?')).toBeTruthy();
      expect(box.getByText('Raise your score')).toBeTruthy();
      expect(box.getByText(LEVEL)).toBeTruthy();
      expect(box.queryByText(PROFILE_STORY)).toBeNull();
    });
  });
});

it('reads a job again when next opened, once a skill changed on the Profile page (#1023)', async () => {
  const { fake, job, queries } = await open();
  cleanup();
  const profile = await fake.request<Profile>('GET', '/me/profile');
  const read = () => queries.getQueryState(['jobs', job.jobId])?.isInvalidated;
  render(
    <QueryClientProvider client={queries}>
      <ApiContext.Provider value={fake}>
        <SkillsSection profile={profile} say={() => {}} />
      </ApiContext.Provider>
    </QueryClientProvider>,
  );
  expect(read()).toBe(false);
  fireEvent.click(await screen.findByRole('button', { name: 'Remove AWS', hidden: true }));
  await waitFor(() => expect(read()).toBe(true));
});

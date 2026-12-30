import { describe, expect, it } from 'vitest';
import {
  claimedText,
  MAX_OWN_WORDS_JOBS,
  OWN_WORDS_MAX,
  OWN_WORDS_READ,
  OWN_WORDS_READ_PER_JOB,
  type OwnWordsJob,
  ownWordsInput,
  wordsForResume,
} from '../src/own-words.js';

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const job = (n: number, more: object = {}) => ({
  id: id(n),
  title: 'Data analyst',
  employer: 'Sample Bank',
  did: 'I ran the month-end reports.',
  ...more,
});
const ok = (jobs: object[]) => ownWordsInput.safeParse({ version: 0, jobs }).success;

describe('own words (#1267)', () => {
  it('keeps the words as typed: line breaks, spelling and all', () => {
    const did = 'i did the reports\n\n- every month,  by hand\n- थोड़ा हिंदी में';
    const parsed = ownWordsInput.parse({ version: 0, jobs: [job(1, { did })] });
    expect(parsed.jobs[0]?.did).toBe(did);
  });

  it('takes any one of the three answers, but not a job with none', () => {
    expect(ok([job(1, { did: undefined, proud: 'The new report.' })])).toBe(true);
    expect(ok([job(1, { did: undefined, changed: 'It took a day less.' })])).toBe(true);
    expect(ok([job(1, { did: undefined })])).toBe(false);
    expect(ok([job(1, { did: '  \n ' })])).toBe(false);
  });

  it('holds its limits, each job once, and no other field', () => {
    const many = (count: number) => Array.from({ length: count }, (_, n) => job(n));
    expect(ok([])).toBe(true);
    expect(ok(many(MAX_OWN_WORDS_JOBS))).toBe(true);
    expect(ok(many(MAX_OWN_WORDS_JOBS + 1))).toBe(false);
    expect(ok([job(1, { did: 'x'.repeat(OWN_WORDS_MAX) })])).toBe(true);
    expect(ok([job(1, { did: 'x'.repeat(OWN_WORDS_MAX + 1) })])).toBe(false);
    expect(ok([job(1), job(1)])).toBe(false);
    expect(ok([job(1, { id: 'e1' })])).toBe(false);
    expect(ok([job(1, { title: ' ' })])).toBe(false);
    expect(ok([job(1, { salary: 1 })])).toBe(false);
  });
});

describe('wordsForResume (#1267)', () => {
  const entry = (n: number, title: string, employer: string, start?: string) => ({
    id: `e${n}`,
    title,
    employer,
    bullets: [],
    ...(start ? { start } : {}),
  });
  const wrote = (title: string, employer: string, did: string, more: object = {}): OwnWordsJob => ({
    id: did,
    title,
    employer,
    did,
    at: 'then',
    ...more,
  });

  it('gives each entry the words for its job, whatever the file, the case or the dots', () => {
    const jobs = [
      wrote('data analyst', 'SAMPLE BANK, INC.', 'Reports.', { changed: 'Faster.' }),
      wrote('Clerk', 'Example Shop', 'Tills.'),
    ];
    expect(
      wordsForResume(
        [entry(1, 'Clerk', 'Example Shop'), entry(2, 'Data Analyst', 'Sample Bank Inc')],
        jobs,
      ),
    ).toEqual([
      { id: 'e1', text: 'Tills.' },
      { id: 'e2', text: 'Reports.\nFaster.' },
    ]);
  });

  it('matches a retitled job only when nothing else at that employer could be meant', () => {
    const jobs = [wrote('Analyst', 'Sample Bank', 'Reports.')];
    expect(wordsForResume([entry(1, 'Senior Analyst', 'Sample Bank')], jobs)).toEqual([
      { id: 'e1', text: 'Reports.' },
    ]);
    expect(
      wordsForResume(
        [entry(1, 'Senior Analyst', 'Sample Bank'), entry(2, 'Clerk', 'Sample Bank')],
        jobs,
      ),
    ).toEqual([]);
    expect(wordsForResume([entry(1, 'Analyst', 'Another Bank')], jobs)).toEqual([]);
  });

  it('tells two stays with one title apart by their start, and never guesses', () => {
    const twice = [entry(1, 'Clerk', 'Shop', '2022'), entry(2, 'Clerk', 'Shop', '2018')];
    expect(
      wordsForResume(twice, [wrote('Clerk', 'Shop', 'First time.', { start: '2018' })]),
    ).toEqual([{ id: 'e2', text: 'First time.' }]);
    expect(wordsForResume(twice, [wrote('Clerk', 'Shop', 'Which one?')])).toEqual([]);
  });

  it('never guesses between two stays without dates, nor joins two that began in other years', () => {
    const twice = [entry(1, 'Clerk', 'Shop'), entry(2, 'Clerk', 'Shop')];
    expect(wordsForResume(twice, [wrote('Clerk', 'Shop', 'Which one?')])).toEqual([]);
    const now = [entry(1, 'Vice President', 'Sample Bank', 'Jan 2022')];
    const intern = wrote('Intern', 'Sample Bank', 'I made copies.', { start: '2015' });
    expect(wordsForResume(now, [intern])).toEqual([]);
    expect(wordsForResume(now, [{ ...intern, title: 'Vice President' }])).toEqual([]);
    // The same year written another way is the same job.
    expect(wordsForResume(now, [{ ...intern, start: '01/2022' }])).toHaveLength(1);
  });

  it('matches an accent however the file stores it', () => {
    const words = [wrote('Clerk', 'Soci\u00e9t\u00e9 Exemple', 'Tills.')];
    expect(wordsForResume([entry(1, 'Clerk', 'Socie\u0301te\u0301 Exemple')], words)).toHaveLength(
      1,
    );
  });

  it('keeps every answer and every job in what it reads, however long the others are', () => {
    const jobs = Array.from({ length: 6 }, (_, n) =>
      wrote('Clerk', `Shop ${n}`, 'a'.repeat(2000), {
        proud: 'b'.repeat(2000),
        changed: 'Reports are ready by 7.',
      }),
    );
    const words = wordsForResume(
      jobs.map((job, n) => entry(n, job.title, job.employer)),
      jobs,
    );
    expect(words).toHaveLength(6);
    expect(words.every((w) => w.text.endsWith('\nReports are ready by 7.'))).toBe(true);
    expect(words.every((w) => w.text.length <= OWN_WORDS_READ_PER_JOB)).toBe(true);
    expect(words.reduce((sum, w) => sum + w.text.length, 0)).toBeLessThanOrEqual(OWN_WORDS_READ);
  });
});

describe('claimedText (#1267)', () => {
  it('leaves out what the person says they didn’t do, and keeps the rest', () => {
    expect(
      claimedText(
        'I ran Airflow. The Kafka part was another team, I never used it.\nI built it in ASP.NET; I don’t know Java',
      ),
    ).toBe('I ran Airflow.\nI built it in ASP.NET;');
    for (const denied of ['I didnt use Go', 'Go was not mine', 'someone else ran Go']) {
      expect(claimedText(denied)).toBe('');
    }
    expect(claimedText('I noted every order for 40 stores.')).toContain('40 stores');
  });

  it('leaves out health and leave, but not work about them', () => {
    expect(claimedText('I was off sick for a month in 2023. I ran payroll.')).toBe(
      'I ran payroll.',
    );
    expect(claimedText('After my surgery I moved teams')).toBe('');
    expect(claimedText('I cared for sick children on a cancer ward.')).toContain('cancer ward');
  });
});

import { describe, expect, it } from 'vitest';
import {
  claimedText,
  MAX_OWN_WORDS_JOBS,
  OWN_WORDS_MAX,
  OWN_WORDS_READ,
  OWN_WORDS_READ_PER_JOB,
  type OwnWordsJob,
  ownWordsInput,
  skillProof,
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
    const vp = { ...intern, title: 'Vice President', start: '01/2022' };
    expect(wordsForResume(now, [vp])).toHaveLength(1);
    // An internship is not the later role there, dated or not.
    for (const start of [undefined, '2022']) {
      expect(wordsForResume(now, [wrote('Intern', 'Sample Bank', 'Copies.', { start })])).toEqual(
        [],
      );
    }
  });

  it('tells two stays apart by year when the dates are written another way', () => {
    const twice = [entry(1, 'Clerk', 'Shop', 'Jan 2022'), entry(2, 'Clerk', 'Shop', 'Mar 2018')];
    expect(
      wordsForResume(twice, [
        wrote('Clerk', 'Shop', 'First.', { start: '03/2018' }),
        wrote('Clerk', 'Shop', 'Second.', { start: '01/2022' }),
      ]),
    ).toEqual([
      { id: 'e1', text: 'Second.' },
      { id: 'e2', text: 'First.' },
    ]);
  });

  it('reads a denial before it cuts, so a cut never leaves the tool without it', () => {
    const denial =
      'The Kafka cluster for orders was looked after by another team, I never used it.';
    for (let room = 900; room < 1000; room += 9) {
      const long = `${'word '.repeat(room / 5)}. ${denial} ${'more '.repeat(150)}`;
      const words = wordsForResume(
        [entry(1, 'Clerk', 'Shop')],
        [wrote('Clerk', 'Shop', long, { proud: long, changed: long })],
      );
      expect(words[0]?.text).not.toContain('Kafka');
    }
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
    for (const said of [
      'I was on leave for 3 months after a stroke.',
      'I had cancer in 2021 and went part time.',
      'I was diagnosed with something in 2020',
    ]) {
      expect(claimedText(said)).toBe('');
    }
  });

  it('takes the list under a denial, and what a denial points back to', () => {
    for (const denied of [
      'I never used streaming tools, e.g. Kafka or Flink.',
      'Tools I never used:\n- Kafka\n- Flink',
      'Tools I never used:\nKafka\nFlink',
      'There was also Kafka. I never touched it.',
      'There was also Kafka. That was another team.',
      'Kafka? Not me.',
      'I had no exposure to Kafka.',
      'A colleague ran Kafka.',
      'I want to learn Kafka.',
    ]) {
      expect(claimedText(denied), denied).not.toMatch(/Kafka|Flink/);
    }
    expect(claimedText('Never used:\n- Kafka\n\nI ran Airflow.')).toBe('I ran Airflow.');
    expect(claimedText('We ran it without Kafka.')).not.toContain('Kafka');
    expect(claimedText('I moved 40 stores without downtime, by hand.')).toBe(
      'I moved 40 stores, by hand.',
    );
    expect(claimedText('I helped a colleague. I set up Airflow, e.g. for loads.')).toBe(
      'I helped a colleague.\nI set up Airflow, e.g. for loads.',
    );
  });

  it('knows someone else’s work, and keeps work done with or for others', () => {
    expect(claimedText('Kafka was handled by Sarah')).toBe('');
    expect(claimedText('We ran it without Kafka, Flink or Spark.')).toBe('We ran it');
    expect(claimedText('1. There was also Kafka.\n2. I never touched it.')).toBe('');
    for (const said of [
      'I trained other people on Excel',
      'I helped other teams move to Airflow',
      'I sent weekly reports to managers across 5 regions',
      'I built a dashboard used by 40 stores',
      'I processed maternity leave requests for 200 staff.',
      'I built the medical leave portal in Python.',
      'I had 12 surgery patients a day',
    ]) {
      expect(claimedText(said)).toBe(said);
    }
  });

  it('drops one bullet and not its neighbours, and never reads a list’s numbers', () => {
    expect(
      claimedText('- I ran Airflow\n- I never used Kafka\n  - or Flink\n- I moved 40 stores'),
    ).toBe('I ran Airflow\nI moved 40 stores');
    expect(claimedText('1. ran payroll\n2. closed the books\n3. fixed tills')).toBe(
      'ran payroll\nclosed the books\nfixed tills',
    );
    expect(claimedText('I moved the nightly load to Airflow. It never fails now.')).toBe(
      'I moved the nightly load to Airflow.',
    );
  });

  it('leaves out time away for health', () => {
    for (const said of [
      'I took three months off for cancer treatment in 2021.',
      'I took a career break for my mental health.',
      'I took parental leave in 2020',
    ]) {
      expect(claimedText(said), said).toBe('');
    }
  });

  it('leaves out phone numbers, and keeps the numbers of the work', () => {
    for (const phone of ['415-555-0100', '(415) 555-0100', '+44 20 7946 0958', '555-0100']) {
      expect(claimedText(`Call me on ${phone} for more.`), phone).not.toMatch(/\d/);
    }
    for (const work of ['I handled 500-1000 calls a day', 'I ran the 2019 2020 2021 audits']) {
      expect(claimedText(work)).toBe(work);
    }
    const work = 'From 2019-2021 I moved 1,200,000 orders for 40 stores, 10 000 a day.';
    expect(claimedText(work)).toBe(work);
  });
});

describe('skillProof (#1267)', () => {
  const proves = (said: string, skill: string) => skillProof(said).toLowerCase().includes(skill);

  it('does not take an everyday word for the tool named like it', () => {
    expect(proves('In spring 2022 i moved the loads.', 'spring')).toBe(false);
    expect(proves('In Spring 2022 I moved the loads.', 'spring')).toBe(false);
    expect(proves('i excel at calming customers', 'excel')).toBe(false);
    expect(proves('I worked with teams and gave access in a word', 'teams')).toBe(false);
    expect(proves('Teams came to me first.', 'teams')).toBe(false);
  });

  it('still takes the tool, written as a name or used as one', () => {
    expect(proves('i used excel every day', 'excel')).toBe(true);
    expect(proves('made the reports in excel', 'excel')).toBe(true);
    expect(proves('Built services in Spring.', 'spring')).toBe(true);
    expect(proves('i built it in spring boot', 'spring boot')).toBe(true);
    expect(proves('i ran airflow', 'airflow')).toBe(true);
    expect(proves('built pages in react and node', 'react and node')).toBe(true);
    expect(proves('python, react, node', 'react, node')).toBe(true);
    expect(proves('i wrote it in node.js', 'node.js')).toBe(true);
    expect(proves('Excel and SQL every day', 'excel')).toBe(true);
    expect(proves('i used slack, teams and word', 'slack, teams and word')).toBe(true);
    expect(proves('Reports in R and SQL', 'r and sql')).toBe(true);
  });

  it('reads text made to be slow without stalling the worker', () => {
    // With one pattern for a list, these never finished (CodeQL): the test's own timeout fails it.
    for (const slow of ['\tor\tor\t#&#', 'or\t#,', '\t', 'without a, ', 'used a, ', 'in ', '1 ']) {
      const text = `used ${slow.repeat(2000 / slow.length)} excel`;
      expect(typeof skillProof(text)).toBe('string');
      expect(typeof skillProof(claimedText(text))).toBe('string');
      expect(typeof claimedText(`${'\t'.repeat(1000)}without${text}`)).toBe('string');
    }
  });

  it('knows a season, less effort and R&D for what they are', () => {
    expect(proves('In Spring we moved offices', 'spring')).toBe(false);
    expect(proves('Since last Spring we moved offices', 'spring')).toBe(false);
    expect(proves('i make reports with less effort', 'less')).toBe(false);
    expect(proves('styles in css, sass and less', 'less')).toBe(true);
    expect(skillProof('I helped the R&D team')).not.toMatch(/\bR\b/);
  });
});

import { describe, expect, it } from 'vitest';
import { readWish } from '../src/typed-wish.js';
import {
  aloneWords,
  byKnownName,
  inSupportLines,
  widened,
  withoutSkills,
  withoutTier,
} from '../src/widen.js';

type Call = ReturnType<typeof readWish>['call'];

describe('widened (#925)', () => {
  it.each([
    ['software engineer 5 years experience', 'software engineer'],
    ['software engineer with 5+ years of experience', 'software engineer'],
    ['software engineer, 3 yoe', 'software engineer'],
    ['software engineer 2.5 years experience', 'software engineer'],
    ['software engineer 1.5-3 years', 'software engineer'],
    ['software engineer 5 years experience required', 'software engineer'],
    ['software engineer 5 years minimum', 'software engineer'],
    ['software engineer with a minimum of 5 years experience', 'software engineer'],
    ['user experience 5 years', 'user experience'],
    ["software engineer 5 years' experience", 'software engineer'],
    ['software engineer 5 years’ experience', 'software engineer'],
    ['data analyst 0-2 years', 'data analyst'],
    ['5 years experience data analyst in Seattle', 'data analyst in Seattle'],
    ['software engineer no degree', 'software engineer'],
    ['software engineer without a degree', 'software engineer'],
    ['software engineer at a startup', 'software engineer'],
    ['startup software engineer', 'software engineer'],
    ['data analyst no experience', 'data analyst entry level'],
    ['data analyst no experience required', 'data analyst entry level'],
    ['django developer', 'Python developer'],
    ['python django developer', 'python developer'],
    ['java spring boot developer', 'java developer'],
    ['spring developer', 'Java developer'],
    ['django flask developer', 'Python developer'],
    ['wordpress developer', 'PHP developer'],
    ['fresher software engineer', 'software engineer entry level'],
    ['software engineer fresher jobs', 'software engineer jobs entry level'],
    ['graduate data analyst', 'data analyst entry level'],
    ['freelance web developer', 'web developer contract'],
    ['c2c java developer', 'java developer contract'],
    ['software engineer nationwide', 'software engineer'],
    ['software engineer anywhere in the US', 'software engineer in the US'],
    ['software engineer posted today', 'software engineer'],
    ['software engineer in the last 24 hours', 'software engineer'],
    ['easy apply software engineer', 'software engineer'],
    ['stem opt software engineer', 'software engineer'],
    ['software engineer on OPT in Seattle', 'software engineer in Seattle'],
    ['data analyst for F1 OPT/CPT students', 'data analyst'],
    ['software engineer with a masters degree', 'software engineer'],
    ['software engineer no clearance required', 'software engineer'],
    ['self-taught developer', 'developer'],
    ['software engineer no bachelor’s degree', 'software engineer'],
    ['software engineer without a master’s degree', 'software engineer'],
    ['software engineer with a bachelor’s or master’s degree', 'software engineer'],
    ['software engineer work from anywhere', 'software engineer remote'],
    ['java programmer on CPT', 'java developer'],
    ['data scientist with a graduate degree', 'data scientist'],
    ['bootcamp grad software engineer', 'software engineer entry level'],
    ['java developer outside IR35', 'java developer contract'],
    ['java developer inside or outside IR35', 'java developer contract'],
    ['java developer inside/outside IR35', 'java developer contract'],
    ['temporary placement nurse', 'placement nurse contract'],
    ['graduate placement', 'internship'],
    ['fresher internship', 'internship'],
    ['internship program manager no experience', 'internship program manager entry level'],
    ['software engineer skilled worker visa sponsorship', 'software engineer visa sponsorship'],
    ['skilled worker visa jobs', 'visa sponsorship jobs'],
    ['companies that sponsor skilled worker visas', 'companies that sponsor visas'],
    ['accountant that sponsor a skilled worker visa', 'accountant that sponsor visas'],
    ['tier 2 sponsorship software engineer', 'visa sponsorship software engineer'],
    ['placement software engineer', 'internship software engineer'],
    ['software engineer industrial placement year', 'software engineer internship'],
    ['freelance big data', 'big data, contract'],
    ['java developer w2 only', 'java developer'],
    ['contract to hire java developer', 'java developer contract'],
    ['temporary it support', 'it support contract'],
    ['computer programmer', 'software developer'],
    ['java programmers', 'java developers'],
    ['programmer analyst', 'software developer'],
    ['part time programmer', 'part time software developer'],
    ['mid-level coder', 'mid-level software developer'],
    ['fresher programmer', 'software developer entry level'],
    ['java developer c2c or 1099', 'java developer contract'],
    ['java developer c2c or w2', 'java developer contract'],
    ['w2 or c2c java developer', 'java developer contract'],
    ['temp to perm accountant', 'accountant contract'],
    ['machine learning programmer', 'machine learning developer'],
    ['fresher', 'jobs entry level'],
    ['jobs for freshers', 'jobs entry level'],
    ['java developer not on c2c', 'java developer'],
    ['non-c2c java developer', 'java developer'],
    ['not a fresher java developer', 'java developer'],
    ['java developer no c2c, contract only', 'java developer contract'],
    ['java developer C2C only', 'java developer contract'],
    ['java developer no W2, C2C only', 'java developer contract'],
    ['part time or freelance bookkeeper', 'part time bookkeeper'],
    ['fresher or experienced java developer', 'java developer'],
    ['java developer freelance or permanent', 'java developer'],
    ['fresher or no experience java developer', 'java developer entry level'],
    ['java developer no experience or fresher', 'java developer entry level'],
    ['java developer no contract or C2C', 'java developer'],
    ['java developer no junior or freshers', 'java developer'],
    ['java developer remote/freelance', 'java developer remote'],
    ['java developer Portland, OR C2C', 'java developer Portland, OR contract'],
    ['java developer Portland OR c2c', 'java developer Portland OR contract'],
    ['looking for fresher java developer jobs', 'looking for java developer jobs entry level'],
    ['java developer on c2c', 'java developer contract'],
    ['freelance or contract web developer', 'web developer contract'],
    ['web developer contract/freelance', 'web developer contract'],
    ['fresher or junior developer', 'developer entry level'],
    ['java developer no c2c or contract', 'java developer'],
    ['senior programmer in Seattle', 'senior software developer in Seattle'],
    ['java developer no C2C', 'java developer'],
    ['no c2c or 1099 java developer', 'java developer'],
    ['java developer w2 only, no 1099', 'java developer'],
    ['java developer no freshers', 'java developer'],
    ['java developer (no freelancers)', 'java developer'],
    ['java developer (5+ years)', 'java developer'],
    ['freelance', 'jobs contract'],
    ['fresher graduate engineer', 'engineer entry level'],
    ['new graduate java developer', 'java developer entry level'],
    ['java developer recent graduate', 'java developer entry level'],
    ['fresher java developer hiring now', 'java developer entry level'],
    ['c2c java developer today', 'java developer contract'],
    ['django or flask developer', 'Python developer'],
    ['django/flask developer', 'Python developer'],
    ['django developer or flask developer', 'Python developer'],
    ['java or spring boot developer', 'java developer'],
    ['django or react developer', 'Python or react developer'],
    ['django developer Portland, OR remote', 'Python developer Portland, OR remote'],
    ['startups in Seattle', 'in Seattle'],
    ['no experience in Seattle', 'in Seattle entry level'],
    ['software engineer experience 5 years', 'software engineer'],
    ['software engineer minimum 5 years experience', 'software engineer'],
    ['software engineer with at least 5 years experience', 'software engineer'],
    ['data analyst with no degree', 'data analyst'],
  ])('reads "%s" as "%s"', (typed, wide) => {
    expect(widened(typed)).toBe(wide);
  });

  it.each([
    'looking for data analyst no experience in Seattle',
    'data analyst no experience in Portland, OR',
    'data analyst in Seattle, no experience',
  ])('keeps the rest of "%s" readable (#925)', (typed) => {
    const { call } = readWish(widened(typed) ?? '', ['US']);
    expect(call).toMatchObject({ query: 'data analyst', level: 'junior' });
    expect(call.place).toBeDefined();
  });

  it.each([
    'software engineer',
    'spring intern',
    'medical coder',
    'USA Today designer',
    'cpt coder',
    'coder with CPT',
    'CPT auditor',
    'software engineer at Nationwide',
    'Nationwide Insurance analyst',
    'opt-in designer',
    'college recruiter',
    'placement officer',
    'placement administrator',
    'permanent placement recruiter',
    'ad placement engineer',
    'skilled worker',
    'temporary works engineer',
    'high temp materials engineer',
    'data analyst or graduate engineer',
    'designer / freelance illustrator',
    'JAVA DEVELOPER OR FRESHER',
    'java developer (backend)',
    'HCC coder',
    'medical records coder',
    'CNC programmer',
    'graduate program coordinator',
    'graduate teaching assistant',
    'template designer',
    'user experience designer',
    'startup',
    'software engineer 2',
    '5 years',
  ])('leaves "%s"', (typed) => {
    expect(widened(typed)).toBeUndefined();
  });
});

describe('an internship by what no title says (#986)', () => {
  it.each([
    ['paid internship', 'internship'],
    ['paid internships 2027', 'internships 2027'],
    ['paid summer software engineer internship', 'summer software engineer internship'],
    ['cpt internship', 'internship'],
    ['F-1 internship', 'internship'],
    ['f1 data science intern in Seattle', 'data science intern in Seattle'],
    ['paid summer marketing internship', 'summer marketing internship'],
    ['paid marketing internship', 'marketing internship'],
    ['F-1 marketing internship', 'marketing internship'],
    ['cpt social media internship', 'social media internship'],
    ['paid or unpaid internship', 'internship'],
    ['unpaid/paid data internship', 'data internship'],
    ['cpt or opt internship', 'internship'],
    ['F-1/CPT internship', 'internship'],
    ['F-1 visa internship', 'internship'],
    ['f1 student internship', 'internship'],
    ['F-1 visa sponsorship internship', 'visa sponsorship internship'],
    ['university graduate 2027', '2027 entry level'],
    ['recent graduate 2027', '2027 entry level'],
  ])('%s is %s', (typed, asked) => expect(widened(typed)).toBe(asked));

  it.each([
    'paid search intern',
    'paid social media internship',
    'paid media intern',
    'cpt coding intern',
    'cpt coder',
    'unpaid internship',
    'internship',
    '2027',
  ])('%s is searched as typed', (typed) => expect(widened(typed)).toBeUndefined());
});

describe('IT or tech beside an industry (#989)', () => {
  it.each([
    ['government it jobs', 'government jobs'],
    ['Federal Government IT', 'Federal Government'],
    ['public sector it jobs in Texas', 'public sector jobs in Texas'],
    ['healthcare technology jobs', 'healthcare jobs'],
    ['tech jobs in healthcare', 'healthcare jobs'],
    ['it jobs in the public sector', 'public sector jobs'],
    ['tech jobs in the banking industry in New York', 'banking jobs in New York'],
    ['remote healthcare it jobs', 'remote healthcare jobs'],
    ['government it jobs remote', 'government jobs remote'],
    ['healthcare it jobs full time', 'healthcare jobs full time'],
    ['tech jobs in healthcare remote', 'healthcare jobs remote'],
    ['healthcare it remote', 'healthcare remote'],
    ['healthcare it full time remote in Texas', 'healthcare full time remote in Texas'],
    ['information technology jobs in healthcare', 'healthcare jobs'],
    ['healthcare information technology jobs', 'healthcare jobs'],
    ['remote tech jobs in healthcare', 'remote healthcare jobs'],
    ['government it jobs 5 years experience', 'government jobs'],
    ['government it 5 years experience', 'government'],
    ['tech jobs in healthcare no degree', 'healthcare jobs'],
  ])('%s is %s', (typed, asked) => expect(widened(typed)).toBe(asked));

  it.each([
    'automotive tech jobs',
    'government it support',
    'healthcare it manager',
    'healthcare it senior manager',
    'healthcare it remote support',
    'government it contract manager',
    'government it contract jobs in Texas',
    'non-tech jobs in healthcare',
    'non-government it jobs',
    'health tech jobs in government',
    'tech jobs in Texas',
    'it jobs',
  ])('%s is searched as typed', (typed) => expect(widened(typed)).toBeUndefined());
});

describe('in the industry (#992)', () => {
  it.each([
    ['software engineer in the defense industry', 'software engineer in defense'],
    // #1057
    ['gaming software engineer', 'game software engineer'],
    ['software engineer at a gaming company', 'software engineer game'],
    ['video game developer in Austin', 'game developer in Austin'],
    ['software engineer in the gaming industry', 'software engineer game'],
    ['software engineer video games', 'software engineer game'],
    ['data analyst in finance industry in New York', 'data analyst in finance in New York'],
    ['product manager in the banking sector remote', 'product manager in banking remote'],
    ['software engineer in the real estate industry', 'software engineer in real estate'],
    ['software engineer in the tech industry', 'software engineer'],
    ['software engineer in the industry', 'software engineer'],
    ['software engineer in this industry in Texas', 'software engineer in Texas'],
    ['data analyst in the information technology sector', 'data analyst'],
    ['jobs in the healthcare industry', 'jobs in healthcare'],
  ])('%s is %s', (typed, asked) => expect(widened(typed) ?? typed).toBe(asked));

  it.each([
    'software engineer in the public sector',
    'software engineer in private sector',
    'analyst in Texas public sector',
    'engineer in the oil and gas industry',
    'industry analyst',
    'sector lead in Texas',
  ])('%s is searched as typed', (typed) => expect(widened(typed)).toBeUndefined());

  it('reads jobs in the tech industry as any job', () => {
    expect(aloneWords('jobs in the tech industry')).toBe('');
    expect(aloneWords('programming jobs in the IT sector')).toBe('software developer');
    expect(aloneWords('jobs in the information technology sector')).toBe('');
    expect(aloneWords('jobs in this industry')).toBe('');
    expect(aloneWords('jobs in the healthcare industry')).toBeUndefined();
  });
});

describe('who asks, and of what employer (#999)', () => {
  it.each([
    'software engineer for veterans',
    'veteran friendly software engineer',
    'women in tech software engineer',
    'faang software engineer',
    'software engineer at a big tech company',
    'software engineer fortune 500',
    'software engineer at top tech companies',
    'yc startup software engineer',
    'software engineer good benefits',
    'software engineer with equity',
    'software engineer equity',
    'software engineer unlimited pto',
    'software engineer with equity and good benefits',
    'software engineer at a faang or fortune 500 company',
    'software engineer faang/big tech',
    'software engineer in mnc',
    'software engineer product based company',
    'software engineer in service-based or product-based companies',
    'software engineer at a startup or big tech company',
    'software engineer at faang or startup',
  ])('%s is software engineer', (typed) => expect(widened(typed)).toBe('software engineer'));

  it.each([
    'software engineer in Seattle with good benefits',
    'software engineer with equity in Seattle',
  ])('%s keeps its place', (typed) => expect(widened(typed)).toBe('software engineer in Seattle'));

  it.each([
    ['data internship paid summer 2027', 'data internship summer 2027'],
    ['data internship paid or unpaid', 'data internship'],
    ['software engineer with equity remote', 'software engineer remote'],
    ['software engineer faang good benefits', 'software engineer'],
    ['software engineer 5 years experience good benefits', 'software engineer'],
    ['data internship at a startup paid', 'data internship'],
    ['software engineer good benefits remote', 'software engineer remote'],
    ['software engineer with good benefits Seattle', 'software engineer Seattle'],
  ])('%s is %s', (typed, asked) => expect(widened(typed)).toBe(asked));

  it.each([
    'veteran affairs analyst',
    'benefits analyst',
    'equity research analyst',
    'analyst private equity',
    'marketing intern paid social',
    'compensation and benefits analyst',
    'diversity and equity manager',
    'data analyst home equity',
    'data analyst for veterans affairs',
    "product manager for women's health",
    'software engineer 4 day week',
    'software engineer no weekends',
    'fortune teller',
  ])('%s is searched as typed', (typed) => expect(widened(typed)).toBeUndefined());
});

describe('tech jobs alone (#997)', () => {
  it.each([
    ['tech jobs', ''],
    ['Technology careers near me', ''],
    ['best tech jobs', ''],
    ['highest paying tech jobs', ''],
    ['jobs in tech', ''],
    ['tech jobs in Seattle', 'jobs in Seattle'],
    ['jobs in tech in Seattle', 'jobs in Seattle'],
    ['jobs at tech companies', ''],
    ["I'm looking for tech jobs", ''],
    ['I want a tech job', ''],
    ['looking for tech jobs in Seattle', 'jobs in Seattle'],
    ['tech company jobs in Seattle', 'jobs in Seattle'],
    ['tech internships', 'internship'],
    ['tech internship in Seattle', 'internship in Seattle'],
  ])('%s is "%s"', (typed, asked) => expect(aloneWords(typed, ['US'])).toBe(asked));

  it('reads "IT jobs" so in India alone', () => {
    expect(aloneWords('it jobs in Pune', ['IN'])).toBe('jobs in Pune');
    expect(aloneWords('looking for it jobs', ['IN'])).toBe('');
    expect(aloneWords('it jobs', ['US'])).toBeUndefined();
  });

  it.each([
    'tech',
    'alltech jobs',
    'Newtech careers',
    'jobs in tech sales',
    'georgia tech jobs',
    'tech sales jobs',
    'biotech jobs',
    'tech lead',
  ])('%s is searched as typed', (typed) => expect(aloneWords(typed, ['US'])).toBeUndefined());
});

describe('how students say it in the UK and India (#994)', () => {
  const now = new Date('2026-12-22T00:00:00Z');
  it.each([
    ['year in industry', 'internship'],
    ['software engineer year in industry', 'software engineer internship'],
    ['sandwich placement', 'internship'],
    ['data analyst sandwich year in London', 'data analyst internship in London'],
    ['industrial placement year', 'internship'],
    ['2026 batch', 'jobs entry level'],
    ['java developer 2027 passout', 'java developer entry level'],
    ['software engineer batch of 2026', 'software engineer entry level'],
    ['2025 or 2026 batch software engineer', 'software engineer entry level'],
    ['java developer 2025/2026 passouts', 'java developer entry level'],
    ['software engineer with a sandwich year in industry', 'software engineer internship'],
    ['a placement year in industry', 'internship'],
    ['sandwich placement year in industry', 'internship'],
    ['2025 batch', 'jobs entry level'],
    [
      'java developer 2026 batch or python developer',
      'java developer or python developer entry level',
    ],
    ['java developer 2026 batch or fresher in Pune', 'java developer in Pune entry level'],
    ['java developer 2025 batch or 2026 batch', 'java developer entry level'],
    ['java developer fresher or 2026 batch', 'java developer entry level'],
    ['2026 batch/fresher data analyst', 'data analyst entry level'],
    ['java developer 2024 to 2026 batch', 'java developer entry level'],
    ['java developer 2026 batch passouts', 'java developer entry level'],
    ['2021 batch java developer', 'java developer'],
    ['java developer 2020 passout 5 years experience', 'java developer'],
    ['data analyst 0-1 years experience required', 'data analyst entry level'],
    ['data analyst 0-1 years of professional experience', 'data analyst entry level'],
    ['0-1 years experience', 'jobs entry level'],
    ['data analyst 0 to 1 year exp', 'data analyst entry level'],
    ['data analyst 0-2 years', 'data analyst'],
    ['placement year in industry', 'internship'],
    ['software engineer placement year', 'software engineer internship'],
  ])('%s is %s', (typed, asked) => expect(widened(typed, [], now)).toBe(asked));

  it.each([
    ['btech jobs', 'jobs entry level'],
    ['B.Tech', 'jobs entry level'],
    ['bca fresher', 'jobs entry level'],
    ['btech 2026 batch', 'jobs entry level'],
    ['btech jobs in Bangalore', 'jobs in Bangalore entry level'],
    ['btech in Pune', 'jobs in Pune entry level'],
    ['java developer btech or python developer', 'java developer or python developer'],
    ['java developer btech or mca in Pune', 'java developer in Pune'],
    ['btech openings', 'jobs entry level'],
    ['btech job vacancy in Pune', 'jobs in Pune entry level'],
    ['off campus drive', 'jobs entry level'],
    ['software engineer off campus placement drive', 'software engineer entry level'],
    ['pool campus recruitment drive 2026', '2026 entry level'],
    ['off campus recruitment manager btech', 'off campus recruitment manager'],
    ['off-campus hiring python developer', 'python developer entry level'],
    ['data analyst no btech', 'data analyst'],
    ['java developer without a btech degree', 'java developer'],
    ['mca or java developer', 'java developer'],
    ['btech/mtech jobs', 'jobs entry level'],
    ['BE/BTech jobs', 'jobs entry level'],
    ['java developer B.E/B.Tech/M.E', 'java developer'],
    ['btech or be fresher', 'jobs entry level'],
    ['java developer btech required', 'java developer'],
    ['data analyst btech not required', 'data analyst'],
    ['btech not required jobs in Pune', 'jobs in Pune'],
    ['btech required jobs in Pune', 'jobs in Pune entry level'],
    ['btech or mca jobs', 'jobs entry level'],
    ['btech jobs remote', 'jobs remote entry level'],
    ['data analyst bca or mca', 'data analyst'],
    ['btech jobs senior data engineer', 'jobs senior data engineer'],
    ['btech jobs 5 years experience', 'jobs'],
    ['mca java developer', 'java developer'],
    ['software engineer btech', 'software engineer'],
  ])('%s in India is %s', (typed, asked) => expect(widened(typed, ['IN'], now)).toBe(asked));

  it.each([
    'mca sales',
    'on campus it support manager',
    'off campus drive',
    'btech jobs',
    'batch engineer',
    'sandwich maker',
    'industrial engineer',
    'industrial placement consultant',
    'sandwich placement coordinator',
  ])('%s is searched as typed elsewhere', (typed) =>
    expect(widened(typed, ['US'], now)).toBeUndefined(),
  );

  it.each([
    'data analyst 2 year in industry',
    'software engineer five year in industry',
    'data analyst 1 year in the industry',
  ])('%s asks for no internship', (typed) =>
    expect(widened(typed, [], now) ?? typed).not.toMatch(/intern/),
  );
});

describe('a field of study, and what a job is not (#942)', () => {
  it.each([
    ['computer science jobs', 'software developer'],
    ['jobs for computer science majors', 'software developer'],
    ['remote coding jobs', 'remote software developer'],
    ['jobs for cs grads', 'software developer entry level'],
    ['jobs for computer science graduate students', 'software developer entry level'],
    ['computer programming jobs', 'software developer'],
    ['jobs for recent computer science graduates', 'software developer entry level'],
    ['cs graduate jobs', 'software developer entry level'],
    ['cs major jobs', 'software developer'],
    ['computer science internships', 'software developer internship'],
    ['internships for computer science students', 'software developer internship'],
    ['jobs in computer programming', 'software developer'],
    ['software engineer walk in interview today', 'software engineer'],
    ['software engineer not remote', 'software engineer onsite'],
    ['non-remote jobs in Seattle', 'onsite jobs in Seattle'],
    ['software engineer visa transfer', 'software engineer visa sponsorship'],
    ['software engineer h1b transfer', 'software engineer visa sponsorship'],
    ['software engineer green card sponsorship', 'software engineer visa sponsorship'],
    ['high paying software engineer', 'software engineer'],
    ['six figure tech jobs', 'tech jobs over 100k'],
    ['remote software engineer worldwide', 'remote software engineer'],
    ['worldwide remote software engineer', 'remote software engineer'],
    ['remote worldwide software engineer', 'remote software engineer'],
    ['software engineer walk in interview', 'software engineer'],
  ])('reads "%s" as "%s"', (typed, line) => {
    expect(widened(typed)).toBe(line);
  });

  it('asks for six figures, except in India', () => {
    expect(widened('software engineer six figures', ['US'])).toBe('software engineer over 100k');
    expect(widened('software engineer six figures', ['IN'])).toBe('software engineer');
    expect(widened('software engineer six figures in Bangalore', ['US'])).toBe(
      'software engineer in Bangalore',
    );
    expect(widened('software engineer six figures in Austin TX', ['IN'])).toBe(
      'software engineer in Austin TX over 100k',
    );
  });

  it('reads a contract and six figures together', () => {
    const line = widened('big data freelance six figures', ['US']) ?? '';
    expect(readWish(line, ['US']).call).toMatchObject({
      employmentType: 'contract',
      minPay: { amount: 100_000 },
    });
  });

  it.each(['over', 'at least', 'paying over', 'with'])('reads "%s six figures"', (said) => {
    const line = widened(`software engineer ${said} six figures in Seattle`, ['US']) ?? '';
    expect(readWish(line, ['US']).call).toMatchObject({
      query: 'software engineer',
      place: ['Seattle'],
      minPay: { amount: 100_000 },
    });
  });

  it.each([
    'medical coding jobs',
    'non-coding jobs',
    'software engineer at Worldwide Express',
    'software engineer Worldwide Express',
    'software engineer at Worldwide',
    'tech jobs no coding jobs',
    'computer science teacher',
    'no coding jobs',
    'no computer programming jobs',
    'software engineer night shift',
    'software engineer no travel',
    'walk-in clinic nurse',
    'green card paralegal',
    'citizen developer',
    'pay equity analyst',
    'help wanted',
    'engineer at Microsoft Gaming',
    'small business analyst',
    'software engineer non-US citizens',
    'citizens bank engineer',
    'us citizenship analyst',
    'boston scientific engineer',
    'georgia power',
    'texas quality',
    'new york times engineer',
    'georgia tech engineering',
    'mobile testing',
  ])('leaves "%s" as typed', (typed) => {
    expect(widened(typed)).toBeUndefined();
  });
});

describe('graduate schemes and kinds of contract (#945)', () => {
  it.each([
    ['graduate scheme software engineer', 'software engineer entry level'],
    ['software engineer graduate programme', 'software engineer entry level'],
    ['software engineer permanent', 'software engineer'],
    ['permanent software engineer', 'software engineer'],
    ['software engineer on a permanent basis', 'software engineer'],
    ['software engineer full time/permanent', 'software engineer full time'],
    ['software engineer full time or permanent', 'software engineer full time'],
    ['software engineer full time OR permanent', 'software engineer full time'],
    ['software engineer - permanent', 'software engineer'],
    ['permanent or full time software engineer', 'full time software engineer'],
    ['software engineer permanent only', 'software engineer'],
    ['software engineer permanent, no contract', 'software engineer'],
    ['software engineer must be permanent', 'software engineer'],
    ['software engineer permanent resident', 'software engineer'],
    ['software engineer in US permanent resident', 'software engineer in US'],
    ['java developer in Portland, OR permanent', 'java developer in Portland, OR'],
    ['graduate scheme research analyst', 'research analyst entry level'],
    ['data analyst graduate scheme', 'data analyst entry level'],
    ['graduate scheme London', 'London entry level'],
    ['London graduate scheme', 'London entry level'],
    ['permanent London', 'London'],
    ['permanent DMV', 'jobs DMV'],
    // #954
    ['seattle data science', 'data science in seattle'],
    ['in seattle data science', 'data science in seattle'],
    ['near seattle data science', 'data science near seattle'],
    ['seattle quality assurance engineer', 'quality assurance engineer in seattle'],
    ['read only memory startup', 'read only memory'],
    ['Austin, TX engineering manager', 'engineering manager in Austin, TX'],
    ['remote seattle data science', 'remote data science in seattle'],
    ['seattle data science remote', 'data science remote in seattle'],
    ['software engineer seattle only', 'software engineer seattle'],
    ['java developer c2h', 'java developer contract'],
    ['freelance DMV', 'jobs DMV contract'],
    ['freelance London', 'London contract'],
    ['software engineer internship or graduate scheme', 'software engineer internship'],
    ['graduate scheme or internship software engineer', 'internship software engineer'],
    ['graduate scheme/graduate job software engineer', 'job software engineer entry level'],
    ['software engineer Portland OR graduate scheme', 'software engineer Portland OR entry level'],
    ['software engineer contract, not permanent', 'software engineer contract'],
    ['non-permanent software engineer', 'software engineer contract'],
    ['non-permanent contract manager', 'contract manager contract'],
    ['contract manager, not permanent', 'contract manager contract'],
    ['software engineer for green card holders', 'software engineer'],
    // #1054
    ['java developers wanted', 'java developers'],
    ['java developers wanted in Austin', 'java developers in Austin'],
    ['software engineer needed remote', 'software engineer remote'],
    ['engineers wanted Seattle', 'engineers Seattle'],
    ['software engineer jobs that pay well', 'software engineer jobs'],
    ['software engineer at big companies', 'software engineer'],
    ['small company data analyst', 'data analyst'],
    ['software engineer at a well-known company in Austin', 'software engineer in Austin'],
    // #1053
    ['us citizens only software engineer', 'software engineer'],
    ['software engineer citizens only', 'software engineer'],
    ['software engineer for US citizens', 'software engineer'],
    ['software engineer in the US citizens only', 'software engineer in the US'],
    ['software engineer in US, citizens only', 'software engineer in US'],
    ['US citizens or green card holders software engineer', 'software engineer'],
    ['software engineer not a US citizen', 'software engineer'],
    ["software engineer I don't need sponsorship", 'software engineer'],
    ['software engineer do not need visa sponsorship', 'software engineer'],
    ['no sponsorship needed developer', 'developer'],
    ['software engineer no visa sponsorship required', 'software engineer'],
    ['full time permanent jobs in London', 'full time jobs in London'],
    ['remote permanent jobs in London', 'remote jobs in London'],
    ['permanent jobs London', 'jobs London'],
    ['permanent role software engineer', 'software engineer'],
    ['permanent staff software engineer', 'staff software engineer'],
    ['permanent employment lawyer', 'employment lawyer'],
    ['permanent or contract to hire software engineer', 'software engineer'],
    ['software engineer temp to perm or contract', 'software engineer contract'],
    ['software engineer London in a permanent role', 'software engineer London'],
    ['software engineer looking for permanent', 'software engineer'],
    ['software engineer as a permanent employee', 'software engineer'],
    ['software engineer contract to perm', 'software engineer contract'],
    ['permanent contract software engineer', 'software engineer'],
    ['software engineer permanent contract London', 'software engineer London'],
    ['permanent jobs in London', 'jobs in London'],
    ['software engineer 12 month contract', 'software engineer contract'],
    ['software engineer 6-12 month fixed term', 'software engineer fixed term'],
    ['software engineer 12 month ftc', 'software engineer fixed term'],
    ['software engineer contract 12 months', 'software engineer contract'],
    ['software engineer 12 month internship', 'software engineer internship'],
    ['contract or permanent software engineer', 'software engineer'],
    ['perm/ftc developer', 'developer'],
    ['permanent or fixed term contract software engineer', 'software engineer'],
    ['fixed term contract or permanent software engineer', 'software engineer'],
    ['software engineer 12 month fixed term contract', 'software engineer fixed term contract'],
    ['perm or contract or freelance developer', 'developer'],
  ])('reads "%s" as "%s"', (typed, line) => {
    expect(widened(typed, ['GB'])).toBe(line);
  });

  it('keeps a contract that is the work itself', () => {
    expect(widened('permanent contract manager', ['GB'])).toBe('contract manager');
    expect(widened('software engineer permanent contract', ['GB'])).toBe('software engineer');
  });

  it.each([
    'graduate programme manager',
    'graduate program analyst',
    'coordinator, graduate programs',
    'director of graduate programmes',
    'graduate program support',
    'permanent way engineer',
    'permanent or contract manager',
    '12 month roadmap manager',
  ])('leaves "%s" as typed', (typed) => {
    expect(widened(typed, ['GB'])).toBeUndefined();
  });

  it('reads FTC as a contract in the UK alone', () => {
    expect(widened('ftc attorney', ['US'])).toBeUndefined();
  });

  it('keeps "permanent or contract" and "contract to perm" as they were', () => {
    expect(widened('software engineer temp to perm', ['GB'])).toBe('software engineer contract');
    expect(widened('software engineer permanent or freelance', ['GB'])).toBe('software engineer');
  });
});

it("writes a state's code so that it is read again (#954)", () => {
  expect(widened('ny data science', ['US'])).toBe('data science in NY');
  expect(widened('ny data science', ['IN'])).toBeUndefined();
});

it("leaves an employer's name, with the person's country known (#954)", () => {
  for (const typed of [
    'georgia power',
    'georgia power jobs',
    'georgia power engineer',
    'boston scientific',
    'new york power',
    'virginia tech',
  ])
    expect(widened(typed, ['US'])).toBeUndefined();
});

describe('a search said as a sentence (#956)', () => {
  it.each([
    ['software engineer within 10 miles of seattle', 'software engineer near seattle'],
    ['within 25 miles of seattle', 'near seattle'],
    ['java developer within an hour of boston', 'java developer near boston'],
    ['java developer 30 minutes drive from boston', 'java developer near boston'],
    ['no experience jobs for international students', 'jobs visa sponsorship entry level'],
    ['data analyst within commuting distance of Austin', 'data analyst near Austin'],
    ['what jobs are available in seattle', 'jobs in seattle'],
    ['are there any data analyst jobs in boston', 'data analyst jobs in boston'],
    ['help me find a job as a data analyst', 'data analyst'],
    ['can you show me data engineer jobs in texas', 'data engineer jobs in texas'],
    ['data analyst roles that are remote', 'data analyst roles remote'],
    ['jobs that hire international students', 'jobs visa sponsorship'],
    ['software jobs that are open to international students', 'software jobs visa sponsorship'],
    ['jobs for international students', 'jobs visa sponsorship'],
    [
      'software engineer jobs for international students',
      'software engineer jobs visa sponsorship',
    ],
  ])('reads "%s" as "%s"', (typed, left) => {
    expect(widened(typed, ['US'])).toBe(left);
  });

  it.each([
    'list manager',
    'nurse $40 an hour to $50 an hour',
    '$60 an hour around Seattle',
    'show producer',
    'international student advisor',
    'advisor for international students',
    'companies not hiring international students',
    'companies not actively hiring foreign workers',
    "companies that won't hire international students",
    'software jobs Israel',
    'jobs Islington',
    'what',
    'find',
  ])('leaves "%s" as typed', (typed) => {
    expect(widened(typed, ['US'])).toBeUndefined();
  });
});

describe('a job without its skills, the last try (#958)', () => {
  it.each([
    ['aws data engineer', 'data engineer'],
    ['data engineer aws in Austin, TX', 'data engineer in Austin, TX'],
    ['aws data engineer in New York or New Jersey', 'data engineer in New York or New Jersey'],
    ['data engineer with spark', 'data engineer'],
    ['data engineer, spark', 'data engineer'],
    ['data engineer with spark and aws in Seattle', 'data engineer in Seattle'],
    ['aws remote data engineer', 'remote data engineer'],
    ['aws remote data engineer $60/hr', 'remote data engineer $60/hr'],
    [
      'aws remote data engineer in New York or New Jersey',
      'remote data engineer in New York or New Jersey',
    ],
    ['apache spark data engineer', 'data engineer'],
    ['data engineer, remote, spark', 'data engineer, remote'],
    ['data engineer - aws', 'data engineer'],
    ['data engineer with spark experience', 'data engineer'],
    ['spark and nlp data engineer', 'data engineer'],
    ['data engineer with experience in spark', 'data engineer'],
    ['aws data engineer $100k - $120k', 'data engineer $100k - $120k'],
    ['remote, spark, data engineer', 'remote, data engineer'],
    ['data engineer, remote, aws, in Seattle', 'data engineer, remote, in Seattle'],
    ['data engineer (aws) in Seattle', 'data engineer in Seattle'],
    ['front end developer react', 'front end developer'],
    ['network engineer cisco', 'network engineer'],
    ['remote senior data engineer spark', 'remote senior data engineer'],
    // #1144
    ['react redux developer', 'react developer'],
    ['senior react redux developer', 'senior react developer'],
    ['nodejs express developer', 'nodejs developer'],
    ['react redux developer jobs', 'react developer jobs'],
    ['sr react redux developer', 'sr react developer'],
    ['python microservices developer in Austin', 'python developer in Austin'],
    ['data engineer bigquery', 'data engineer'],
    ['data engineer with redshift and informatica', 'data engineer'],
    ['devops engineer helm', 'devops engineer'],
  ])('reads "%s" as "%s"', (typed, left) => {
    expect(withoutSkills(typed, ['US'])).toBe(left);
  });

  it.each([
    'python developer',
    'cisco software engineer',
    'network engineer at cisco',
    'data engineer',
    'ts/sci data engineer',
    'java aws',
    'agile coach',
    'ts/sci powershell developer',
    'datadog software engineer',
    'informatica software engineer',
    'powershell developer',
    'rest api developer',
    'react redux',
    'react developer',
    'express lane manager',
    'software engineer at american express',
    'aws',
    'excel',
  ])('has none for "%s"', (typed) => {
    expect(withoutSkills(typed, ['US'])).toBeUndefined();
  });

  it.each([
    ['l1 support', 'first line support'],
    ['Tier 2 support engineer', 'second line support engineer'],
    ['level 1 it support', 'first line support'],
  ])('reads "%s" as "%s"', (typed, left) => {
    expect(inSupportLines(typed)).toBe(left);
  });

  it('leaves a grade: "software engineer l2"', () => {
    expect(inSupportLines('software engineer l2')).toBeUndefined();
  });
});

describe('a support job without its tier (#1091)', () => {
  it.each([
    ['help desk tier 1', 'help desk'],
    ['tier 1 help desk', 'help desk'],
    ['help desk technician, tier 2, remote', 'help desk technician, remote'],
    ['help desk (tier 1)', 'help desk'],
    ['IT support - tier 1', 'IT support'],
    ['IT support 1st line', 'IT support'],
    ['L1/L2 support', 'IT support'],
    ['L3 / L2 support in Austin', 'IT support in Austin'],
    ['1st, 2nd & 3rd line support', 'IT support'],
    ['tier 1, 2 or 3 help desk', 'help desk'],
    ['help desk Portland OR tier 1', 'help desk Portland OR'],
    ['help desk tier 1 and 2-3 years experience', 'help desk'],
    ['technical support engineer L2', 'technical support engineer'],
    ['technical support representative tier 1', 'technical support representative'],
    ['java support L2', 'java support'],
    ['NOC support engineer L1', 'NOC support engineer'],
    ['SOC analysts tier 1', 'SOC analysts'],
    ['SOC tier 1 analyst', 'SOC analyst'],
    ['soc l1, Austin', 'SOC analyst, Austin'],
    ['SOC L1 entry level', 'SOC analyst entry level'],
    ['SOC support analyst tier 2', 'SOC support analyst'],
    ['help desk tier 1 visa sponsorship', 'help desk visa sponsorship'],
    ['remote tier 1 support', 'remote IT support'],
    ['L1-L4 support', 'IT support'],
    ['L0/L1 support', 'IT support'],
    ['2nd level support', 'IT support'],
    ['help-desk tier 1', 'help-desk'],
    ['L1 support engineer visa sponsorship', 'support engineer visa sponsorship'],
    ['looking for tier 1 help desk', 'help desk'],
    ['looking for L2 support', 'IT support'],
    ['contract L2 support', 'contract IT support'],
    ['tier 1–2 help desk', 'help desk'],
    ['L1 - L3 support', 'IT support'],
    ['SOC L2 senior analyst', 'SOC senior analyst'],
    ['help desk tier 1 in New York or New Jersey', 'help desk in New York or New Jersey'],
    ['tier 1 help desk remote or hybrid', 'help desk remote or hybrid'],
    ['help desk tier 1 $25/hr', 'help desk $25/hr'],
    ['TS/SCI help desk tier 2', 'TS/SCI help desk'],
    ['24/7 help desk tier 1', '24/7 help desk'],
    ['remote SOC L1', 'remote SOC analyst'],
    ['SOC L1 Austin', 'SOC analyst Austin'],
    ['SOC tier 1 jobs', 'SOC analyst jobs'],
    ['SOC L1 openings', 'SOC analyst openings'],
    ['senior SOC L2', 'senior SOC analyst'],
    ['senior L2 support', 'senior IT support'],
    ['L2 support vacancies', 'IT support vacancies'],
    ['L2-support', 'IT support'],
    ['Office 365 support L2', 'Office 365 support'],
    ['help desk tier 1 - 6 month contract', 'help desk, contract'],
    ['cybersecurity SOC tier 1', 'cybersecurity SOC analyst'],
    ['SOC tier 1 2nd shift', 'SOC analyst 2nd shift'],
    ['SOC L1 24/7', 'SOC analyst 24/7'],
    ['help desk IN tier 1', 'help desk IN'],
    ['help desk tier 1, 2 or 3 years experience', 'help desk'],
    ['help desk tier 1, 2 or more years experience', 'help desk'],
    ['contract L2 operations support', 'operations support contract'],
    ['L1 support executive', 'support executive'],
    ['L2 support Linux', 'support Linux'],
    ['office support tier 1', 'office support'],
    ['SOC tier 1 at Deloitte', 'SOC analyst at Deloitte'],
    ['L2 support at Visa', 'IT support at Visa'],
    ['SOC - L1 Analyst', 'SOC Analyst'],
    ['NOC - L1 Engineer', 'NOC Engineer'],
    ['Help Desk, Tier 1 Analyst', 'Help Desk, Analyst'],
    ['IT Support - Senior L2 Engineer', 'IT Support Senior Engineer'],
    ['support engineer (L2) - Austin', 'support engineer Austin'],
    ['NOC engineer - tier 1', 'NOC engineer'],
    ['a tier 1 support job in Austin', 'an IT support job in Austin'],
    ['the L2 support', 'the IT support'],
    ['intern L1 support', 'intern IT support'],
    ['lead senior L2 support', 'lead senior IT support'],
    ['2nd shift tier 1 support', '2nd shift IT support'],
    ['night shift L2 support', 'night shift IT support'],
    ['24/7 tier 1 support', '24/7 IT support'],
    ['SOC L1 night shift', 'SOC analyst night shift'],
    ['helpdesk analyst L2', 'helpdesk analyst'],
    ['L1 support or L2 in Austin', 'IT support in Austin'],
    [
      'L2 application support and maintenance engineer',
      'application support and maintenance engineer',
    ],
    ['NOC/L1 analyst', 'NOC analyst'],
    ['help desk L2 experience', 'help desk'],
    ['security operations analyst L1', 'security operations analyst'],
    ['support for L2 in Austin', 'IT support in Austin'],
    ['L2 support at Infosys', 'IT support at Infosys'],
    ['L2 support night shift', 'IT support night shift'],
    ['L2 support for SAP', 'support for SAP'],
    ['tier 1 support for night shift', 'IT support for night shift'],
    ['L1 and/or L2 support', 'IT support'],
    ['help desk tier 1 and/or tier 2', 'help desk'],
    ['help desk tier 1 h1b visa', 'help desk h1b visa'],
    ['tier 1 help desk Fort Wayne, IN', 'help desk Fort Wayne, IN'],
    ['help desk L1 and 2nd line in Austin', 'help desk in Austin'],
    ['L1 or 2nd line support', 'IT support'],
    ['tier 1 help desk portland or', 'help desk portland or'],
    ['support jobs with tier 1 and tier 2', 'IT support jobs'],
    ['support for L2', 'IT support'],
    ['jobs in L2 support', 'jobs in IT support'],
    ['L2 support job openings', 'IT support job openings'],
    ['SOC L1 job openings', 'SOC analyst job openings'],
    ['search engine support L2', 'search engine support'],
    ['support engineer with L2/L3 experience', 'support engineer'],
    ['help desk with tier 1 and tier 2 experience', 'help desk'],
    ['L2 onsite support', 'onsite IT support'],
    ['remote desktop support L2', 'remote desktop support'],
    ['help desk tiers 1 and 2', 'help desk'],
    ['support L1 5 years experience', 'IT support'],
    ['L2 support 5 years experience', 'IT support'],
    ['L2 support no degree', 'IT support'],
    ['L2 support W2', 'IT support'],
    ['L1 support fresher', 'IT support entry level'],
    ['L2 support C2C', 'IT support contract'],
    ['get me L2 support', 'IT support'],
    ['please find me L2 support', 'IT support'],
    ['we need L2 support', 'IT support'],
    ['looking for any SOC L1', 'SOC analyst'],
    ['help desk tier 1, 3 pm to 11 pm', 'help desk, 3 pm to 11 pm'],
    ['help desk tier 1, 2 to 11 pm', 'help desk, 2 to 11 pm'],
    ['help desk tier 1, 4:30', 'help desk, 4:30'],
    ['help desk tier 1 and 3 month contract', 'help desk contract'],
    ['help desk L2+', 'help desk'],
    ['help desk tier 2+, remote', 'help desk, remote'],
    ['looking for tier 1 helpdesk', 'helpdesk'],
    ['I need L1 NOC', 'NOC'],
    ['in-office L2 support engineer', 'support engineer in-office'],
    ['fully-remote L2 desktop support', 'desktop support fully-remote'],
    ['L2 support or L3', 'IT support'],
    ['tier 1 or help desk', 'help desk'],
    ['remote or hybrid tier 1 help desk', 'remote or hybrid help desk'],
    ['fully remote L2 desktop support', 'desktop support fully remote'],
    ['senior remote tier 1 desktop support', 'senior desktop support remote'],
    ['on site L1 support engineer', 'support engineer on site'],
    ['SOC security analyst tier 1', 'SOC security analyst'],
    ['Seattle desktop support tier 1', 'desktop support in Seattle'],
    ['technical support L1, 4 lpa', 'technical support, 4 lpa'],
    ['help desk L1, 3 to 4 lakhs', 'help desk, 3 to 4 lakhs'],
    ['PL/SQL support L2', 'PL/SQL support'],
    ['production support and maintenance L2', 'production support and maintenance'],
    ['L2+ support', 'IT support'],
    ['help desk tier 2 or higher', 'help desk'],
    ['L2 level support', 'IT support'],
    ['help desk tier 1, 2-3 days a week', 'help desk, 2-3 days a week'],
    ['help desk tier 1, 4/10 schedule', 'help desk, 4/10 schedule'],
    ['help desk tier 1, 3 nights a week', 'help desk, 3 nights a week'],
    ['onsite L1 support engineer', 'support engineer onsite'],
    ['remote tier 1 desktop support', 'desktop support remote'],
    ['hybrid L2 support', 'IT support hybrid'],
    ['L2 support engineer C++', 'support engineer C++'],
    ['help desk tier 1 day shift', 'help desk day shift'],
    ['I’m looking for L2 support', 'IT support'],
    ['Sr SOC L2', 'Sr SOC analyst'],
    ['1st line/L1 support', 'IT support'],
    ['L2 support jobs', 'IT support jobs'],
    ['I need L2 support', 'IT support'],
    ['looking for SOC L1', 'SOC analyst'],
    ['L1.5 support engineer', 'support engineer'],
    ['L1+L2 support', 'IT support'],
    ['help desk tier 1, 3-month contract', 'help desk, contract'],
    ['Austin L2 support', 'IT support in Austin'],
    ['IT support L2, 3 month contract', 'IT support, contract'],
    ['help desk tier 1, 3 days a week', 'help desk, 3 days a week'],
  ])('reads "%s" as "%s"', (typed, left) => {
    expect(withoutTier(typed, ['US'])).toBe(left);
  });

  it.each([
    'software engineer l2',
    'SoC design engineer L2',
    '1st line manager',
    'help desk',
    'IT support L1 visa',
    'help desk at L3 Harris',
    'L3Harris help desk',
    'L3-Harris help desk',
    'L1 support and L2 support',
    'L2 support, L3 support',
    'help desk no tier 1',
    'application support at a tier 1 bank',
    'help desk at a level 1 trauma center',
    'help desk level 3 security clearance',
    'help desk level 3 clearance required',
    'service desk analyst NPPV level 3',
    'social media support L1',
    'tier 1 help desk Columbus, IN',
    'help desk with level 3 clearance',
    'CMMC level 2 support',
    'NVQ level 3 support worker',
    'L1 support/L2 support',
    'L2 support to L3',
    'L1 support plus L2',
    'L1 support up to L3',
    'network support L2/L3 switching',
    'network support engineer L2 L3 protocols',
    'tier 1 investment bank application support',
    'level 1 trauma center help desk',
    'EV level 2 charger support',
    'software engineer L2 customer support',
    'product manager L3 support tools',
    'help desk other than tier 1',
    'support above L1',
    'anything but L1 support',
    'support engineer, avoid L1',
    'help desk, not L1',
    'L1 support, no L2',
    'tier 1 help desk, not tier 2',
    'L1 support, not L2 or L3',
    'help desk in tier 1 city',
    'SoC verification L2',
    'software engineer L2, customer support',
    'software engineer L2 - customer support',
    'software engineer (L2) customer support',
    'customer support, L2 software engineer',
    'technical support engineer C++',
    'help desk level 2+ years',
    'L1 support/network engineer',
    'help desk -',
    'Level 3 Communications support engineer',
    'H1B or L1 help desk',
    'IT support L2 visa',
    'IT support tier 4 visa',
    'IT support visa L1',
    'help desk L1 work visa',
    'IT support tier 2 visa',
    'help desk LI',
    'SoC, verification engineer L3',
    'help desk L2 EAD',
    'L3 Technologies help desk',
    'design verification engineer L3, SoC',
    'software engineer L2 or support engineer L1',
    'IT support L1 or H1B',
    'IT support IAT level 2',
    'help desk IAT level II',
    'IT support entry level 2-3 years',
  ])(
    'leaves "%s": a grade, a visa, a certificate, an employer, years, two jobs, or no tier',
    (typed) => {
      expect(withoutTier(typed, ['US'])).toBeUndefined();
    },
  );
});

it('leaves a line with a word it does not know as it is (#1091)', () => {
  const words = [
    'clearance',
    'trauma center',
    'charger',
    'supplier',
    'patient',
    'not',
    'other than',
    'city',
  ];
  for (const word of words)
    for (const tier of ['L1', 'tier 2', '2nd line'])
      for (const job of ['support', 'help desk', 'SOC analyst'])
        for (const typed of [
          `${word} ${tier} ${job}`,
          `${tier} ${word} ${job}`,
          `${job} ${tier} ${word}`,
        ])
          expect(withoutTier(typed, ['US']), typed).toBeUndefined();
});

// As `typed-combinations.test.ts`: a loaded CI runner takes many times a laptop's time.
it('never ends as any support, nor loses another wish, however a tier is typed (#1091)', {
  timeout: 60_000,
}, () => {
  const starts = [
    '',
    'looking for ',
    'jobs in ',
    'a ',
    'intern ',
    '2nd shift ',
    'senior ',
    'remote ',
    'contract ',
    'Austin ',
  ];
  const tiers = ['L1', 'tier 2', 'L1/L2', 'tier 1-3', '2nd line', 'L2+'];
  const jobs = ['support', 'help desk', 'support engineer', 'desktop support', 'SOC'];
  const ends = [
    '',
    ' in Austin',
    ', hybrid',
    ' 5 years experience',
    ' no degree',
    ' $25/hr',
    ' job openings',
  ];
  const wishes = ({ remote, workplace, employmentType, minPay, place }: Call) => ({
    remote,
    workplace,
    employmentType,
    minPay,
    place,
  });
  let tried = 0;
  for (const start of starts)
    for (const tier of tiers)
      for (const job of jobs)
        for (const end of ends)
          for (const typed of [`${start}${tier} ${job}${end}`, `${start}${job} ${tier}${end}`]) {
            const left = withoutTier(typed, ['US']);
            if (left === undefined) continue;
            tried += 1;
            const [was, is] = [typed, left].map((line) => readWish(line, ['US']).call) as [
              Call,
              Call,
            ];
            expect(is.query, typed).not.toMatch(/^(?:support|soc)$/i);
            expect({ typed, ...wishes(is) }).toEqual({
              typed,
              ...wishes(was),
              place: was.place ?? is.place,
            });
          }
  expect(tried).toBeGreaterThan(2_000);
});

it.each([
  'remote tier 1 desktop support',
  'onsite L1 support engineer',
  'hybrid L2 support',
  'remote L2 help desk in Texas',
])('keeps where "%s" is worked (#1091)', (typed) => {
  const where = (line = '') => {
    const { remote, workplace, place } = readWish(line, ['US']).call;
    return { remote, workplace, place };
  };
  expect(where(withoutTier(typed, ['US']))).toEqual(where(typed));
});

describe('words that name no work, alone (#963)', () => {
  it.each([
    ['stem opt', 'visa sponsorship jobs'],
    ['OPT/CPT jobs', 'visa sponsorship jobs'],
    ['f1 visa', 'visa sponsorship jobs'],
    ['jobs for OPT students', 'visa sponsorship jobs'],
    ['opt jobs in Texas', 'visa sponsorship jobs in Texas'],
    ['sponsorship jobs', 'visa sponsorship jobs'],
    ['swift', 'swift developer'],
    ['swift jobs in Austin', 'swift developer in Austin'],
    ['sponsored jobs in Texas', 'visa sponsorship jobs in Texas'],
    ['programming jobs', 'software developer'],
    ['coder jobs in Seattle', 'software developer in Seattle'],
    ['computer science', 'software developer'],
    ['internships for OPT students', 'visa sponsorship internships'],
    ['latest jobs', ''],
    ['the best new jobs', ''],
    ['top jobs in Austin', 'jobs in Austin'],
    ['W2 only', ''],
    ['jobs', ''],
    ['jobs near me', ''],
    ['JOBS NEAR ME', ''],
    ['latest jobs near me', ''],
    ['opt jobs near me', 'visa sponsorship jobs'],
  ])('reads "%s" as "%s"', (typed, read) => {
    expect(aloneWords(typed)).toBe(read);
  });

  it.each([
    'new',
    'top',
    'jobs in Seattle',
    'jobs near US',
    'nurse jobs near me',
    'optical engineer',
    'CPT auditor',
    'medical coder jobs',
    'CNC programmer',
    'new york jobs',
    'top secret jobs',
    'best buy jobs',
    'visa',
    'visa jobs',
    'software engineer opt',
    'computer science teacher',
    'sponsorship manager',
    'SWIFT payments analyst',
    'corporate sponsorship',
  ])('leaves "%s" to the search', (typed) => {
    expect(aloneWords(typed)).toBeUndefined();
  });

  it('leaves "best" out before a job, and keeps an employer\'s', () => {
    expect(widened('best software engineer jobs', ['US'])).toBe('software engineer jobs');
    expect(widened('best paying software engineer jobs')).toBe('software engineer jobs');
    expect(widened('top paid data analyst roles')).toBe('data analyst roles');
    expect(widened('top data analyst jobs in Seattle')).toBe('data analyst jobs in Seattle');
    for (const employer of ['best buy jobs', 'Best Western jobs', 'Great Clips jobs'])
      expect(widened(employer, ['US'])).toBeUndefined();
  });
});

describe('a line that asks for no more than the newest jobs (#1040)', () => {
  it.each([
    'posted today',
    'jobs posted today',
    'jobs today',
    'new jobs today',
    'jobs posted this week',
    'jobs posted in the last 24 hours',
    'recently posted jobs',
    'fresh jobs',
    'week old jobs',
    'jobs last 3 days',
    'jobs from the past week',
  ])('reads "%s" as any job', (line) => {
    expect(aloneWords(line, ['US'])).toBe('');
  });

  it('keeps the place', () => {
    expect(aloneWords('jobs posted today in Seattle', ['US'])).toBe('jobs in Seattle');
    expect(aloneWords('jobs posted in the last week in Austin', ['US'])).toBe('jobs in Austin');
  });

  it.each([
    'USA Today',
    'today',
    'new',
    'new grad jobs',
    'java jobs today',
    '4 day week jobs',
    '4 day week jobs in Seattle',
    '6 month roles',
  ])('leaves "%s" to the search', (line) => {
    expect(aloneWords(line, ['US'])).toBeUndefined();
  });
});

describe('"jobs IT" as "IT jobs" (#1125)', () => {
  it.each([
    ['jobs IT', 'IT jobs'],
    ['jobs IT in Pune', 'IT jobs in Pune'],
    ['jobs, tech', 'tech jobs'],
    ['openings technology in Pune', 'technology openings in Pune'],
  ])('reads "%s"', (line, usual) => {
    expect(aloneWords(line, ['IN'])).toBe(aloneWords(usual, ['IN']));
    expect(aloneWords(line, ['IN'])).toBeDefined();
  });

  it('leaves IT support alone', () => {
    expect(aloneWords('jobs IT support', ['IN'])).toBeUndefined();
  });
});

it('tries two places side by side as either (#1129)', () => {
  expect(widened('software engineer seattle bellevue', ['US'])).toBe(
    'software engineer in seattle or bellevue',
  );
});

describe('words about the pay or about applying (#1131)', () => {
  it.each([
    ['software engineer salary', 'software engineer'],
    ['average salary software engineer', 'software engineer'],
    ['average salary for a data analyst', 'data analyst'],
    ['software engineer salary in Seattle', 'software engineer in Seattle'],
    ['software engineer salary New York', 'software engineer New York'],
    ['software engineer Seattle salary range', 'software engineer Seattle'],
    ['software engineer with good pay', 'software engineer'],
    ['data analyst pay range remote', 'data analyst remote'],
    ['software engineer apply online', 'software engineer'],
    ['apply for software engineer', 'software engineer'],
    ['software engineer job description', 'software engineer'],
    ['software engineer direct hire', 'software engineer'],
    ['software engineer salary range New York', 'software engineer New York'],
    ['software engineer salary and benefits', 'software engineer'],
    ['apply now software engineer', 'software engineer'],
    ['apply online data analyst', 'data analyst'],
    ['average salary range for software engineer', 'software engineer'],
    ['software engineer contract or direct hire', 'software engineer'],
    ['software engineer contract to direct hire', 'software engineer contract'],
    ['average salary of a software engineer', 'software engineer'],
    ['java 17 developer salary', 'Java developer'],
    ['software engineer $150k direct hire', 'software engineer $150k'],
    ['software engineer Salem OR direct hire', 'software engineer Salem OR'],
    ['apply to software engineer', 'software engineer'],
    ['pay range for software engineer', 'software engineer'],
    ['average salary software engineer Seattle', 'software engineer Seattle'],
    ['direct hire software engineer', 'software engineer'],
    ['software engineer direct hire full time', 'software engineer full time'],
    // The word that says what the number is stays.
    ['software engineer 5 years experience salary 150000', 'software engineer salary 150000'],
    ['software engineer 5 years experience 150000 salary', 'software engineer 150000 salary'],
  ])('leaves them out of "%s"', (line, job) => {
    expect(widened(line, ['US'])).toBe(job);
  });

  it.each([
    'salary analyst',
    'salary survey analyst',
    'salary consultant',
    'compensation analyst salary benchmarking',
    'software engineer no direct hire',
    'average salary',
    'average salary in Seattle',
    'compensation analyst',
    'pay equity analyst',
    'apply digital engineer',
    'salary',
    'apply',
  ])('keeps "%s"', (line) => {
    expect(widened(line, ['US'])).toBeUndefined();
  });
});

describe('words after a job that say nothing of the work (#1132)', () => {
  it.each([
    ['software engineer opportunities', 'software engineer jobs'],
    ['software engineer job opportunities Texas', 'software engineer jobs Texas'],
    ['software engineer opportunities nearby', 'software engineer jobs'],
    ['software engineer opportunity in Texas', 'software engineer jobs in Texas'],
    ['software engineer willing to relocate competitive salary', 'software engineer'],
    ['software engineer remote opportunities', 'software engineer remote jobs'],
    ['software engineer jobs opportunities', 'software engineer jobs'],
    ['software engineer competitive salary 401k', 'software engineer'],
    ['software engineer salary and 401k', 'software engineer'],
    ['software engineer who is willing to relocate', 'software engineer'],
    ['software engineer willing to relocate anywhere', 'software engineer'],
    ['software engineer with flexible hours and 401k', 'software engineer'],
    ['devops opportunities in Texas', 'devops jobs in Texas'],
    ['data analyst opportunities remote', 'data analyst jobs remote'],
    ['software engineer nearby', 'software engineer'],
    ['software engineer in my area', 'software engineer'],
    ['software engineer latest', 'software engineer'],
    ['software engineer urgent', 'software engineer'],
    ['software engineer willing to relocate', 'software engineer'],
    ['software engineer, open to relocation', 'software engineer'],
    ['software engineer relocation package', 'software engineer'],
    ['software engineer with 401k', 'software engineer'],
    ['software engineer flexible hours', 'software engineer'],
  ])('reads %j as %j', (typed, left) => {
    expect(widened(typed, ['US'])).toBe(left);
  });

  it.each([
    'opportunities',
    'nearby',
    'business opportunities',
    'exciting opportunities',
    'opportunity manager',
    'relocation consultant',
    'urgent care nurse',
    'software engineer not willing to relocate',
    'software engineer not currently willing to relocate',
    'housing opportunity specialist',
  ])('keeps %j', (typed) => {
    expect(widened(typed, ['US'])).toBeUndefined();
  });
});

describe('Java and web pages by their other names (#1138)', () => {
  it.each([
    ['java j2ee', 'java'],
    ['java/j2ee developer', 'java developer'],
    ['j2ee developer', 'Java developer'],
    ['java ee developer', 'Java developer'],
    ['java 8', 'Java'],
    ['java spring developer in Dallas', 'java developer in Dallas'],
    ['core java j2ee developer', 'core java developer'],
    ['html css', 'front end'],
    ['html css javascript developer', 'front end developer'],
    ['html/css developer', 'front end developer'],
    ['javascript, html and css developer', 'front end developer'],
    ['html developer in Austin', 'front end developer in Austin'],
    ['html & css developer', 'front end developer'],
    ['html / css developer', 'front end developer'],
    ['web developer html css', 'web developer'],
    ['frontend html css developer', 'frontend developer'],
    ['java developer html css', 'java developer'],
    ['java 8+ developer', 'Java developer'],
    ['php developer html css', 'php developer'],
    ['java 8 developer html css', 'Java developer'],
    ['web developer with html and css', 'web developer'],
    ['react html css developer', 'react front end developer'],
    ['html 5 css 3 developer', 'front end developer'],
    ['html-css developer', 'front end developer'],
    ['senior html developer', 'senior front end developer'],
    ['austin html developer', 'front end developer in austin'],
    ['senior developer html css', 'senior developer front end'],
    ['full stack html css developer', 'full stack developer'],
    ['html css web developer', 'web developer'],
    ['web developer html css intern', 'web developer intern'],
    ['web designer and html developer', 'web designer and front end developer'],
    ['part time html developer', 'part time front end developer'],
    ['react developer or html developer', 'react developer or front end developer'],
    ['web developer with html css in Austin', 'web developer in Austin'],
    ['web developer - html css', 'web developer'],
    ['html developer intern', 'front end developer intern'],
    ['java se 8+ developer', 'Java developer'],
    ['java 8 or 9 developer', 'Java developer'],
    ['frontend or backend engineer html css', 'frontend or backend engineer'],
    ['java spring data engineer', 'java data engineer'],
    ['java j2ee spring hibernate developer', 'java developer'],
    ['java 8/11 developer', 'Java developer'],
    ['java se 17 developer', 'Java developer'],
    ['java spring security developer', 'java developer'],
  ])('reads "%s" as "%s"', (line, job) => {
    expect(widened(line, ['US'])).toBe(job);
  });

  it.each([
    'jee tutor',
    'css',
    'html email developer',
    'html css email developer',
    'javascript developer',
    'core java 8 lpa',
    'core java 8+ lpa',
    'java 8-hour shift',
    'java 8-12 lpa',
    'java spring 2027 internship',
  ])('keeps "%s"', (line) => {
    expect(widened(line, ['US'])).toBeUndefined();
  });
});

describe('a graduate in computer science with no "jobs" said (#1144)', () => {
  it.each([
    ['cs new grad', 'software developer entry level'],
    ['computer science new grad remote', 'software developer remote entry level'],
  ])('reads "%s" as "%s"', (line, job) => {
    expect(widened(line, ['US'])).toBe(job);
  });
});

describe('a visa, a notice period and a line of support (#1147)', () => {
  it.each([
    ['software engineer visa', 'software engineer visa sponsorship'],
    ['software engineer work visa in Austin', 'software engineer visa sponsorship in Austin'],
    ['software engineer skilled worker', 'software engineer visa sponsorship'],
    ['software engineer, needs visa', 'software engineer visa sponsorship'],
    ['Java developer needs Visa', 'Java developer visa sponsorship'],
    ['java developer on work visa', 'java developer visa sponsorship'],
    ['java developer with visa', 'java developer visa sponsorship'],
    ['java developer needs skilled worker', 'java developer visa sponsorship'],
    ['Software Engineer Visa remote', 'Software Engineer visa sponsorship remote'],
    ['java developer 30 days notice', 'java developer'],
    ['java developer notice period 15 days', 'java developer'],
    ['java developer serving notice period in Pune', 'java developer in Pune'],
    ['java 30 days notice period', 'java'],
    ['java developer 15-30 days notice', 'java developer'],
    ['java developer 15 to 30 days notice', 'java developer'],
    ['java developer currently serving notice period', 'java developer'],
    ['java developer immediate joiner or 30 days notice', 'java developer'],
    ['java developer 30 days notice or immediate joiner', 'java developer'],
    ['2nd line', '2nd line support'],
    ['2nd/3rd line', '2nd/3rd line support'],
    ['1st line in Leeds', '1st line support in Leeds'],
  ])('reads "%s" as "%s"', (line, job) => {
    expect(widened(line, ['GB'])).toBe(job);
  });

  it.each([
    'software engineer at Visa',
    'Visa software engineer',
    'product manager, visa',
    'data scientist Visa',
    'software engineer with Visa',
    'visa consultant',
    'notice server',
    'line cook',
    '2nd line support',
    'first line manager',
  ])('keeps "%s"', (line) => {
    expect(widened(line, ['GB'])).toBeUndefined();
  });
});

describe('other names for what the search knows (#1149)', () => {
  it.each([
    ['ba jobs', 'business analyst jobs'],
    ['ba', 'business analyst'],
    ['ba remote', 'business analyst remote'],
    ['senior ba in Austin', 'senior business analyst in Austin'],
    ['azure ad engineer', 'entra id engineer'],
    ['software engineer security cleared', 'software engineer security clearance'],
    ['software engineer rtp', 'software engineer research triangle park'],
    ['data analyst in RTP, NC', 'data analyst in research triangle park, NC'],
    ['software engineer in rtp remote', 'software engineer in research triangle park remote'],
    ['aws devops in Austin', 'devops engineer aws in Austin'],
    ['senior devops azure', 'senior devops engineer azure'],
    ['aws devops bangalore', 'devops engineer aws bangalore'],
    ['remote ba', 'remote business analyst'],
    ['ba vacancies', 'business analyst vacancies'],
    ['ba in rtp', 'business analyst in research triangle park'],
    ['rtp jobs', 'research triangle park jobs'],
    ['looking for ba jobs in Austin', 'business analyst jobs in Austin'],
    ['remote aws dev ops', 'remote devops engineer aws'],
    // #1151
    ['senior full-stack web developer', 'senior full stack developer'],
    ['front end ui developer', 'front end developer'],
    ['ui frontend engineer in Austin', 'front end engineer in Austin'],
    ['website developer', 'web developer'],
    ['dot net core developer', '.net core developer'],
    ['asp dot net developer', 'asp.net developer'],
    ['full stack web application developer', 'full stack developer'],
    ['full stack website developer', 'full stack developer'],
    // #1163
    ['ui developer', 'front end developer'],
    ['senior user interface engineer in Austin', 'senior front end engineer in Austin'],
    ['c# developer', '.net developer'],
    // #1165
    ['go lang developer', 'golang developer'],
    ['senior C sharp developer', 'senior .net developer'],
    ['vapt', 'penetration tester'],
    ['vapt analyst jobs in Pune', 'penetration tester jobs in Pune'],
    ['vapt security analyst in Pune', 'penetration tester in Pune'],
    ['vapt testing', 'penetration tester'],
    ['vapt engineer security cleared', 'penetration tester security clearance'],
    ['vapt lead', 'penetration tester lead'],
    ['associate full-stack developer', 'junior full-stack developer'],
    ['associate c# developer', 'junior .net developer'],
    ['associate software engineer', 'junior software engineer'],
    ['Associate Data Analyst in London', 'junior Data Analyst in London'],
  ])('reads "%s" as "%s"', (line, job) => {
    expect(byKnownName(line, ['US'])).toBe(job);
  });

  it.each([
    'rtp engineer',
    'ba degree',
    'BA in Psychology',
    'BA graduate',
    'ba jobs in Bangalore',
    'azure devops developer',
    'full stack web',
    'front end ui designer',
    'website manager',
    'devops aws engineer',
    'aws devops internship',
    'java developer azure devops',
    'ui designer',
    'ux/ui developer',
    'ux-ui developer',
    'ux and ui developer',
    'ux & ui engineer',
    'user experience/user interface developer',
    'c developer',
    'associate director of engineering',
    'associate principal engineer',
    'associate degree software engineer',
    'associate product manager',
    'associate - senior software engineer',
    'sales associate',
  ])('keeps "%s"', (line) => {
    expect(byKnownName(line, ['US'])).toBeUndefined();
  });

  it('reads "trainee BA" as the job and "BA graduate" as the degree', () => {
    const read = (typed: string) => byKnownName(widened(typed, ['US']) ?? typed, ['US'], typed);
    expect(read('trainee ba')).toContain('business analyst');
    expect(read('ba graduate scheme jobs in Austin')).toContain('business analyst');
    for (const typed of ['BA graduate jobs in Austin', 'BA recent graduate', 'BA  (graduate)'])
      expect(read(typed)).toBeUndefined();
  });

  it('keeps "RTP" as typed outside the US', () => {
    expect(byKnownName('software engineer rtp', ['GB'])).toBeUndefined();
  });

  it('reads "BA" as a job in India only where another country is named', () => {
    expect(byKnownName('ba jobs', ['IN'])).toBeUndefined();
    expect(byKnownName('ba jobs in London', ['IN'])).toBe('business analyst jobs in London');
  });
});

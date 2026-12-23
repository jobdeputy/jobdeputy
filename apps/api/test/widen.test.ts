import { describe, expect, it } from 'vitest';
import { readWish } from '../src/typed-wish.js';
import { widened } from '../src/widen.js';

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
    ['java developer w2 only', 'java developer'],
    ['contract to hire java developer', 'java developer contract'],
    ['temporary it support', 'it support contract'],
    ['computer programmer', 'software developer'],
    ['java programmers', 'java developers'],
    ['programmer analyst', 'software developer'],
    ['fresher programmer', 'software developer entry level'],
    ['java developer c2c or 1099', 'java developer contract'],
    ['java developer c2c or w2', 'java developer contract'],
    ['w2 or c2c java developer', 'java developer contract'],
    ['temp to perm accountant', 'accountant contract'],
    ['machine learning programmer', 'machine learning developer'],
    ['fresher', 'jobs entry level'],
    ['jobs for freshers', 'jobs entry level'],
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
    ['startups in Seattle', 'jobs in Seattle'],
    ['no experience in Seattle', 'jobs in Seattle entry level'],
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

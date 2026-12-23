import { describe, expect, it } from 'vitest';
import { widened } from '../src/widen.js';

describe('widened (#925)', () => {
  it.each([
    ['software engineer 5 years experience', 'software engineer'],
    ['software engineer with 5+ years of experience', 'software engineer'],
    ['software engineer, 3 yoe', 'software engineer'],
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
    ['data analyst no experience', 'entry level data analyst'],
    ['data analyst no experience required', 'entry level data analyst'],
    ['django developer', 'Python developer'],
    ['python django developer', 'python developer'],
    ['java spring boot developer', 'java developer'],
    ['spring developer', 'Java developer'],
    ['django flask developer', 'Python developer'],
    ['wordpress developer', 'PHP developer'],
    ['django or flask developer', 'Python developer'],
    ['django/flask developer', 'Python developer'],
    ['django developer or flask developer', 'Python developer'],
    ['java or spring boot developer', 'java developer'],
    ['django or react developer', 'Python or react developer'],
    ['django developer Portland, OR remote', 'Python developer Portland, OR remote'],
    ['startups in Seattle', 'jobs in Seattle'],
    ['no experience in Seattle', 'entry level jobs in Seattle'],
    ['software engineer experience 5 years', 'software engineer'],
    ['software engineer minimum 5 years experience', 'software engineer'],
    ['software engineer with at least 5 years experience', 'software engineer'],
    ['data analyst with no degree', 'data analyst'],
  ])('reads "%s" as "%s"', (typed, wide) => {
    expect(widened(typed)).toBe(wide);
  });

  it.each([
    'software engineer',
    'spring intern',
    'user experience designer',
    'startup',
    'software engineer 2',
    '5 years',
  ])('leaves "%s"', (typed) => {
    expect(widened(typed)).toBeUndefined();
  });
});

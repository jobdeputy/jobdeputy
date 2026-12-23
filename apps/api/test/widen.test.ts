import { describe, expect, it } from 'vitest';
import { widened } from '../src/widen.js';

describe('widened (#925)', () => {
  it.each([
    ['software engineer 5 years experience', 'software engineer'],
    ['software engineer with 5+ years of experience', 'software engineer'],
    ['software engineer, 3 yoe', 'software engineer'],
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

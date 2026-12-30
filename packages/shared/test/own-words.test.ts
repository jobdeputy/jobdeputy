import { describe, expect, it } from 'vitest';
import { MAX_OWN_WORDS_JOBS, OWN_WORDS_MAX, ownWordsInput } from '../src/own-words.js';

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

import { describe, expect, test } from 'vitest';
import { findingWords } from '@/components/public/letter-check-card.tsx';
import { type LetterCheckInput, type LetterFinding, letterFindings } from '@/lib/letter-check.ts';

const words = (n: number) => Array.from({ length: n }, () => 'word').join(' ');
const base: LetterCheckInput = {
  text: '',
  tone: 'formal',
  company: 'Globex',
  role: 'Data Analyst',
  readCompany: 'Globex',
  skills: ['SQL', 'Python', 'Kubernetes'],
  shown: ['SQL', 'Python'],
};
function find<Id extends LetterFinding['id']>(id: Id, input: Partial<LetterCheckInput>) {
  return letterFindings({ ...base, ...input }).find((f) => f.id === id) as
    | Extract<LetterFinding, { id: Id }>
    | undefined;
}
const say = (finding: LetterFinding | undefined, input: Partial<LetterCheckInput> = {}) =>
  finding ? findingWords(finding, { ...base, ...input }) : '';

describe('the letter check (#943)', () => {
  test.each([
    [199, 'formal', 'short'],
    [200, 'formal', 'ok'],
    [400, 'warm', 'ok'],
    [401, 'warm', 'long'],
    // The Short tone is short on purpose.
    [40, 'short', 'ok'],
    [401, 'short', 'long'],
    [0, 'short', 'short'],
  ] as const)('length: %i words, %s: %s', (count, tone, state) => {
    expect(find('length', { text: words(count), tone })).toEqual({
      id: 'length',
      state,
      words: count,
    });
  });

  test('length: a blank’s words are not the person’s yet', () => {
    const text = `${words(199)} [How you’ve used SQL, or how you’re learning it]`;
    expect(find('length', { text })).toMatchObject({ state: 'short', words: 199 });
  });

  test('skills: fires when fewer than two are named, suggesting only what the résumé shows', () => {
    const few = find('skills', { text: 'I write SQL.' });
    expect(few).toMatchObject({ state: 'few', named: ['SQL'], others: ['Python'], asked: 3 });
    expect(say(few)).toContain('Your résumé also shows Python.');
    expect(say(few)).not.toContain('Kubernetes');
  });

  test('skills: with none to back up, asks only about ones really used', () => {
    expect(say(find('skills', { text: 'Hello.', shown: [] }))).toContain('If you’ve really used');
  });

  test('skills: does not fire on two named, on the only one asked for, or with none asked', () => {
    expect(find('skills', { text: 'SQL and Python daily.' })?.state).toBe('ok');
    expect(find('skills', { text: 'I write SQL.', skills: ['SQL'] })?.state).toBe('ok');
    expect(find('skills', { text: 'Hello.', skills: [] })).toBeUndefined();
  });

  test('skills: one inside a blank is not named', () => {
    const text = 'I write SQL. [Where you’ve used Python: one result, with a number]';
    expect(find('skills', { text })?.state).toBe('few');
  });

  test.each([
    ['The Data Analyst role at Globex.', 'ok'],
    ['The data analyst role at GLOBEX.', 'ok'],
    ['The Data Analyst role.', 'company'],
    ['A role at Globex.', 'role'],
    ['A role with you.', 'both'],
  ])('names: %s: %s', (text, state) => {
    expect(find('names', { text })?.state).toBe(state);
  });

  test('names: a legal ending and a seniority word may be left out', () => {
    const text = 'The Data Analyst role at Globex.';
    expect(find('names', { text, company: 'Globex, Inc.' })?.state).toBe('ok');
    expect(find('names', { text, role: 'Senior Data Analyst' })?.state).toBe('ok');
  });

  test('names: says when the company first read is still there, and only then', () => {
    const now = { company: 'Acme' };
    const old = find('names', { ...now, text: 'Data Analyst at Acme. I admire Globex.' });
    expect(old?.state).toBe('oldCompany');
    expect(say(old, now)).toContain('still says Globex');
    expect(find('names', { ...now, text: 'Data Analyst at Acme.' })?.state).toBe('ok');
    // The same company, named in full.
    const full = { text: 'Data Analyst at Globex Labs.', company: 'Globex Labs' };
    expect(find('names', full)?.state).toBe('ok');
  });

  test('names: an empty box is left to the blanks', () => {
    expect(find('names', { text: 'Data Analyst at [the company].', company: '' })).toBeUndefined();
  });

  test.each([
    'I cut costs by 40%.',
    'I helped 1,200 people.',
    'I led a team of six.',
    'I raised $2000 for the club.',
    'It is 3x faster.',
    'With SQL 40% of the work went away.',
    'I brought Globex 2,000 new members.',
  ])('number: does not fire on “%s”', (text) => {
    expect(find('number', { text })?.state).toBe('ok');
  });

  test.each([
    'I helped many people.',
    // A year, a blank, and names with digits prove nothing.
    'I joined in 2021.',
    'I did it. [A real number, 40% say]',
    'I use S3 and Python 3 at Studio 54.',
    'One of my strengths is listening.',
  ])('number: fires on “%s”', (text) => {
    const none = find('number', { text, company: 'Studio 54' });
    expect(none?.state).toBe('none');
    // Never a nudge to make one up.
    expect(say(none)).toContain('If you have a real one');
    expect(say(none)).toContain('If not, leave it.');
  });

  test('blanks: counts those left, the name’s too, and rests when none is', () => {
    expect(find('blanks', { text: 'At [the company], [what you did].', otherBlanks: 1 })).toEqual({
      id: 'blanks',
      state: 'left',
      count: 3,
    });
    expect(find('blanks', { text: 'All mine.' })?.state).toBe('ok');
  });
});

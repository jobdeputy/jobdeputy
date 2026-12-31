import { describe, expect, it } from 'vitest';
import { type BriefingFacts, briefing, greeting } from '../src/components/dashboard/briefing.ts';

/** #855: the briefing's fixed sentences: each true, the most urgent first, three at most. */

const ONE = {
  due: '1 application needs you: follow up with Acme today.',
  review: 'A résumé is ready for you to review.',
  apply: 'You’re ready to apply for 1 job.',
  found: 'I found 1 job that fits you.',
  waiting: '1 application is waiting on the employer.',
};
const TWO = {
  due: '2 applications need you: follow up today.',
  review: '2 résumés are ready for you to review.',
  apply: 'You’re ready to apply for 2 jobs.',
  found: 'I found 2 jobs that fit you.',
  waiting: '2 applications are waiting on the employer.',
};
type Fact = keyof typeof ONE;
/** The most urgent first. */
const FACTS: Fact[] = ['due', 'review', 'apply', 'found', 'waiting'];
const facts = (some: Partial<BriefingFacts>): BriefingFacts => ({
  due: 0,
  dueCompany: 'Acme',
  review: 0,
  apply: 0,
  found: 0,
  waiting: 0,
  ...some,
});

/** Every combination of the facts being there or not (32 of them). */
const COMBINATIONS = Array.from({ length: 2 ** FACTS.length }, (_, bits) =>
  FACTS.filter((_fact, i) => bits & (1 << i)),
);

describe('the briefing', () => {
  it.each(COMBINATIONS.map((there) => [there.join(' + ') || 'nothing', there] as const))(
    'says %s, one and two of each',
    (_name, there) => {
      const some = (count: number) => facts(Object.fromEntries(there.map((fact) => [fact, count])));
      expect(briefing(some(1))).toEqual(there.slice(0, 3).map((fact) => ONE[fact]));
      expect(briefing(some(2))).toEqual(there.slice(0, 3).map((fact) => TWO[fact]));
    },
  );

  it('says an offer is in progress, not waiting on the employer', () => {
    expect(briefing(facts({ waiting: 1, offers: true }))).toEqual([
      '1 application is in progress.',
    ]);
    expect(briefing(facts({ waiting: 3, offers: true }))).toEqual([
      '3 applications are in progress.',
    ]);
  });
});

describe('the greeting', () => {
  it.each([
    [0, 'evening'],
    [4, 'evening'],
    [5, 'morning'],
    [11, 'morning'],
    [12, 'afternoon'],
    [16, 'afternoon'],
    [17, 'evening'],
    [23, 'evening'],
  ])('at %i o’clock: %s', (hour, part) => {
    expect(greeting(hour, 'Alex')).toBe(`Good ${part}, Alex.`);
    expect(greeting(hour)).toBe(`Good ${part}.`);
  });

  it('leaves out an empty name', () => {
    expect(greeting(9, '  ')).toBe('Good morning.');
    expect(greeting(9, ' Alex ')).toBe('Good morning, Alex.');
  });
});

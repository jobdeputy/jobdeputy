import { describe, expect, it } from 'vitest';
import { readWish } from '../src/typed-wish.js';
import { widened, withoutSkills } from '../src/widen.js';

/**
 * #959: the rules that read a typed search meet each other. Each combination here is read as its parts
 * are; the test names the first that are not.
 */
type Read = ReturnType<typeof readWish>;
const US = ['US'];

/** The lines not read as they should be: the first few, with what was read. */
function misread(lines: Iterable<readonly [string, (read: Read) => boolean, Read?]>): string[] {
  const wrong: string[] = [];
  let count = 0;
  for (const [line, isRight, read = readWish(line, US)] of lines) {
    count++;
    if (!isRight(read)) wrong.push(`${line} => ${JSON.stringify(read)}`);
  }
  expect(count).toBeGreaterThan(100);
  return wrong.slice(0, 5);
}

const PLACES = [
  ['seattle', 'Seattle'],
  ['new york', 'New York'],
  ['nyc', 'New York'],
  ['ny', 'NY'],
  ['ca', 'CA'],
  ['Austin, TX', 'Austin'],
  ['san francisco', 'San Francisco'],
  ['bay area', 'Bay Area'],
  ['Salt Lake City, UT', 'Salt Lake City'],
  ['Portland, OR', 'Portland'],
  ['boston or seattle', 'Boston or Seattle'],
  ['ny or nj', 'NY or NJ'],
  ['east coast', 'East Coast'],
] as const;
/** What may stand around a job and its place, and the filter it is read as. */
const AROUND: readonly (readonly [(line: string) => string, Record<string, unknown>])[] = [
  [(line) => line, {}],
  [(line) => `remote ${line}`, { remote: true }],
  [(line) => `${line} remote`, { remote: true }],
  [(line) => `hybrid ${line}`, { workplace: 'hybrid' }],
  [(line) => `entry level ${line}`, { level: 'junior' }],
  [(line) => `${line} visa sponsorship`, { sponsor: 'sponsors' }],
  [(line) => `${line} $150k`, { minPay: { amount: 150_000, currency: 'USD', period: 'year' } }],
];

// Half a second on a laptop; on a busy CI machine, with coverage, up to 20.
describe('ways to type a search, combined', { timeout: 60_000 }, () => {
  it('reads a place before, after and without the job, with each filter', () => {
    function* lines() {
      for (const [typed, place] of PLACES)
        for (const job of ['software engineer', 'data analyst', 'senior data engineer', 'swe', ''])
          for (const [around, filters] of AROUND)
            for (const line of job
              ? [`${typed} ${job}`, `${job} in ${typed}`]
              : [typed, `jobs in ${typed}`])
              yield [
                around(line),
                ({ call, understood }: Read) =>
                  (call.query ?? '') === job &&
                  call.country === 'US' &&
                  JSON.stringify(sorted(understood)) ===
                    JSON.stringify(sorted({ ...filters, place })),
              ] as const;
    }
    expect(misread(lines())).toEqual([]);
  });

  it("reads states' codes at the end, one or two, in small letters or capitals", () => {
    const codes = ['ny', 'nj', 'ca', 'tx', 'wa', 'dc', 'pa', 'md', 'ga'];
    function* lines() {
      for (const job of ['software engineer', 'data analyst jobs', 'engineering manager'])
        for (const near of ['in ', 'near ', ''])
          for (const written of [codes, codes.map((code) => code.toUpperCase())])
            for (const one of written) {
              const isRead =
                (...places: string[]) =>
                ({ call, understood }: Read) =>
                  call.query === job &&
                  understood?.place ===
                    places.join(' or ').toUpperCase().replaceAll(' OR ', ' or ');
              yield [`${job} ${near}${one}`, isRead(one)] as const;
              // Two of them after one job: the others are read the same way.
              for (const other of job === 'software engineer' ? written : [])
                if (other !== one)
                  for (const joined of [' or ', '/', ', '])
                    yield [`${job} ${near}${one}${joined}${other}`, isRead(one, other)] as const;
            }
    }
    expect(misread(lines())).toEqual([]);
  });

  it('reads the places of India for a person there', () => {
    function* lines() {
      for (const [typed, place] of [
        ['pan india', 'India'],
        ['across India', 'India'],
        ['delhi ncr', 'Delhi NCR'],
        ['ncr', 'Delhi NCR'],
        ['NCR, India', 'Delhi NCR'],
        ['blr', 'Bengaluru'],
        ['hyd', 'Hyderabad'],
        ['bangalore, karnataka, india', 'Bengaluru'],
        ['Pune, Maharashtra', 'Pune'],
      ] as const)
        for (const job of ['software engineer', 'java developer', 'senior data engineer', ''])
          for (const around of [
            (line: string) => line,
            (line: string) => `remote ${line}`,
            (line: string) => `${line} 20 lpa`,
          ])
            for (const line of [`${job} ${typed}`, `${job} in ${typed}`, `${typed} ${job}`]) {
              const said = around(line.trim());
              yield [
                said,
                ({ call, understood }: Read) =>
                  (call.query ?? '') === job &&
                  call.country === 'IN' &&
                  understood?.place === place,
                readWish(said, ['IN']),
              ] as const;
            }
    }
    expect(misread(lines())).toEqual([]);
  });

  it('puts a place last before any other words of the work, in the second try', () => {
    function* lines() {
      for (const [typed, place] of PLACES)
        for (const job of [
          'data science',
          'engineering manager',
          'mlops engineer',
          'scrum master',
          'quality assurance lead',
        ])
          for (const around of [
            (line: string) => line,
            (line: string) => `remote ${line}`,
            (line: string) => `${line} remote`,
            (line: string) => `entry level ${line}`,
            (line: string) => `in ${line}`,
            (line: string) => `${line} only`,
          ]) {
            const said = around(`${typed} ${job}`);
            yield [
              said,
              ({ call, understood }: Read) => call.query === job && understood?.place === place,
              readWish(widened(said, US) ?? said, US),
            ] as const;
          }
    }
    expect(misread(lines())).toEqual([]);
  });

  it('leaves only the skills out in the last try', () => {
    function* lines() {
      for (const job of ['data engineer', 'full stack developer', 'senior software engineer'])
        for (const skill of [
          'aws',
          'spark',
          'apache spark',
          'python and aws',
          'java, sql',
          'spark, aws',
        ])
          for (const after of [
            '',
            ' in Austin, TX',
            ' in New York or New Jersey',
            ' $60/hr',
            ' $100k - $120k',
            ' remote',
          ])
            for (const line of [
              `${skill} ${job}`,
              `${job} ${skill}`,
              `${job} with ${skill} experience`,
              `${job} (${skill})`,
              `${job} - ${skill}`,
              `${job}, remote, ${skill}`,
              `${skill} remote ${job}`,
            ]) {
              const said = `${line}${after}`;
              const { query: _, ...filters } = readWish(said, US).call;
              yield [
                said,
                ({ call: { query, ...kept } }: Read) =>
                  query === job && JSON.stringify(kept) === JSON.stringify(filters),
                readWish(withoutSkills(said, US) ?? said, US),
              ] as const;
            }
    }
    expect(misread(lines())).toEqual([]);
  });
});

const sorted = (read: object = {}) => Object.entries(read).sort(([a], [b]) => a.localeCompare(b));

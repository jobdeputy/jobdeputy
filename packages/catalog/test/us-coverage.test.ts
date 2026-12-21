import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  type Assessed,
  actionFor,
  assess,
  built,
  checkFindings,
  type Finding,
  isItOccupation,
  type ListedEmployer,
  type MatchedBoard,
  MIN_IT_APPROVALS,
  pickEmployers,
  REACHES,
  reachOf,
  readSharedStrings,
  readSheetRow,
  readTsv,
  sampleOf,
  tallyBy,
  today,
  wantedColumns,
} from '../scripts/coverage.js';

const listed = (key: string, approvals = 100): ListedEmployer => ({
  key,
  name: key.toUpperCase(),
  approvals,
  itShare: 0.5,
  basis: 'filings',
});
const finding = (over: Partial<Finding> = {}): Finding => ({
  key: 'acme',
  employer: 'Acme',
  platform: 'workday',
  jobs: 'https://acme.wd1.myworkdayjobs.com/jobs',
  how: 'page',
  evidence: 'https://acme.example/careers',
  why: 'top',
  checkedOn: '2026-12-20',
  note: '',
  ...over,
});
const board = (over: Partial<MatchedBoard> = {}): MatchedBoard => ({
  platform: 'smartrecruiters',
  url: 'https://careers.smartrecruiters.com/Acme',
  name: 'Acme',
  how: 'exact',
  inCatalog: false,
  ...over,
});
const never = () => false;

describe('the employer list (#557)', () => {
  it('knows computer occupations by their code', () => {
    expect(['15-1252.00', '15-1132', '15-2051', '11-3021.00'].every(isItOccupation)).toBe(true);
    expect(['13-2011', '15-2031', '11-3031', ''].some(isItOccupation)).toBe(false);
  });

  it('reads a sheet row by column, shared strings and plain values', () => {
    const strings = readSharedStrings(
      '<sst><si><t>CASE_STATUS</t></si><si><r><t xml:space="preserve">A &amp; </t></r><r><t>B</t></r></si></sst>',
    );
    expect(strings).toEqual(['CASE_STATUS', 'A & B']);
    const row = '<row r="2"><c r="A2" t="s"><v>1</v></c><c r="B2"/><c r="AC2"><v>7</v></c>';
    expect(readSheetRow(row, strings)).toEqual(
      new Map([
        ['A', 'A & B'],
        ['AC', '7'],
      ]),
    );
    expect(readSheetRow(row, strings, ['AC'])).toEqual(new Map([['AC', '7']]));
  });

  it('refuses a filings file without the columns it counts', () => {
    const header = new Map([
      ['A', 'CASE_STATUS'],
      ['B', 'VISA_CLASS'],
      ['C', 'SOC_CODE'],
    ]);
    expect(() => wantedColumns(header)).toThrow('EMPLOYER_NAME');
    expect(wantedColumns(header.set('D', 'EMPLOYER_NAME')).employer).toBe('D');
  });

  it('lists employers by their IT petitions, whatever their industry', () => {
    const picked = pickEmployers(
      {
        bank: { name: 'BANK', approvals: 100 },
        hospital: { name: 'HOSPITAL', approvals: 100 },
        software: { name: 'SOFTWARE', approvals: 20 },
        shop: { name: 'SHOP', approvals: 500 },
        small: { name: 'SMALL', approvals: 9 },
      },
      (key) => ({ bank: { filings: 10, it: 8 }, hospital: { filings: 100, it: 5 } })[key as 'bank'],
      (name) => ({ SOFTWARE: '51', SHOP: '44', SMALL: '51' })[name],
    );
    expect(picked.map((e) => [e.key, e.itShare, e.basis])).toEqual([
      ['bank', 0.8, 'filings'],
      ['software', 0.89, 'industry'],
    ]);
  });
});

describe('the findings (#557)', () => {
  const keys = new Set(['acme', 'acme labs']);
  it('takes an employer of two names', () => {
    expect(() =>
      checkFindings([finding(), finding({ key: 'acme labs', platform: '=', jobs: '' })], keys),
    ).not.toThrow();
  });

  it.each([
    ['not on the employer list', [finding({ key: 'other' })]],
    ['named twice', [finding(), finding()]],
    ['no date', [finding({ checkedOn: 'today' })]],
    ['no evidence', [finding({ evidence: '' })]],
    ['no evidence', [finding({ how: 'guess' })]],
    ['no job list', [finding({ jobs: '' })]],
    ['0 rows say how', [finding({ platform: '=' })]],
    ['2 rows say how', [finding(), finding({ key: 'acme labs' })]],
  ])('refuses: %s', (why, findings) => {
    expect(() => checkFindings(findings, keys)).toThrow(why);
  });
});

describe('the way in (#557)', () => {
  it('a finding wins over a code match, and joins the names of one employer', () => {
    const rows = assess(
      [listed('acme'), listed('acme labs', 20), listed('zeta', 50)],
      [finding(), finding({ key: 'acme labs', platform: '=', jobs: '' })],
      new Map([['acme', [board({ platform: 'greenhouse', inCatalog: true })]]]),
      never,
    );
    expect(rows).toMatchObject([
      { employer: 'Acme', approvals: 120, itApprovals: 60, reach: 'link', by: 'hand' },
      { employer: 'ZETA', reach: 'unknown', by: 'nobody' },
    ]);
  });

  it('takes the best of several code matches', () => {
    const [row] = assess(
      [listed('acme')],
      [],
      new Map([
        ['acme', [board(), board({ platform: 'lever', url: 'https://jobs.lever.co/acme' })]],
      ]),
      never,
    );
    expect(row).toMatchObject({ platform: 'lever', reach: 'add', by: 'code' });
  });

  it('a board the catalog holds is read; a platform nobody knows needs building', () => {
    expect(reachOf('greenhouse', true)).toBe('read');
    expect(reachOf('greenhouse', false)).toBe('add');
    expect(reachOf('some-new-platform', false)).toBe('build');
  });

  it('counts as covered only what a person gets', () => {
    expect(REACHES.map((reach) => [reach, today(reach), built(reach)])).toEqual([
      ['read', 'read', 'read'],
      ['add', 'not reached', 'read'],
      ['switch', 'not reached', 'read'],
      ['bridge', 'link', 'link'],
      ['link', 'ask', 'link'],
      ['review', 'not reached', 'not reached'],
      ['ask', 'ask', 'ask'],
      ['build', 'not reached', 'not reached'],
      ['none', 'not reached', 'not reached'],
      ['unknown', 'unknown', 'unknown'],
    ]);
  });

  it('names an action for every way in, and adds up', () => {
    for (const reach of REACHES) expect(actionFor({ reach, platform: 'x' })).toBeTruthy();
    const row = { approvals: 10, itApprovals: 5, reach: 'ask' } as Assessed;
    expect(tallyBy([row, row], (r) => r.reach).get('ask')).toEqual({
      employers: 2,
      approvals: 20,
      itApprovals: 10,
    });
  });

  it('draws the same sample for the same seed, each row once', () => {
    const all = Array.from({ length: 100 }, (_, i) => i);
    const picked = sampleOf(all, 20, 557);
    expect(picked).toEqual(sampleOf(all, 20, 557));
    expect(new Set(picked).size).toBe(20);
    expect(sampleOf([1, 2], 5, 1).sort()).toEqual([1, 2]);
  });
});

describe('the committed data (#557)', () => {
  const data = (name: string) =>
    readTsv(readFileSync(new URL(`../data/us-employers/${name}`, import.meta.url), 'utf8'));
  const employers = data('us-it-employers.tsv');
  const keys = new Set(employers.map((e) => e.key as string));

  it('lists each employer once, each over the threshold', () => {
    expect(keys.size).toBe(employers.length);
    // The share is stored rounded.
    for (const e of employers) {
      expect(Number(e.approvals) * (Number(e.itShare) + 0.005)).toBeGreaterThanOrEqual(
        MIN_IT_APPROVALS,
      );
    }
  });

  it('has a source and a date for every finding', () => {
    expect(() => checkFindings(data('findings.tsv') as unknown as Finding[], keys)).not.toThrow();
  });

  it('has a verdict, a source and a date for every sampled match', () => {
    for (const row of data('match-sample.tsv')) {
      expect(['right', 'part', 'wrong', 'unsure'], row.key).toContain(row.verdict);
      expect(row.evidence, row.key).toMatch(/^https:\/\/|^http:\/\//);
      expect(row.checkedOn, row.key).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    }
  });

  it('refuses a row with a missing column', () => {
    expect(() => readTsv('a\tb\n1\t2\n3')).toThrow('Row 3 has 1 columns');
  });
});

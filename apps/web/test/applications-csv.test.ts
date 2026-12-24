import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { applicationsCsv, applicationsFileName } from '../src/components/jobs/applications-csv.ts';
import type { JobSummary } from '../src/lib/api/jobs.ts';
import { toCsv } from '../src/lib/csv.ts';
import { saveBlob } from '../src/lib/save-file.ts';

/** One cell's text in the file, without the BOM and the line's end. */
const cell = (text: string) => toCsv([[text]]).slice(1, -2);

describe('toCsv (#1038)', () => {
  it('starts with a BOM and ends every row with CRLF', () => {
    expect(toCsv([['a', 'b'], ['c']])).toBe('\uFEFFa,b\r\nc\r\n');
  });

  it.each([
    ['a comma', 'Acme, Inc.', '"Acme, Inc."'],
    ['a quote', 'The "A" team', '"The ""A"" team"'],
    ['a line break', 'Two\nlines', '"Two\nlines"'],
    ['a Windows line break', 'Two\r\nlines', '"Two\r\nlines"'],
    ['none of them', 'Zoë Łukasz 株式会社', 'Zoë Łukasz 株式会社'],
    ['nothing', '', ''],
  ])('quotes as RFC 4180 says: %s', (_, text, written) => {
    expect(cell(text)).toBe(written);
  });

  it.each([
    ['=', '=1+1', "'=1+1"],
    ['+', '+1', "'+1"],
    ['-', '-1', "'-1"],
    ['@', '@SUM(A1)', "'@SUM(A1)"],
    ['a tab', '\tx', '"\'\tx"'],
    ['a carriage return', '\rx', '"\'\rx"'],
    ['a line feed', '\nx', '"\'\nx"'],
    ['a space before it', ' =1+1', "' =1+1"],
    ['a full-width sign', '＝1+1', "'＝1+1"],
    ['a formula with quotes', '=HYPERLINK("x","y")', '"\'=HYPERLINK(""x"",""y"")"'],
  ])('never starts a cell with what a spreadsheet runs: %s', (_, text, written) => {
    expect(cell(text)).toBe(written);
  });

  it.each([
    ['a semicolon', 'Acme;=1+1', '"Acme;\'=1+1"'],
    ['a tab', 'Acme\t@x', '"Acme\t\'@x"'],
    ['a line break and a space', 'Acme\n +1', '"Acme\n \'+1"'],
  ])('nor where a spreadsheet may split the cell: %s', (_, text, written) => {
    expect(cell(text)).toBe(written);
  });

  it('leaves the signs alone inside a cell', () => {
    expect(cell('C++ - R&D @ Acme = fun; more')).toBe('"C++ - R&D @ Acme = fun; more"');
    expect(cell('https://jobs.example.com/a-b?id=1&x=+2')).toBe(
      'https://jobs.example.com/a-b?id=1&x=+2',
    );
  });
});

const JOB: JobSummary = {
  jobId: 'job-1',
  title: 'Designer',
  companyName: 'Acme',
  companyKey: 'greenhouse:acme',
  locations: [{ text: 'Austin, TX' }, { text: 'London' }],
  workplace: 'remote',
  jobUrl: 'https://jobs.example.com/1',
  firstSeenAt: '2026-11-01T00:00:00.000Z',
  status: 'applied',
  // Still the 24th in New York, already the 25th in UTC and India.
  appliedAt: '2026-11-25T03:00:00.000Z',
  stageAt: '2026-11-25T03:00:00.000Z',
};
const rowOf = (job: JobSummary, timeZone = 'UTC') =>
  applicationsCsv([job], { timeZone }).split('\r\n')[1];

describe('applicationsCsv (#1038)', () => {
  it('has a row for each application, under the headings, in the order given', () => {
    const rows = applicationsCsv([JOB, { ...JOB, title: 'Writer' }], { timeZone: 'UTC' }).split(
      '\r\n',
    );
    expect(rows).toEqual([
      '\uFEFFCompany,Title,Place,Link,Stage,Date applied,Stage last changed,Follow-up date,Contact name,Contact email,Contact link',
      'Acme,Designer,"Austin, TX · London · Remote",https://jobs.example.com/1,Applied,2026-11-25,2026-11-25,2026-12-02,,,',
      'Acme,Writer,"Austin, TX · London · Remote",https://jobs.example.com/1,Applied,2026-11-25,2026-11-25,2026-12-02,,,',
      '',
    ]);
  });

  it('gives each day where the person is', () => {
    expect(rowOf(JOB, 'America/New_York')).toContain(',2026-11-24,2026-11-24,2026-12-01,');
    expect(rowOf(JOB, 'Asia/Kolkata')).toContain(',2026-11-25,2026-11-25,2026-12-02,');
    // No zone named: the device's own (New York in these tests).
    expect(applicationsCsv([JOB])).toContain(',2026-11-24,2026-11-24,2026-12-01,');
  });

  it('has the contact and the day chosen to follow up', () => {
    const followUp = {
      on: '2027-01-05',
      contact: { name: 'Robin, HR', email: '+robin@example.com', link: 'https://example.com/r' },
      savedAt: '2026-11-26T00:00:00.000Z',
    };
    expect(rowOf({ ...JOB, followUp })).toMatch(
      /,2027-01-05,"Robin, HR",'\+robin@example\.com,https:\/\/example\.com\/r$/,
    );
    // As the page: no day once it is past Applied, or turned off; the contact stays.
    expect(rowOf({ ...JOB, followUp, status: 'offer' })).toMatch(/,Offer,.*,2026-11-25,,"Robin/);
    expect(rowOf({ ...JOB, followUp: { ...followUp, on: 'none' } })).toMatch(/2026-11-25,,"Robin/);
  });

  it('leaves empty what is not known, and uses the link to apply when there is no other', () => {
    const { jobUrl: _u, stageAt: _s, appliedAt: _a, workplace: _w, ...rest } = JOB;
    expect(rowOf({ ...rest, locations: [] })).toBe('Acme,Designer,,,Applied,,,,,,');
    expect(rowOf({ ...rest, applyUrl: 'https://jobs.example.com/apply' })).toContain(
      ',https://jobs.example.com/apply,',
    );
  });

  it('#1021: has the note last, only where applications have notes, never as a formula', () => {
    const noted = (text: string) => ({
      ...JOB,
      note: { text, savedAt: '2026-12-24T00:00:00.000Z' },
    });
    const file = (text: string, notes: boolean) => applicationsCsv([noted(text)], { notes });
    expect(file('Two more rounds', false)).not.toMatch(/Two more|Your note/);
    const rows = file('Two more rounds', true).split('\r\n');
    expect(rows[0]).toMatch(/,Contact link,Your note$/);
    expect(rows[1]).toMatch(/,,,Two more rounds$/);
    for (const start of ['=', '+', '-', '@']) {
      expect(file(`${start}HYPERLINK`, true).split('\r\n')[1]).toMatch(
        new RegExp(`,'\\${start}HYPERLINK$`),
      );
      // A line of its own inside the note, too: a list with dashes is the likely one.
      expect(file(`Ask:\n${start}1+1`, true)).toContain(`"Ask:\n'${start}1+1"`);
    }
    // One cell whatever is in it, and none for a cleared note.
    expect(file('Say "hi", then\nwait', true)).toContain(',"Say ""hi"", then\nwait"\r\n');
    const cleared = { ...JOB, note: { savedAt: '2026-12-24T00:00:00.000Z' } };
    expect(applicationsCsv([cleared], { notes: true }).split('\r\n')[1]).toMatch(/,,,$/);
  });

  it('never lets a title or a company be a formula', () => {
    expect(rowOf({ ...JOB, companyName: '=1+1', title: '@cmd' })).toMatch(/^'=1\+1,'@cmd,/);
  });

  it('names the file by the day it is made, where the person is', () => {
    const now = Date.parse('2026-12-25T03:00:00Z');
    expect(applicationsFileName(now, 'America/New_York')).toBe(
      'jobdeputy-applications-2026-12-24.csv',
    );
    expect(applicationsFileName(now, 'UTC')).toBe('jobdeputy-applications-2026-12-25.csv');
  });
});

describe('saveBlob (#1038)', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('saves the file under its name, and lets it go only later', () => {
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:test');
    const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
    const clicked: string[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      clicked.push(`${this.download} ${this.href}`);
    });
    saveBlob(new Blob(['x']), 'list.csv');
    expect(clicked).toEqual(['list.csv blob:test']);
    // A phone may ask first: the file is still there a while after.
    vi.advanceTimersByTime(30_000);
    expect(revoke).not.toHaveBeenCalled();
    vi.advanceTimersByTime(30_000);
    expect(revoke).toHaveBeenCalledExactlyOnceWith('blob:test');
    expect(document.querySelector('a[download]')).toBeNull();
  });
});

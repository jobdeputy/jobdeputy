import { describe, expect, it } from 'vitest';
import { BOARD_NAME_CHARS, candidateOf, parseCsv, readBoardList } from '../src/board-list.js';

// Made-up employers in the list's own format (`name,slug,url`).
const LIST = [
  'name,slug,url',
  'Acme Robotics,acmerobotics,https://job-boards.greenhouse.io/acmerobotics',
  '"Widgets, Inc.",widgets,https://jobs.lever.co/widgets',
  'Euro Widgets,eurowidgets,https://jobs.eu.lever.co/eurowidgets',
  'Ashby Co,ashbyco,https://jobs.ashbyhq.com/ashbyco',
  'Workable Co,workableco,https://apply.workable.com/workableco',
  'Big Corp,bigcorp/External,https://bigcorp.wd5.myworkdayjobs.com/External',
  'Big Corp (Students),bigcorp/Students,https://bigcorp.wd5.myworkdayjobs.com/en-US/Students',
  'Shared Host,sharedco/Careers,https://wd3.myworkdaysite.com/recruiting/sharedco/Careers',
].join('\n');

describe('reading a board list (#387)', () => {
  it('keeps every board our adapters read, with its key, lane and name', () => {
    const { candidates, dropped } = readBoardList(LIST);
    expect(candidates.map((c) => [c.boardKey, c.adapter, c.lane, c.name])).toEqual([
      ['greenhouse:acmerobotics', 'greenhouse', 'boards-api.greenhouse.io', 'Acme Robotics'],
      ['lever:widgets', 'lever', 'api.lever.co', 'Widgets, Inc.'],
      ['lever:eu:eurowidgets', 'lever', 'api.eu.lever.co', 'Euro Widgets'],
      ['ashby:ashbyco', 'ashby', 'api.ashbyhq.com', 'Ashby Co'],
      ['workable:workableco', 'workable', 'apply.workable.com', 'Workable Co'],
      [
        'workday:bigcorp.wd5.myworkdayjobs.com/external',
        'workday',
        'bigcorp.wd5.myworkdayjobs.com',
        'Big Corp',
      ],
      [
        'workday:bigcorp.wd5.myworkdayjobs.com/students',
        'workday',
        'bigcorp.wd5.myworkdayjobs.com',
        'Big Corp (Students)',
      ],
      // The catalog's key on Workday's shared host names the tenant (0034).
      [
        'workday:wd3.myworkdaysite.com/sharedco/careers',
        'workday',
        'wd3.myworkdaysite.com',
        'Shared Host',
      ],
    ]);
    // The ref keeps the case a request needs.
    expect(candidates[5]?.ref).toEqual({
      ats: 'workday',
      host: 'bigcorp.wd5.myworkdayjobs.com',
      tenant: 'bigcorp',
      site: 'External',
    });
    expect(Object.values(dropped).every((n) => n === 0)).toBe(true);
  });

  it('drops rows that are not boards we may read, and says why', () => {
    const list = [
      'url,name',
      'https://job-boards.greenhouse.io/acme/jobs/1234567,Posting',
      'https://www.linkedin.com/company/acme/jobs,Never read',
      'https://careers.example.com/jobs,Own site',
      'http://job-boards.greenhouse.io/plain,Not HTTPS',
      'https://user:pw@job-boards.greenhouse.io/creds,Credentials',
      'not a url,Bad',
      ',Empty',
    ].join('\n');
    const { candidates, dropped } = readBoardList(list);
    expect(candidates).toEqual([]);
    expect(dropped).toEqual({
      posting: 1,
      never_read: 1,
      not_a_board: 1,
      bad_row: 4,
      duplicate: 0,
    });
    // A board's key is lowercase: two rows that differ only in case are one board.
    const again = readBoardList(
      'url\nhttps://job-boards.greenhouse.io/acme\nhttps://job-boards.greenhouse.io/ACME',
    );
    expect(again.candidates).toHaveLength(1);
    expect(again.dropped.duplicate).toBe(1);
  });

  it('counts a board named by an earlier list as a duplicate', () => {
    const first = readBoardList('url\nhttps://job-boards.greenhouse.io/acme');
    const second = readBoardList(
      'name,url\nAcme,https://boards.greenhouse.io/acme\nOther,https://boards.greenhouse.io/other',
      first.seen,
    );
    expect(second.candidates.map((c) => c.boardKey)).toEqual(['greenhouse:other']);
    expect(second.dropped.duplicate).toBe(1);
  });

  it('reads nothing from a list without an address column', () => {
    const { candidates, dropped } = readBoardList('name,slug\nAcme,acme\nOther,other');
    expect(candidates).toEqual([]);
    expect(dropped.bad_row).toBe(2);
  });

  it('keeps a name on one line, without control characters, and bounded', () => {
    const long = 'A'.repeat(BOARD_NAME_CHARS + 50);
    const found = candidateOf('https://jobs.ashbyhq.com/acme', `  Acme\u0000\n<b>Labs</b>  `);
    expect(found).toMatchObject({ name: 'Acme Labs' });
    const bounded = candidateOf('https://jobs.ashbyhq.com/acme', long);
    expect(typeof bounded === 'object' && bounded.name?.length).toBe(BOARD_NAME_CHARS);
    // No name at all: the board has none.
    expect(candidateOf('https://jobs.ashbyhq.com/acme', '   ')).not.toHaveProperty('name');
  });
});

describe('CSV fields (#387)', () => {
  it('reads quoted fields, doubled quotes, CRLF and a byte-order mark', () => {
    expect(parseCsv('a,b\r\n"x, ""y""",z\r\n\r\nlast,')).toEqual([
      ['a', 'b'],
      ['x, "y"', 'z'],
      ['last', ''],
    ]);
    expect(readBoardList('﻿url\nhttps://jobs.ashbyhq.com/acme').candidates).toHaveLength(1);
  });

  it('reads at most the rows it is given', () => {
    expect(parseCsv('a\nb\nc\nd', 2)).toEqual([['a'], ['b']]);
  });
});

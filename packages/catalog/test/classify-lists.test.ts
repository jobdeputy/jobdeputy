import { describe, expect, it } from 'vitest';
import { columns, csv, escoRows, onetRows, titleLines, ukSocRows } from '../scripts/title-rows.js';
import { checkPack, type FieldPack } from '../src/classify/pack.js';

describe('reading the publishers’ files (#376)', () => {
  it('reads a CSV file with quoted commas, quotes and line breaks', () => {
    expect(csv('a,b\r\n"1,5","say ""hi"""\n"two\nlines",\n')).toEqual([
      ['a', 'b'],
      ['1,5', 'say "hi"'],
      ['two\nlines', ''],
    ]);
    expect(csv('a,b\n1,2')).toEqual([
      ['a', 'b'],
      ['1', '2'],
    ]);
    expect(csv('')).toEqual([]);
  });

  it('takes columns by their names, and refuses a file that lacks one', () => {
    expect(columns('x,code,title\n9, 11-1011.00 ,Chief\n\n', 'title', 'code')).toEqual([
      ['Chief', '11-1011.00'],
    ]);
    // A new release that renames a column must not give an empty list.
    expect(() => columns('code,name\n1,2\n', 'code', 'title')).toThrow(
      'The file has no column title',
    );
  });

  it('O*NET: the occupation’s title, reported titles, and other titles by their number of sources', () => {
    const rows = onetRows(
      [
        'O*NET-SOC Code,Title,Job Title,Short Title,Source(s)',
        '11-1011.00,Chief Executives,"Chief Executive Officer (CEO)",CEO,"02,04,08"',
        '11-1011.00,Chief Executives,Agency Owner,,10',
        '11-1011.00,Chief Executives,Everywhere Title,n/a,"01,02,03,04,05,06,07,08,09,10,11"',
      ].join('\n'),
      'O*NET-SOC Code,Title,Description\n11-1011.00,Chief Executives,"Determine, and formulate."\n',
      'O*NET-SOC Code,Title,Reported Job Title,Shown in My Next Move\n11-1011.00,Chief Executives,President,Y\n',
    );
    expect(rows).toEqual([
      ['11-1011.00', 'o', 'Chief Executives'],
      ['11-1011.00', 'r', 'President'],
      ['11-1011.00', 'a3', 'Chief Executive Officer (CEO)'],
      ['11-1011.00', 'a3', 'CEO'],
      ['11-1011.00', 'a1', 'Agency Owner'],
      ['11-1011.00', 'a9', 'Everywhere Title'],
    ]);
  });

  it('the UK index: default, plain and qualified entries, by their ISCO-08 code', () => {
    const header =
      'SOC 2020,INDEXOCC,IND,ADD,D,ISCO-08 code based on SOC2020,INDEXOCC_-_natural_word_order';
    const rows = ukSocRows(
      [
        header,
        '2134,"Programmer, computer",,,D,2512,Computer programmer',
        '2134,"Engineer, software",,,,2512,Software engineer',
        '3131,"Engineer, support",computing,,,3512,Support engineer',
        '5241,"Engineer, sound",,recording,,3521,Sound engineer',
        // No ISCO-08 code, or no title: not a line.
        '9999,Nobody,,,,}}}},Nobody',
        '1111,,,,,1120,',
      ].join('\r\n'),
    );
    expect(rows).toEqual([
      ['2512', 'd', 'Computer programmer'],
      ['2512', 'p', 'Software engineer'],
      ['3512', 'q', 'Support engineer'],
      ['3521', 'q', 'Sound engineer'],
    ]);
  });

  it('ESCO: an occupation’s labels under its ISCO-08 group, not the groups themselves', () => {
    const rows = escoRows([
      {
        uri: 'http://data.europa.eu/esco/occupation/f2b15a0e',
        code: '2512.4',
        pref: 'software developer',
        alt: ['software engineer'],
      },
      { uri: 'http://data.europa.eu/esco/isco/C2512', code: '2512', pref: 'Software developers' },
      { uri: 'http://data.europa.eu/esco/occupation/none', code: null, pref: 'no code' },
    ]);
    expect(rows).toEqual([
      ['2512', 'p', 'software developer'],
      ['2512', 'a', 'software engineer'],
    ]);
  });

  it('writes a list one way: one line a title, no repeats, in order', () => {
    expect(
      titleLines([
        ['2512', 'p', 'software  developer\n'],
        ['2512', 'a', 'coder'],
        ['2512', 'p', 'software developer'],
      ]),
    ).toEqual(['2512\ta\tcoder', '2512\tp\tsoftware developer']);
  });
});

describe('a field pack’s mistakes (#376)', () => {
  const pack: FieldPack = {
    id: 'it',
    families: ['software'],
    rules: [{ family: 'software', phrase: 'developer' }],
    occupations: { onet: { '15-1252.00': 'software' } },
  };

  it('accepts a pack whose every family is its own', () => {
    expect(() => checkPack(pack)).not.toThrow();
  });

  it('names the family a rule, an alias, a code or a hint has that the pack does not', () => {
    const bad = (more: Partial<FieldPack>) => () => checkPack({ ...pack, ...more });
    expect(bad({ rules: [{ family: 'data', phrase: 'analyst' }] })).toThrow('does not have: data');
    expect(bad({ aliases: { MTS: { family: 'staff' } } })).toThrow('does not have: staff');
    expect(bad({ occupations: { isco: { '2512': 'coding' } } })).toThrow('does not have: coding');
    expect(bad({ hints: [{ phrase: 'IT', family: 'support' }] })).toThrow('does not have: support');
  });

  it('refuses a rule that would match every title', () => {
    expect(() => checkPack({ ...pack, rules: [{ family: 'software', none: ['sales'] }] })).toThrow(
      'matches nothing',
    );
    expect(() => checkPack({ ...pack, rules: [{ family: 'software', all: [] }] })).toThrow(
      'matches nothing',
    );
  });
});

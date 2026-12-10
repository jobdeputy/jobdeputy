import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildTitleTable } from '../src/classify/build-table.js';
import { TITLE_RELEASE } from '../src/classify/release.js';
import { CLOSE_ENOUGH, loadTitleTable } from '../src/classify/table.js';
import { titleTable } from '../src/classify/titles.js';
import { titleWords } from '../src/classify/words.js';

const lines = (...rows: string[]) => rows.map((row) => row.replaceAll(' | ', '\t')).join('\n');

const SOURCES = {
  onet: lines(
    '15-1252.00 | o | Software Developers',
    '15-1252.00 | r | Software Engineer',
    '15-1254.00 | a1 | Front End Developer',
    '15-1254.00 | a2 | Frontend Engineer',
    '11-1011.00 | a3 | CEO (Chief Executive Officer)',
    '11-1011.00 | a3 | CEO',
    '17-2199.00 | o | Engineers, All Other',
    '13-1071.00 | o | Human Resources Specialists, Except Recruiters',
    // One title, three occupations: the one more sources have comes first.
    '17-2051.00 | a1 | Engineer',
    '17-2141.00 | a4 | Engineer',
    '15-1252.00 | a2 | Engineer',
    '11-2022.00 | r | Sales Manager',
    '11-9199.00 | a1 | A Title Of Far Too Many Words To Be The Name Of Any Job',
  ),
  ukSoc: lines(
    '2134 | p | Software engineer',
    '2134 | d | Programmer',
    '3131 | q | Programmer',
    '1132 | p | Sales manager',
    '2422 | p | Programme manager',
  ),
  esco: lines(
    '2512 | p | software developer',
    '2512 | a | software engineer',
    '2422 | a | program manager',
  ),
};

const built = buildTitleTable(SOURCES, 'test');
const table = loadTitleTable(built);
const words = (title: string) => titleWords(title, table.joins);

describe('building the title table (#376)', () => {
  it('gives each title its codes, the likeliest first', () => {
    expect(table.exact(words('Software Engineer'))).toEqual({
      onet: ['15-1252.00'],
      // The UK index's plain entry (3) outweighs ESCO's alternative label (2).
      isco: ['2134', '2512'],
    });
    expect(table.exact(words('Engineer'))?.onet).toEqual([
      '17-2141.00',
      '15-1252.00',
      '17-2051.00',
    ]);
    // A default entry of the UK index outweighs one that holds for an industry only.
    expect(table.exact(words('Programmer'))?.isco).toEqual(['2134', '3131']);
  });

  it('puts first, of two codes the lists weigh the same, the occupation named with the title’s words', () => {
    const tied = loadTitleTable(
      buildTitleTable(
        {
          onet: lines(
            '15-1253.00 | o | Software Quality Assurance Analysts and Testers',
            '15-1255.00 | o | Web and Digital Interface Designers',
            '15-1253.00 | a1 | UX Designer',
            '15-1255.00 | a1 | UX Designer',
            // More sources outweigh the name.
            '15-1253.00 | a2 | Interface Designer',
            '15-1255.00 | a1 | Interface Designer',
          ),
          ukSoc: '',
          esco: '',
        },
        'test',
      ),
    );
    expect(tied.exact(['ux', 'designer'])?.onet).toEqual(['15-1255.00', '15-1253.00']);
    expect(tied.exact(['interface', 'designer'])?.onet).toEqual(['15-1253.00', '15-1255.00']);
  });

  it('brings the lists together on one spelling', () => {
    // O*NET's plural, the UK's British spelling, and two words or one.
    expect(table.exact(words('Software Developer'))).toEqual({
      onet: ['15-1252.00'],
      isco: ['2512'],
    });
    expect(table.exact(words('Program Manager'))?.isco).toEqual(['2422']);
    expect(table.joins.get('front end')).toBe('frontend');
    expect(table.exact(words('Front-End Developer'))?.onet).toEqual(['15-1254.00']);
    expect(table.exact(words('Sales Manager'))).toEqual({ onet: ['11-2022.00'], isco: ['1132'] });
  });

  it('reads a short form and its long form as two names', () => {
    expect(table.exact(words('CEO'))?.onet).toEqual(['11-1011.00']);
    expect(table.exact(words('Chief Executive Officer'))?.onet).toEqual(['11-1011.00']);
  });

  it('leaves out what names no job', () => {
    expect(table.exact(words('Engineers, All Other'))).toBeUndefined();
    expect(table.exact(words('Human Resources Specialists'))?.onet).toEqual(['13-1071.00']);
    expect(built.titles).not.toContain('far too many');
    expect(table.exact([])).toBeUndefined();
  });

  it('is the same text for the same lists, and refuses a line it cannot read', () => {
    expect(buildTitleTable(SOURCES, 'test')).toEqual(built);
    expect(() =>
      buildTitleTable({ ...SOURCES, esco: '2512\tz\tsoftware developer' }, 'test'),
    ).toThrow('Not a title line');
  });
});

describe('the closest title (#376, step 4)', () => {
  it('finds the occupation in a title that says more', () => {
    const close = table.closest(words('Embedded Software Engineer'));
    expect(close).toMatchObject({ key: 'software engineer', entry: { onet: ['15-1252.00'] } });
    expect(close?.score).toBeGreaterThanOrEqual(CLOSE_ENOUGH);
    expect(close?.score).toBeLessThan(1);
  });

  it('needs the table title’s last word: a developer is not an engineer by the tables', () => {
    expect(table.closest(words('Frontend Architect'))).toBeUndefined();
    // "Frontend Engineer" is close to this one, "Frontend Developer" is not considered.
    expect(table.closest(words('Staff Frontend Engineer'))?.key).toBe('frontend engineer');
  });

  it('prefers the title that ends as the posting does', () => {
    const roles = loadTitleTable(
      buildTitleTable(
        {
          onet: lines(
            '43-6011.00 | r | Project Assistant',
            '11-9199.00 | r | Project Manager',
            '43-6014.00 | r | Store Assistant',
          ),
          ukSoc: '',
          esco: '',
        },
        'test',
      ),
    );
    // Both have "project" and one more of its words; the posting is a manager.
    expect(roles.closest(['assistant', 'project', 'manager'])?.key).toBe('project manager');
    // Only a title that ends elsewhere in the posting: taken, as less close than its words say.
    expect(roles.closest(['assistant', 'store'])).toMatchObject({
      key: 'store assistant',
      score: 0.75,
    });
  });

  it('does not take a title that says something the posting does not', () => {
    // "Sales Manager" has "sales", which the posting lacks.
    expect(table.closest(words('Bakery Manager'))).toBeUndefined();
  });

  it('does not take a bare name for a title that says much more', () => {
    expect(table.closest(words('Software Engineer'))?.score).toBe(1);
    expect(
      table.closest(words('Chief Programme Delivery Software Platform Engineer')),
    ).toBeUndefined();
    expect(table.closest([])).toBeUndefined();
  });
});

describe('the title table in the repo (#376)', () => {
  const list = (name: string) =>
    readFileSync(join(__dirname, '..', 'data', 'titles', name), 'utf8');

  it('is the one the three lists give: run build:titles after changing a list or a rule', () => {
    const fresh = buildTitleTable(
      { onet: list('onet.tsv'), ukSoc: list('uk-soc.tsv'), esco: list('esco.tsv') },
      TITLE_RELEASE,
    );
    const stored = JSON.parse(
      readFileSync(join(__dirname, '..', 'src', 'classify', 'titles.generated.json'), 'utf8'),
    );
    expect(stored.release).toBe(fresh.release);
    expect(stored.onet).toEqual(fresh.onet);
    expect(stored.joins === fresh.joins).toBe(true);
    expect(stored.titles === fresh.titles).toBe(true);
    // The three lists are read and joined: a second or two, more on a busy machine.
  }, 60_000);

  it('knows common titles of the three countries', () => {
    const repo = titleTable();
    expect(repo.size).toBeGreaterThan(80_000);
    expect(repo.exact(titleWords('Software Developer', repo.joins))).toMatchObject({
      onet: ['15-1252.00'],
      isco: ['2512'],
    });
    expect(repo.exact(titleWords('Registered Nurse', repo.joins))?.onet[0]).toBe('29-1141.00');
    // A UK title O*NET does not have, by its ISCO-08 code.
    expect(repo.exact(titleWords('Warehouse Operative', repo.joins))).toEqual({
      onet: [],
      isco: ['9333'],
    });
    expect(repo.exact(titleWords('Solicitor', repo.joins))?.isco[0]).toBe('2611');
    expect(
      repo.closest(titleWords('Clinical Trials Software Developer', repo.joins))?.entry.onet,
    ).toContain('15-1252.00');
  });
});

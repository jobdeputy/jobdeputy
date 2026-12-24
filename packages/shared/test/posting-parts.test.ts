import { describe, expect, it } from 'vitest';
import { POSTING_HEADINGS } from '../src/posting-headings.js';
import {
  headingKey,
  headingText,
  listItem,
  type PostingParts,
  postingParts,
  postingSections,
} from '../src/posting-parts.js';

// #1024: a posting split at its own headings. Every posting here is made up.

const text = (...lines: string[]) => lines.join('\n');
/** A part's lines, without its headings. */
const lines = (posting: PostingParts, name: keyof PostingParts['parts']) =>
  posting.parts[name].flatMap((section) => section.lines);
const setAside = (posting: PostingParts) => posting.boilerplate.flatMap((section) => section.lines);

const FULL = text(
  'Benefits Analyst',
  '',
  'About Example Co',
  'Example Co helps small shops sell online.',
  '',
  'The Role',
  'You will run our plans, e.g. at renewal. You report to the People lead. It is a busy job.',
  '',
  'Responsibilities',
  '- Run open enrolment',
  '- Answer questions from staff',
  '',
  'Qualifications',
  '- 3+ years in benefits',
  '- Nice to have: payroll software',
  '',
  'Compensation & Benefits',
  '- Health cover',
  '- Bonus: 10% a year',
  '',
  'Example Co is an equal opportunity employer and welcomes everyone.',
);

describe('postingParts', () => {
  it('splits a posting into its parts, in order, and sets the company story apart', () => {
    const got = postingParts(FULL);
    expect(got.found).toEqual(['duties', 'mustHave', 'niceToHave', 'benefits']);
    expect(got.split).toBe(true);
    expect(got.parts.duties.map((s) => s.heading)).toEqual(['The Role', 'Responsibilities']);
    expect(lines(got, 'duties').slice(1)).toEqual([
      '- Run open enrolment',
      '- Answer questions from staff',
    ]);
    expect(lines(got, 'mustHave')).toEqual(['- 3+ years in benefits']);
    expect(lines(got, 'niceToHave')).toEqual(['- Nice to have: payroll software']);
    expect(lines(got, 'benefits')).toEqual(['- Health cover', '- Bonus: 10% a year']);
    expect(lines(got, 'other')).toEqual(['Benefits Analyst']);
    expect(setAside(got)).toEqual([
      'Example Co helps small shops sell online.',
      'Example Co is an equal opportunity employer and welcomes everyone.',
    ]);
  });

  it('quotes the first two sentences of the duties, not ending one at "e.g."', () => {
    expect(postingParts(FULL).opening).toEqual([
      'You will run our plans, e.g. at renewal.',
      'You report to the People lead.',
    ]);
  });

  it('quotes nothing without duties, and never a wall of text', () => {
    expect(postingParts('Requirements\n- Go\n\nBenefits\n- Pension').opening).toEqual([]);
    expect(postingParts(`The role\n${'word '.repeat(200)}`).opening).toEqual([]);
  });

  it('says so when it finds fewer than two parts', () => {
    const plain = postingParts('We need an engineer.\n\nYou know Go and like to write.');
    expect(plain).toMatchObject({ found: [], split: false, opening: [] });
    expect(lines(plain, 'other')).toHaveLength(2);
    expect(postingParts('Requirements\n- Go')).toMatchObject({ found: ['mustHave'], split: false });
    expect(postingParts('Requirements\n\nBenefits').found).toEqual([]);
    expect(postingParts('')).toMatchObject({ found: [], split: false, boilerplate: [] });
  });

  it.each([
    "WHAT YOU'LL DO",
    '**What You’ll Do**',
    '### **What you will do:**',
    '🚀 What you’ll do',
    '**What you’ll do**:',
    'What you’ll do at Example Co',
    'Your key responsibilities',
    'Duties & Responsibilities',
    'As an Engineer at Example Co, you will:',
  ])('reads "%s" as the duties', (heading) => {
    const got = postingParts(text('Engineer', '', heading, '• Build APIs', '1. Run them'));
    expect(got.parts.duties).toEqual([{ heading, lines: ['• Build APIs', '1. Run them'] }]);
  });

  it('keeps non-English text as written', () => {
    const got = postingParts('Requirements\n- Français, 日本語 🚀\n\nBenefits\n- Café à volonté');
    expect(lines(got, 'mustHave')).toEqual(['- Français, 日本語 🚀']);
    expect(lines(got, 'benefits')).toEqual(['- Café à volonté']);
    expect(postingParts('Aufgaben\n- Entwicklung\n\nProfil\n- Erfahrung').split).toBe(false);
  });

  it('knows the wording used in the UK and India', () => {
    const got = postingParts(
      text(
        'Key Accountabilities\n- Own the nightly loads\n',
        'Person Specification\n\nEssential\n- SQL\n\nDesirable\n- Airflow\n',
        'Mandatory Skills:\n•Java\n\nGood to have:\n•Kafka\n\nCTC: 12-15 LPA',
      ),
    );
    expect(lines(got, 'duties')).toEqual(['- Own the nightly loads']);
    expect(lines(got, 'mustHave')).toEqual(['Essential', '- SQL', '•Java']);
    expect(lines(got, 'niceToHave')).toEqual(['- Airflow', '•Kafka']);
    expect(lines(got, 'benefits')).toEqual(['CTC: 12-15 LPA']);
  });
});

describe('postingParts, the mistakes it must not make', () => {
  it('ends a part at a heading it does not know, but keeps sub-headings inside', () => {
    const got = postingParts(
      text(
        '**What you’ll do**\n\n**Leadership**\n\n- Set direction\n\n**Delivery**\n\n- Ship\n',
        '**Requirements**\n\n- Go\n\n**How we work**\n\n- Two meetings a week',
      ),
    );
    expect(lines(got, 'duties')).toEqual([
      '**Leadership**',
      '- Set direction',
      '**Delivery**',
      '- Ship',
    ]);
    expect(lines(got, 'mustHave')).toEqual(['- Go']);
    expect(lines(got, 'other')).toEqual(['- Two meetings a week']);
  });

  it('keeps a list with no bullets together, blank lines between or not', () => {
    const got = postingParts(
      'Requirements\n\nStrong SQL\n\nExperience with Python\n\nBenefits\nPension\nExperience days',
    );
    expect(lines(got, 'mustHave')).toEqual(['Strong SQL', 'Experience with Python']);
    expect(lines(got, 'benefits')).toEqual(['Pension', 'Experience days']);
  });

  it('does not put the small print after a list into the list', () => {
    const got = postingParts(
      text(
        'The role\n- Build\n\nRequirements\n- Go\n',
        'The base salary for this role is $150,000 to $180,000.\n',
        'We hire without regard to race, religion or age, and always will.\n',
        'Tell us if you need help with your application.',
      ),
    );
    expect(lines(got, 'mustHave')).toEqual(['- Go']);
    expect(lines(got, 'benefits')).toHaveLength(1);
    expect(setAside(got)).toHaveLength(1);
    expect(lines(got, 'other')).toEqual(['Tell us if you need help with your application.']);
  });

  it('does not take a header of facts for the requirements', () => {
    const got = postingParts(
      text('Java Developer\n', 'Experience: 3-5 years\nJob type: Full time\nShift: Day\n'),
    );
    expect(lines(got, 'mustHave')).toEqual(['Experience: 3-5 years']);
    const pay = postingParts('Salary: 8-12 LPA\nCategory: Marketing\nWrite guides.');
    expect(lines(pay, 'benefits')).toEqual(['Salary: 8-12 LPA']);
  });

  it('keeps a line that carries its own heading whole', () => {
    const got = postingParts('The role\nBuild APIs.\n\nRequirements: 5+ years of Go.\n- AWS');
    expect(got.parts.mustHave).toEqual([{ lines: ['Requirements: 5+ years of Go.', '- AWS'] }]);
  });
});

// Each kind of mistake found by reading real postings (#1024), on made-up ones.
describe('postingParts, headings as employers write them', () => {
  it.each([
    ['duties', 'What’s the role all about?'],
    ['duties', 'How you’ll make impact'],
    ['duties', "Here's what you'll do"],
    ['duties', 'What the candidate will do'],
    ['duties', 'What will I be doing?'],
    ['duties', 'What you’ll get to do...'],
    ['duties', 'Your daily impact at Example Co'],
    ['duties', 'In this role, you can expect to'],
    ['mustHave', 'Have you got what it takes?'],
    ['mustHave', 'We’d love to hear from you if…'],
    ['mustHave', 'You might thrive in this role if you:'],
    ['mustHave', 'Our ideal support engineer will have:'],
    ['mustHave', 'What makes you a good fit:'],
    ['mustHave', 'What experience would help someone be successful in this role?'],
    ['mustHave', 'Expectations/ Requirements:'],
    ['niceToHave', 'Recommended qualifications'],
    ['niceToHave', 'What makes you stand out:'],
    ['niceToHave', 'You will also likely have (not required):'],
    ['benefits', 'Full-time employees at Example Co enjoy these perks:'],
    ['benefits', 'What Example Co can offer you:'],
    ['other', 'Life at Example Co'],
  ] as const)('reads as %s: "%s"', (part, heading) => {
    const got = postingParts(`Welcome to us.\n\n${heading}\n\n- One thing\n- Another`);
    expect(got.parts[part]).toContainEqual({ heading, lines: ['- One thing', '- Another'] });
  });

  it('does not take a list item for a heading by a word inside it', () => {
    const got = postingParts(
      'What you’ll do\n\nWrite business requirements\n\nAgree the benefits case\n\nThe team\n- Five',
    );
    expect(lines(got, 'duties')).toEqual([
      'Write business requirements',
      'Agree the benefits case',
    ]);
  });

  it('ends the company story at a heading about the role', () => {
    const got = postingParts(
      'About Example Co\n\nWe make maps.\n\nHow you’ll make impact\n\nYou will draw maps.\n\n- Draw',
    );
    expect(setAside(got)).toEqual(['We make maps.']);
    expect(lines(got, 'duties')).toEqual(['You will draw maps.', '- Draw']);
  });

  it('closes a list at the paragraph after it, but not at a requirement with no bullet', () => {
    const closed = postingParts(
      'Requirements\n- Go\n\nOur mission is to make maps for everyone.\n\nWhy Example Co?\n- Fun',
    );
    expect(lines(closed, 'mustHave')).toEqual(['- Go']);
    const mixed = postingParts(
      'Requirements\n- Go\n\nStrong understanding of call centres.\n\nExperience with rotas.',
    );
    expect(lines(mixed, 'mustHave')).toHaveLength(3);
  });

  it('reads pay with no heading, a zone and an amount a line, as what comes with the job', () => {
    const pay = [
      'Our pay ranges depend on where you live.',
      'Zone 1: the coast',
      '$110,000—$140,000 USD',
      'Zone 2: everywhere else',
      '$100,000—$130,000 USD',
    ];
    const got = postingParts(
      text(
        'Preferred\n- Kafka',
        '',
        pay.join('\n\n'),
        '',
        `We keep your data safe. ${'x'.repeat(80)}`,
      ),
    );
    expect(lines(got, 'niceToHave')).toEqual(['- Kafka']);
    expect(lines(got, 'benefits')).toEqual(pay);
    expect(lines(got, 'other')).toHaveLength(1);
  });

  it('keeps a list whole when its lines were cut short, and reads "-Go" as an item', () => {
    const got = postingParts(
      'Desired Qualifications:\n-Work with a wide range of\nemployees with other skills\n-Write well',
    );
    expect(lines(got, 'niceToHave')).toHaveLength(3);
    expect(postingParts('The role\n-Own the plan\n-Run it').opening).toEqual([
      'Own the plan',
      'Run it',
    ]);
  });

  it('keeps facts straight under a heading in its part', () => {
    const got = postingParts('What you’ll do\n\nLocation: Pune\n\nReports to: the lead\n\n- Build');
    expect(lines(got, 'duties')).toEqual(['Location: Pune', 'Reports to: the lead', '- Build']);
  });
});

/** A repeatable random number below `n` (no `Math.random`: a failure must come back). */
function randomFrom(seed: number) {
  let state = seed;
  return (n: number) => {
    state = (state * 1103515245 + 12345) & 0x7fffffff;
    return (state >> 8) % n;
  };
}

const PIECES = [
  ...['\n', '\n\n', '\r\n', ' ', '\t', '\u00a0', '**', '*', '### ', ':', ': ', '.', '- ', '•'],
  ...['Requirements', 'Nice to have', 'The role', 'Benefits', 'Salary: $5', 'About Example Co'],
  ...['you will:', 'Our process', 'Go', 'We build tools.', 'équipe', '🚀', 'Equal opportunity'],
  'We are an equal opportunity employer and welcome everyone who applies.',
];

// Ten times the longest posting: linear work takes well under a second, and quadratic work
// (`/\*+$/` on a run of asterisks) minutes, so no clock is read.
const LONG_RUNS: [string, string][] = [
  ['asterisks', `${'*'.repeat(320_000)}x`],
  ['spaces', `a${' '.repeat(320_000)}x`],
  ['colons', ': '.repeat(160_000)],
  ['short lines', 'a\n'.repeat(160_000)],
  ['headings', 'Requirements\n\n'.repeat(22_000)],
  ['sentences', `The role\n${'A. '.repeat(106_000)}`],
  ['pay words', 'pay salary $ '.repeat(24_000)],
];

describe('postingParts, for any text', () => {
  it('gives back every line once, as written and in order, and quotes only the posting', () => {
    const random = randomFrom(1024);
    for (let run = 0; run < 3000; run++) {
      const posting = Array.from(
        { length: 1 + random(40) },
        () => PIECES[random(PIECES.length)],
      ).join('');
      const got = postingParts(posting);
      const input = posting.split(/\r\n?|\n/).filter((line) => line.trim() !== '');
      const all = [...Object.values(got.parts), got.boilerplate].map((sections) =>
        sections.flatMap((s) => (s.heading === undefined ? s.lines : [s.heading, ...s.lines])),
      );
      expect(all.flat().sort(), JSON.stringify(posting)).toEqual([...input].sort());
      for (const part of all) {
        let at = 0;
        for (const line of part) {
          at = input.indexOf(line, at) + 1;
          expect(at, JSON.stringify(posting)).toBeGreaterThan(0);
        }
      }
      for (const quote of got.opening) expect(posting).toContain(quote);
    }
  });

  it('splits a posting as long as we store (32,000 characters)', () => {
    const story = 'We build tools that people love. '.repeat(900);
    const posting = `About us\n${story}\n\nThe role\nBuild APIs.\n\nRequirements\n- Go`;
    expect(posting.length).toBeGreaterThan(29_000);
    expect(postingParts(posting.padEnd(32_000, '!')).found).toEqual(['duties', 'mustHave']);
  });

  it.each(LONG_RUNS)('is linear on a long run of %s', (_, posting) => {
    expect(postingParts(posting).parts).toBeDefined();
    expect(headingText(posting).length).toBeLessThanOrEqual(posting.length);
  });
});

describe('POSTING_HEADINGS', () => {
  it('lists each phrase once, written as headings are read', () => {
    const phrases = POSTING_HEADINGS.flatMap((list) => Object.values(list).flat());
    expect(new Set(phrases).size).toBe(phrases.length);
    for (const phrase of phrases) {
      const words = phrase.replaceAll('*', '');
      expect(headingKey(words)).toBe(words);
    }
  });
});

describe('postingSections, the posting under its own headings', () => {
  const shape = (posting: string) =>
    postingSections(posting).sections.map(({ kind, heading }) => [kind, heading]);

  it('gives each section its heading, its kind and its lines, in the posting’s order', () => {
    const got = postingSections(FULL);
    expect(got.split).toBe(true);
    expect(got.opening).toEqual(postingParts(FULL).opening);
    expect(got.sections).toEqual([
      { kind: 'other', lines: ['Benefits Analyst'] },
      {
        kind: 'company',
        heading: 'About Example Co',
        lines: ['Example Co helps small shops sell online.'],
      },
      {
        kind: 'duties',
        heading: 'The Role',
        lines: [
          'You will run our plans, e.g. at renewal. You report to the People lead. It is a busy job.',
        ],
      },
      {
        kind: 'duties',
        heading: 'Responsibilities',
        lines: ['- Run open enrolment', '- Answer questions from staff'],
      },
      {
        kind: 'mustHave',
        heading: 'Qualifications',
        // The wish stays where the employer wrote it.
        lines: ['- 3+ years in benefits', '- Nice to have: payroll software'],
      },
      {
        kind: 'benefits',
        heading: 'Compensation & Benefits',
        lines: ['- Health cover', '- Bonus: 10% a year'],
      },
      {
        kind: 'legal',
        lines: ['Example Co is an equal opportunity employer and welcomes everyone.'],
      },
    ]);
  });

  it('keeps a heading it does not know under its own name, without its marks', () => {
    const posting = text(
      '## What you’ll do\n- Draw maps\n',
      '**Your first ninety days:**\n- Meet the team\n',
      'Requirements\n- Ink',
    );
    expect(postingSections(posting).sections).toEqual([
      { kind: 'duties', heading: 'What you’ll do', lines: ['- Draw maps'] },
      { kind: 'other', heading: 'Your first ninety days', lines: ['- Meet the team'] },
      { kind: 'mustHave', heading: 'Requirements', lines: ['- Ink'] },
    ]);
  });

  it('gives text after a list no heading, rather than the list’s', () => {
    const posting = 'The role\n- Draw\n\nRequirements\n- Ink\n\nWe reply within a week.';
    expect(postingSections(posting).sections.at(-1)).toEqual({
      kind: 'other',
      lines: ['We reply within a week.'],
    });
  });

  it('tells the company’s story from legal text', () => {
    expect(
      shape(
        text(
          'Our story\nWe make maps.\n',
          'Equal Opportunity\nEveryone is welcome.\n',
          'Our commitment to diversity\nWe mean it.',
        ),
      ),
    ).toEqual([
      ['company', 'Our story'],
      ['legal', 'Equal Opportunity'],
      ['legal', 'Our commitment to diversity'],
    ]);
  });

  it('reads a header of facts as one section, not as what the job asks for', () => {
    const posting = text(
      'Java Developer',
      'Experience: 3-5 years',
      'Job type: Full time',
      'Shift: Day',
    );
    expect(postingSections(posting).sections).toEqual([
      { kind: 'other', lines: posting.split('\n') },
    ]);
  });

  it.each([
    ['no headings', 'We need an engineer.\n\nYou know Go.'],
    ['nothing', ''],
    ['only the company’s story', 'About us\nWe make maps.\n\nOur mission\nMaps for all.'],
    ['one known heading', 'Requirements\n- Go\n\nYour first ninety days\n- Meet us'],
    ['known headings with nothing under them', 'Requirements\n\nBenefits'],
    ['another language', 'Aufgaben\n- Entwicklung\n\nProfil\n- Erfahrung'],
  ])('does not split a posting with %s', (_, posting) => {
    expect(postingSections(posting).split).toBe(false);
  });

  it('gives back every line once and in order, for any text', () => {
    const random = randomFrom(2024);
    for (let run = 0; run < 3000; run++) {
      const posting = Array.from(
        { length: 1 + random(40) },
        () => PIECES[random(PIECES.length)],
      ).join('');
      const input = posting.split(/\r\n?|\n/).filter((line) => line.trim() !== '');
      let at = 0;
      for (const { heading, lines: under } of postingSections(posting).sections) {
        if (heading !== undefined) {
          expect(heading, JSON.stringify(posting)).toBe(headingText(input[at++] as string));
          expect(heading).not.toBe('');
        }
        expect(under, JSON.stringify(posting)).toEqual(input.slice(at, at + under.length));
        at += under.length;
      }
      expect(at, JSON.stringify(posting)).toBe(input.length);
    }
  });

  it.each(LONG_RUNS)('is linear on a long run of %s', (_, posting) => {
    expect(postingSections(posting).sections.length).toBeGreaterThan(0);
  });
});

describe('listItem', () => {
  it.each([
    ['- Go', { text: 'Go' }],
    ['•Go', { text: 'Go' }],
    ['  2) Go', { text: 'Go', number: 2 }],
    ['Go - and Rust', undefined],
    ['**Go**', undefined],
  ])('reads "%s"', (line, item) => {
    expect(listItem(line)).toEqual(item);
  });
});

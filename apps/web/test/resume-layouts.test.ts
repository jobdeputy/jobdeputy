import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DESIGN_IDS, type DesignId, designFor } from '@jobdeputy/shared/document-designs';
import type { ResumeBlock } from '@jobdeputy/shared/resume';
import {
  Document,
  Packer,
  Paragraph,
  type ParagraphChild,
  Table,
  TableCell,
  TableRow,
  TextRun,
} from 'docx';
import mammoth from 'mammoth';
import { describe, expect, test } from 'vitest';
import { copy } from '@/copy/index.ts';
import { docxWithMarks, readResumeFile } from '@/lib/ats-file.ts';
import {
  orderSections,
  readingProblem,
  templateBlocks,
  templateText,
} from '@/lib/resume-template.ts';
import { column, fakePdf, type Placed } from './fake-pdf.ts';

/**
 * #912: the ways real résumés are laid out, each read into its parts. Every person, employer and
 * school is made up. Most cases are the text a file gives; the ones under "real files" make a
 * small PDF or Word file and read it as the page does.
 */

/** The blocks as a page shows them: the header, then each section with its lines. */
function parts(blocks: readonly ResumeBlock[]) {
  const name = blocks.find((b) => b.kind === 'name')?.text ?? null;
  const header: string[] = [];
  const sections: [string, string[]][] = [];
  for (const b of blocks) {
    if (b.kind === 'heading') sections.push([b.text, []]);
    else if (b.kind !== 'name') {
      const text = b.kind === 'skills' ? `${b.group}: ${b.items}` : b.text;
      const lines = sections.at(-1)?.[1];
      if (lines) lines.push(`${b.kind}: ${text}`);
      else header.push(text);
    }
  }
  return { name, header, sections: Object.fromEntries(sections), order: sections.map(([h]) => h) };
}

/** Reads the text, and checks what holds for every résumé that reads well. */
function read(text: string) {
  const blocks = templateBlocks(text);
  // The page shows the text of the blocks and reads it again: the same blocks.
  expect(templateBlocks(templateText(blocks))).toEqual(blocks);
  // Nothing is added: every word is in the file.
  const words = (t: string) => t.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  const source = new Set(words(text.replace(/\b(\p{L}) (?=\p{L}\b)/gu, '$1')));
  for (const w of words(text)) source.add(w);
  expect(words(templateText(blocks)).filter((w) => !source.has(w))).toEqual([]);
  expect(readingProblem(blocks)).toBeNull();
  return parts(blocks);
}
const lines = (...all: string[]) => all.join('\n');

describe('headings as people write them (#912)', () => {
  test.each([
    ['PROFESSIONAL EXPERIENCE', 'ACADEMIC BACKGROUND', 'TECHNICAL PROFICIENCIES'],
    ['Career History', 'Academic Background', 'Technical Proficiencies'],
    ['Work', 'Studies', 'Toolbox'],
    ['Relevant Work Experience:', 'Education & Training:', 'Skills and Tools:'],
    ['═══ EXPERIENCE ═══', '=== EDUCATION ===', '*** SKILLS ***'],
    ['▪ EMPLOYMENT HISTORY', '▪ EDUCATION', '▪ KEY COMPETENCIES'],
    ['E X P E R I E N C E', 'E D U C A T I O N', 'S K I L L S'],
  ])('%s / %s / %s', (work, school, skills) => {
    // Sensible: three sections, the role with its dates, the school as an entry, the skills line.
    const { sections } = read(
      lines(
        'Nora Sample',
        'nora@example.com',
        work,
        'Office Manager, Example Dental',
        'Jan 2020 – Present',
        '• Ran the front desk for 4 dentists.',
        school,
        'B.A. History, Sample College',
        '2015 – 2019',
        skills,
        'Office: scheduling, payroll',
      ),
    );
    expect(Object.values(sections)).toEqual([
      [
        'entry: Office Manager, Example Dental',
        'meta: Jan 2020 – Present',
        'bullet: Ran the front desk for 4 dentists.',
      ],
      ['entry: B.A. History, Sample College', 'meta: 2015 – 2019'],
      ['skills: Office: scheduling, payroll'],
    ]);
  });

  test('a job title or a company in capitals is not a section', () => {
    // Sensible: the title is the headline, each company an entry; short skills stay in Skills.
    const { header, sections, order } = read(
      lines(
        'OMAR EXAMPLE',
        'WAREHOUSE SUPERVISOR',
        'omar@example.com | +1 555 0140',
        'EXPERIENCE',
        'EXAMPLE FREIGHT LLC',
        'Mar 2018 – Present',
        '• Led a night shift of 22.',
        'DEMO STORAGE',
        'Forklift Operator',
        '2015 – 2018',
        '• Moved 90 pallets a day.',
        'SKILLS',
        'SAP',
        'Forklifts',
        'EXCEL, WMS',
      ),
    );
    expect(header).toEqual(['WAREHOUSE SUPERVISOR', 'omar@example.com | +1 555 0140']);
    expect(order).toEqual(['Experience', 'Skills']);
    expect(sections.Experience).toContain('entry: EXAMPLE FREIGHT LLC');
    expect(sections.Experience).toContain('entry: DEMO STORAGE');
    expect(sections.Skills).toEqual([
      'paragraph: SAP',
      'paragraph: Forklifts',
      'paragraph: EXCEL, WMS',
    ]);
  });

  test('a heading and its text on one line, and a label under a role', () => {
    // Sensible: SKILLS is a section; "Key achievements:" stays under its role.
    const { sections, order } = read(
      lines(
        'Ida Sample',
        'ida@example.com',
        'EXPERIENCE',
        'Sales Lead, Example Homes',
        '2019 – 2024',
        'Key achievements:',
        '• Sold 40 homes in a year.',
        'Tools: CRM, spreadsheets',
        'Agent, Demo Lettings',
        '2016 – 2019',
        'EDUCATION',
        'B.A. Business, Sample University',
        'SKILLS: negotiation, CRM, Spanish',
      ),
    );
    expect(order).toEqual(['Experience', 'Education', 'Skills']);
    expect(sections.Experience).toEqual([
      'entry: Sales Lead, Example Homes',
      'meta: 2019 – 2024',
      'paragraph: Key achievements:',
      'bullet: Sold 40 homes in a year.',
      'paragraph: Tools: CRM, spreadsheets',
      'entry: Agent, Demo Lettings',
      'meta: 2016 – 2019',
    ]);
    expect(sections.Skills).toEqual(['paragraph: negotiation, CRM, Spanish']);
  });
});

describe('dates as people write them (#912)', () => {
  const DATES = [
    '03/2021 – Present',
    'Mar 2021-Now',
    '2019 to 2021',
    'Summer 2020',
    '2018 - 2020',
    '’21',
    'Jan ’19 – Dec ’21',
    '03/19 - 05/21',
    'September 2020 — today',
    'Since 2022',
  ];
  test.each(DATES)('%s, under the role', (dates) => {
    // Sensible: the dates are the role's own line, never a role of their own.
    const { sections } = read(
      lines(
        'Lee Demo',
        'lee@example.com',
        'WORK EXPERIENCE',
        'Cook, Example Diner',
        dates,
        '• Cooked for 200 guests a night.',
        'EDUCATION',
        'Sample Culinary School',
      ),
    );
    expect(sections['Work experience']).toEqual([
      'entry: Cook, Example Diner',
      `meta: ${dates}`,
      'bullet: Cooked for 200 guests a night.',
    ]);
  });

  test('beside the role, and above it', () => {
    // Sensible: the same role and dates, wherever the dates were.
    const { sections } = read(
      lines(
        'Lee Demo',
        'lee@example.com',
        'EXPERIENCE',
        'Cook, Example Diner   03/2021 – Present',
        '• Cooked for 200 guests a night.',
        'Kitchen Porter, Sample Hotel (2019 to 2021)',
        '• Kept 3 kitchens ready.',
        '2017 – 2019',
        'Waiter, Demo Café',
        '• Served 12 tables.',
        '2015 – 2017   Barista, Test Coffee',
        '• Made 300 drinks a day.',
        'EDUCATION',
        'Diploma in Catering, Sample College, 2017',
        'High School Diploma, Demo High School, 2015',
      ),
    );
    expect(sections.Experience?.filter((l) => !l.startsWith('bullet'))).toEqual([
      'entry: Cook, Example Diner',
      'meta: 03/2021 – Present',
      'entry: Kitchen Porter, Sample Hotel',
      'meta: 2019 to 2021',
      'entry: Waiter, Demo Café',
      'meta: 2017 – 2019',
      'entry: Barista, Test Coffee',
      'meta: 2015 – 2017',
    ]);
    // Two schools with a year each are two entries, not a school and its dates.
    expect(sections.Education).toEqual([
      'entry: Diploma in Catering, Sample College, 2017',
      'entry: High School Diploma, Demo High School, 2015',
    ]);
  });

  test('the role, the company, the place and the dates on lines of their own', () => {
    // Sensible: one entry, the rest on its own line under it.
    const { sections } = read(
      lines(
        'Lee Demo',
        'lee@example.com',
        'EXPERIENCE',
        'Head Cook',
        'Example Diner',
        'Austin, TX | 2021 – Present',
        '• Cooked for 200 guests a night.',
        'EDUCATION',
        'Sample College',
      ),
    );
    expect(sections.Experience).toEqual([
      'entry: Head Cook',
      'meta: Example Diner | Austin, TX | 2021 – Present',
      'bullet: Cooked for 200 guests a night.',
    ]);
  });
});

describe('the name and the contact details (#912)', () => {
  const REST = [
    'EXPERIENCE',
    'Nurse, Example Clinic',
    '2019 – 2024',
    'EDUCATION',
    'Sample College',
  ];

  test('details on lines of their own, with labels, become one contact line', () => {
    const { name, header } = read(
      lines(
        'Mei Sample',
        'Registered Nurse',
        'Portland, OR',
        'Phone:',
        '+1 555 0150',
        'Email: mei@example.com',
        'linkedin.com/in/mei-sample',
        ...REST,
      ),
    );
    expect(name).toBe('Mei Sample');
    expect(header).toEqual([
      'Registered Nurse',
      'Portland, OR | Phone: +1 555 0150 | Email: mei@example.com | linkedin.com/in/mei-sample',
    ]);
  });

  test.each([
    'mei@example.com · +1 555 0150 · Portland, OR',
    'mei@example.com ◆ +1 555 0150 ◆ Portland, OR',
    '✉ mei@example.com ☎ +1 555 0150 📍 Portland, OR',
    '\uF0E0 mei@example.com \uF095 +1 555 0150 \uF041 Portland, OR',
    'mei@example.com\t+1 555 0150\tPortland, OR',
  ])('separated as "%s"', (contact) => {
    const { header } = read(lines('Mei Sample', contact, ...REST));
    expect(header).toEqual(['mei@example.com | +1 555 0150 | Portland, OR']);
  });

  test.each([
    'Mei Sample | Registered Nurse | mei@example.com | +1 555 0150',
    'Mei Sample – Registered Nurse | mei@example.com | +1 555 0150',
    'Mei Sample, Registered Nurse • mei@example.com • +1 555 0150',
  ])('a header on one line: %s', (header) => {
    // Sensible: the name alone (it names the file too), the title, the details.
    const found = read(lines(header, ...REST));
    expect(found.name).toBe('Mei Sample');
    expect(found.header).toEqual(['Registered Nurse', 'mei@example.com | +1 555 0150']);
  });

  test.each([
    'José Ñúñez Åström',
    'ZOË MÜLLER-ØSTERGÅRD',
    'Łukasz Żółć',
    '李 小龙',
    'Анна Примерова',
  ])('a name in other letters: %s', (name) => {
    expect(read(lines(name, 'mei@example.com', ...REST)).name).toBe(name);
  });

  test('a file that starts with "Résumé" is not its name', () => {
    expect(read(lines('RÉSUMÉ', 'Mei Sample', 'mei@example.com', ...REST)).name).toBe('Mei Sample');
  });

  test('a summary with no heading follows the contact line, its broken lines joined', () => {
    const { header } = read(
      lines(
        'Mei Sample',
        'Registered Nurse',
        'Nurse with 9 years on busy wards who trains new staff and keeps',
        'calm in a crisis.',
        'mei@example.com | +1 555 0150',
        ...REST,
      ),
    );
    expect(header).toEqual([
      'Registered Nurse',
      'mei@example.com | +1 555 0150',
      'Nurse with 9 years on busy wards who trains new staff and keeps calm in a crisis.',
    ]);
  });
});

describe('bullets and broken lines (#912)', () => {
  test.each(['•', '-', '–', '*', '▪', '➢', '►', '✓', '○', '\uF0B7', '●'])(
    'items marked %s',
    (mark) => {
      const { sections } = read(
        lines(
          'Ana Demo',
          'ana@example.com',
          'EXPERIENCE',
          'Chef, Example Bistro',
          '2020 – 2024',
          `${mark} Wrote the menu`,
          `${mark} Trained 5 cooks`,
          'SKILLS',
          `${mark} Baking`,
        ),
      );
      expect(sections.Experience?.slice(2)).toEqual([
        'bullet: Wrote the menu',
        'bullet: Trained 5 cooks',
      ]);
      expect(sections.Skills).toEqual(['bullet: Baking']);
    },
  );

  test('a mark with no space, a mark on a line of its own, and a line broken by the page', () => {
    // Sensible: three bullets, and the next role is still a role.
    const { sections } = read(
      lines(
        'Ana Demo',
        'ana@example.com',
        'EXPERIENCE',
        'Chef, Example Bistro',
        '2020 – 2024',
        '•Wrote the menu',
        '•',
        'Trained 5 cooks',
        '• Cut food waste by a third by planning every order a week ahead with',
        'the suppliers and the front of house',
        'Page 1 of 2',
        'Cook, Sample Inn',
        '2018 – 2020',
        'SKILLS',
        'Baking',
      ),
    );
    expect(sections.Experience).toEqual([
      'entry: Chef, Example Bistro',
      'meta: 2020 – 2024',
      'bullet: Wrote the menu',
      'bullet: Trained 5 cooks',
      'bullet: Cut food waste by a third by planning every order a week ahead with the suppliers and the front of house',
      'entry: Cook, Sample Inn',
      'meta: 2018 – 2020',
    ]);
  });

  test('what a person did is a bullet, though its mark was lost', () => {
    const { sections } = read(
      lines(
        'Ana Demo',
        'ana@example.com',
        'EXPERIENCE',
        'Chef, Example Bistro',
        '2020 – 2024',
        'Managed a kitchen of 12 people',
        'Responsible for all food orders.',
        'EDUCATION',
        'Sample College',
      ),
    );
    expect(sections.Experience?.slice(2)).toEqual([
      'bullet: Managed a kitchen of 12 people',
      'bullet: Responsible for all food orders.',
    ]);
  });
});

describe('sections in any order (#912)', () => {
  test('keeps the file’s order, and a design still finds Education and Skills by meaning', () => {
    const text = lines(
      'Ben Sample',
      'ben@example.com',
      'Languages',
      'English, Welsh',
      'Core Competencies',
      'Planning, budgets',
      'Awards',
      'Example Prize, 2022',
      'Academic Background',
      'B.Sc. Geography, Sample University',
      'Career History',
      'Planner, Example Council',
      '2019 – 2024',
      'About Me',
      'I plan towns.',
    );
    expect(read(text).order).toEqual([
      'Languages',
      'Core Competencies',
      'Awards',
      'Academic Background',
      'Career History',
      'About Me',
    ]);
    const first = (order: 'education-first' | 'skills-first') =>
      parts(orderSections(templateBlocks(text), order)).order.slice(0, 2);
    expect(first('education-first')).toEqual(['About Me', 'Academic Background']);
    expect(first('skills-first')[0]).toBe('About Me');
    expect(first('skills-first')[1]).toMatch(/Languages|Core Competencies/);
  });
});

const SIDE = [
  'CONTACT',
  'jane.demo@example.com',
  '+1 555 0160',
  'Leeds, UK',
  'SKILLS',
  'Excel',
  'SQL',
  'LANGUAGES',
  'English, French',
];
const MAIN = [
  'Jane Demo',
  'Data Analyst',
  'Analyst with 6 years turning sales figures into plans that shops use.',
  'WORK EXPERIENCE',
  'Data Analyst, Example Retail',
  '2020 – Present',
  '• Built the weekly sales report',
  '  read by 40 shops.',
  'EDUCATION',
  'B.Sc. Statistics, Sample University',
  '2016 – 2019',
];
const pdf = async (pieces: readonly Placed[]) => {
  const found = await readResumeFile(new File([fakePdf(pieces)], 'resume.pdf'), {
    readingOrder: true,
  });
  if (typeof found === 'string') throw new Error(found);
  return found.text;
};

describe('real files (#912)', () => {
  test('a PDF in two columns, the side one first: the name is still found', async () => {
    // Sensible: the name and title from the main column, the contact section in the header, every
    // other section with its own lines.
    const found = read(await pdf([...column(40, 60, SIDE), ...column(230, 60, MAIN)]));
    expect(found).toMatchObject({
      name: 'Jane Demo',
      header: [
        'Data Analyst',
        'jane.demo@example.com | +1 555 0160 | Leeds, UK',
        'Analyst with 6 years turning sales figures into plans that shops use.',
      ],
      order: ['Skills', 'Languages', 'Work experience', 'Education'],
    });
    expect(found.sections.Skills).toEqual(['paragraph: Excel', 'paragraph: SQL']);
    expect(found.sections['Work experience']).toEqual([
      'entry: Data Analyst, Example Retail',
      'meta: 2020 – Present',
      'bullet: Built the weekly sales report read by 40 shops.',
    ]);
  });

  test('a PDF in two columns, the main one first', async () => {
    const found = read(await pdf([...column(40, 60, MAIN), ...column(400, 60, SIDE)]));
    expect(found.name).toBe('Jane Demo');
    expect(found.header).toContain('jane.demo@example.com | +1 555 0160 | Leeds, UK');
    expect(found.order).toEqual(['Work experience', 'Education', 'Skills', 'Languages']);
  });

  test('a PDF in two columns drawn row by row is read down each column', async () => {
    const across = MAIN.flatMap((_, i) => [
      ...column(40, 60, SIDE).slice(i, i + 1),
      ...column(230, 60, MAIN).slice(i, i + 1),
    ]);
    const inOrder = await pdf([...column(40, 60, SIDE), ...column(230, 60, MAIN)]);
    expect(await pdf(across)).toBe(inOrder);
  });

  test('a PDF in one column, dates at the right, keeps each role with its dates', async () => {
    const text = await pdf([
      { text: 'Jane Demo', x: 40, y: 60, size: 18 },
      { text: 'jane.demo@example.com', x: 40, y: 80 },
      { text: 'EXPERIENCE', x: 40, y: 110 },
      { text: 'Data Analyst, Example Retail', x: 40, y: 130 },
      { text: 'Leeds | 2020 – Present', x: 440, y: 130 },
      { text: 'Clerk, Demo Shop', x: 40, y: 170 },
      { text: '2018 – 2020', x: 440, y: 170 },
      { text: 'EDUCATION', x: 40, y: 210 },
      { text: 'Sample College', x: 40, y: 230 },
      // Drawn last, as a browser's own PDF draws every list.
      { text: '•', x: 45, y: 150 },
      { text: 'Built the weekly sales report', x: 55, y: 150 },
      { text: '•', x: 45, y: 190 },
      { text: 'Ran the till', x: 55, y: 190 },
    ]);
    expect(read(text).sections.Experience).toEqual([
      'entry: Data Analyst, Example Retail',
      'meta: Leeds | 2020 – Present',
      'bullet: Built the weekly sales report',
      'entry: Clerk, Demo Shop',
      'meta: 2018 – 2020',
      'bullet: Ran the till',
    ]);
  });

  test('the ATS checker still gets a PDF’s text as it was drawn', async () => {
    const file = new File(
      [fakePdf([...column(40, 200, ['Second']), ...column(40, 60, ['First'])])],
      'a.pdf',
    );
    expect(await readResumeFile(file)).toMatchObject({ text: 'Second\nFirst' });
    expect(await readResumeFile(file, { readingOrder: true })).toMatchObject({
      text: 'First\nSecond',
    });
  });

  const cell = (...text: string[]) =>
    new TableCell({ children: text.map((t) => new Paragraph(t)) });
  const row = (...cells: string[][]) => new TableRow({ children: cells.map((c) => cell(...c)) });
  // As readResumeFile reads it; mammoth takes a buffer in Node and an ArrayBuffer in a browser.
  const word = async (file: Buffer) => {
    const marked = await docxWithMarks(new Uint8Array(file));
    return (await mammoth.extractRawText({ buffer: Buffer.from(marked) })).value;
  };
  const docx = async (children: (Paragraph | Table)[]) => {
    const numbering = {
      config: [
        { reference: 'marks', levels: [{ level: 0, format: 'bullet' as const, text: '•' }] },
      ],
    };
    return word(await Packer.toBuffer(new Document({ numbering, sections: [{ children }] })));
  };
  const listed = (text: string) =>
    new Paragraph({ text, numbering: { reference: 'marks', level: 0 } });
  const broken = (...text: string[]) =>
    new Paragraph({
      children: text.map((t, i): ParagraphChild => new TextRun(i ? { text: t, break: 1 } : t)),
    });

  test('a Word file with its roles and skills in tables', async () => {
    // Sensible: dates in the first cell go to the role in the second; a group goes to its skills.
    const { sections } = read(
      await docx([
        new Paragraph('Raj Sample'),
        new Paragraph('raj@example.com'),
        new Paragraph('EXPERIENCE'),
        new Table({
          rows: [
            row(['2021 – Present'], ['Site Engineer, Example Build', '• Finished 3 bridges early']),
            row(['2018 – 2021'], ['Junior Engineer, Demo Roads', '• Surveyed 60 km of road']),
          ],
        }),
        new Paragraph('SKILLS'),
        new Table({
          rows: [row(['Languages'], ['English, Hindi']), row(['Tools'], ['AutoCAD, Excel'])],
        }),
        new Paragraph('EDUCATION'),
        new Paragraph('B.Eng. Civil Engineering, Sample Institute'),
      ]),
    );
    expect(sections).toEqual({
      Experience: [
        'entry: Site Engineer, Example Build',
        'meta: 2021 – Present',
        'bullet: Finished 3 bridges early',
        'entry: Junior Engineer, Demo Roads',
        'meta: 2018 – 2021',
        'bullet: Surveyed 60 km of road',
      ],
      Skills: ['skills: Languages: English, Hindi', 'skills: Tools: AutoCAD, Excel'],
      Education: ['entry: B.Eng. Civil Engineering, Sample Institute'],
    });
  });

  test('a Word file’s own bullets, and contact details split by line breaks', async () => {
    const found = read(
      await docx([
        new Paragraph('Raj Sample'),
        broken('raj@example.com', '+44 20 7946 0000', 'London, UK'),
        new Paragraph('Experience'),
        broken('Site Engineer', 'Example Build', '2021 – Present'),
        listed('Bridges and tunnels'),
        listed('Finished 3 bridges early'),
        new Paragraph('Education'),
        new Paragraph('Sample Institute'),
      ]),
    );
    expect(found.header).toEqual(['raj@example.com | +44 20 7946 0000 | London, UK']);
    expect(found.sections.Experience).toEqual([
      'entry: Site Engineer',
      'meta: Example Build | 2021 – Present',
      'bullet: Bridges and tunnels',
      'bullet: Finished 3 bridges early',
    ]);
  });
});

describe('our own templates, downloaded and dropped back in (#912)', () => {
  const said = (blocks: readonly ResumeBlock[]) =>
    blocks.map((b) => {
      const text = b.kind === 'skills' ? `${b.group}: ${b.items}` : b.text;
      // A design may set a heading in capitals, and shows skills as chips, with no commas.
      return `${b.kind}: ${text.replaceAll(',', '').toLowerCase()}`;
    });
  const sample = (id: DesignId) =>
    said(
      orderSections(
        templateBlocks(copy.resumeTemplatesPage.roleSamples[id].join('\n')),
        designFor(id).sections,
      ),
    );
  const stored = (name: string) =>
    readFileSync(join(import.meta.dirname, '../public/templates', name));

  test.each(DESIGN_IDS)('%s, from Word, reads into the same parts', async (id) => {
    const marked = await docxWithMarks(new Uint8Array(stored(`resume-${id}.docx`)));
    const { value } = await mammoth.extractRawText({ buffer: Buffer.from(marked) });
    expect(said(templateBlocks(value))).toEqual(sample(id));
  });

  // Timeline's PDF is below: its dates sit in a rail, which can't be read well.
  test.each(DESIGN_IDS.filter((id) => id !== 'timeline'))(
    '%s, from PDF, reads into the same parts',
    async (id) => {
      const file = new File([new Uint8Array(stored(`resume-${id}.pdf`))], 'resume.pdf');
      const found = await readResumeFile(file, { readingOrder: true });
      if (typeof found === 'string') throw new Error(found);
      expect(said(templateBlocks(found.text))).toEqual(sample(id));
    },
  );
});

describe('what could not be read well is said (#912)', () => {
  const problem = (text: string) => readingProblem(templateBlocks(text));
  const prose = Array.from({ length: 30 }, (_, i) => `Did thing ${i} for the shop and the team.`);

  test('no section heading at all', () => {
    expect(problem(lines('Kim Sample', 'kim@example.com', 'Shop work', ...prose))).toBe('sections');
  });
  test('two columns read across as one', () => {
    const text = lines(
      'CONTACT Kim Sample',
      'kim@example.com Clerk',
      'SKILLS EXPERIENCE',
      'Tills Clerk, Example Shop',
      'Stock 2020 – 2024',
      'EDUCATION • Ran the till',
      'Sample College',
    );
    expect(problem(text)).toBe('sections');
    // Nothing is lost: it is all there to put right.
    expect(templateText(templateBlocks(text))).toContain('Example Shop');
  });
  test('dates in a rail beside each role, as in our Timeline PDF', async () => {
    // The rail's lines and the roles' sit at different heights, so they mix: said, not hidden.
    const stored = join(import.meta.dirname, '../public/templates/resume-timeline.pdf');
    const file = new File([new Uint8Array(readFileSync(stored))], 'resume.pdf');
    const found = await readResumeFile(file, { readingOrder: true });
    if (typeof found === 'string') throw new Error(found);
    expect(problem(found.text)).toBe('sections');
  });
  test('almost everything in one section', () => {
    expect(problem(lines('Kim Sample', 'SKILLS', 'Tills', 'EXPERIENCE', ...prose))).toBe(
      'sections',
    );
  });
  test('no name', () => {
    const text = lines(
      'CONTACT',
      'info@example.com',
      'EXPERIENCE',
      'Clerk, Example Shop',
      '2020 – 2024',
      'SKILLS',
      'Tills',
    );
    expect(problem(text)).toBe('name');
    // Written on the first line, as the page asks, it is found.
    expect(problem(`Kim Sample\n${templateText(templateBlocks(text))}`)).toBeNull();
  });
  test('a huge line is read quickly', () => {
    const start = performance.now();
    templateBlocks(`Kim Sample\nEXPERIENCE\n${'a '.repeat(100_000)}`);
    // Seconds, not a limit to beat: it took over 20 s when each letter was tried as a heading.
    expect(performance.now() - start).toBeLessThan(10_000);
  });
  test('a long career in one large section reads well, and so does an empty text', () => {
    const text = lines(
      'Kim Sample',
      'EXPERIENCE',
      'Clerk, Example Shop',
      '2020 – 2024',
      ...prose,
      'SKILLS',
      ...prose.slice(0, 5),
    );
    expect(problem(text)).toBeNull();
    expect(problem('')).toBeNull();
  });
});

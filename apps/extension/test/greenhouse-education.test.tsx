import { cleanup, render, screen } from '@testing-library/react';
import { useState } from 'react';
import Select from 'react-select';
import AsyncSelect from 'react-select/async';
import { afterEach, describe, expect, it } from 'vitest';
import { chosenText } from '../src/greenhouse/dom.ts';
import {
  fillEducation,
  monthYear,
  pickDegree,
  pickDiscipline,
  pickSchool,
  schoolSearches,
  wordsOf,
} from '../src/greenhouse/education.ts';

/** Greenhouse's 10 degrees and a few of its 72 disciplines (its job-board API, 2026-11-28). */
const DEGREES = [
  "Associate's Degree",
  "Bachelor's Degree",
  'Doctor of Medicine (M.D.)',
  'Doctor of Philosophy (Ph.D.)',
  "Engineer's Degree",
  'High School',
  'Juris Doctor (J.D.)',
  'Master of Business Administration (M.B.A.)',
  "Master's Degree",
  'Other',
];
const DISCIPLINES = [
  'Accounting',
  'Computer Science',
  'Economics',
  'Engineering',
  'Mathematics',
  'Other',
];
/** Schools as Greenhouse names them; its search matches one unbroken piece of the name. */
const SCHOOLS = [
  'University of California - Berkeley',
  'University of California - Davis',
  'University of Texas - Arlington',
  'University of Texas - Austin',
  'University of Texas - Dallas',
  'University of Texas Health Science Center - Houston',
  'Stanford University',
  'Indian Institute of Technology Bombay (IITB)',
  'Other',
];

describe('school, degree and discipline matching (#159)', () => {
  it('reads a name’s meaningful words', () => {
    expect(wordsOf('University of Texas at Dallas')).toEqual(['university', 'texas', 'dallas']);
    expect(wordsOf('Indian Institute of Technology Bombay (IITB)')).toEqual([
      'indian',
      'institute',
      'technology',
      'bombay',
    ]);
  });

  it('searches the name, then shorter word prefixes, never one word', () => {
    expect(schoolSearches('University of Texas at Dallas')).toEqual([
      'University of Texas at Dallas',
      'University of Texas',
    ]);
    expect(schoolSearches('Stanford University')).toEqual(['Stanford University']);
    // Dash-joined names are searched in their parts too.
    expect(schoolSearches('University of Wisconsin-Madison')).toContain('University of Wisconsin');
  });

  it('picks the school whose words are the résumé’s, never a near one', () => {
    const texas = SCHOOLS.filter((school) => school.includes('Texas'));
    expect(texas[pickSchool('University of Texas at Dallas', texas) ?? -1]).toBe(
      'University of Texas - Dallas',
    );
    expect(pickSchool('University of Texas', texas)).toBeNull();
    expect(SCHOOLS[pickSchool('IIT Bombay', SCHOOLS) ?? -1]).toBeUndefined();
    // A campus in brackets breaks a tie.
    expect(SCHOOLS[pickSchool('University of California (Berkeley)', SCHOOLS) ?? -1]).toBe(
      'University of California - Berkeley',
    );
    expect(SCHOOLS[pickSchool('Indian Institute of Technology, Bombay', SCHOOLS) ?? -1]).toBe(
      'Indian Institute of Technology Bombay (IITB)',
    );
  });

  it('reads a degree as résumés write it, and leaves one it can’t', () => {
    const pick = (written: string) => DEGREES[pickDegree(written, DEGREES) ?? -1] ?? null;
    expect(pick('Master of Science')).toBe("Master's Degree");
    expect(pick('M.S. in Computer Science')).toBe("Master's Degree");
    expect(pick('MTech')).toBe("Master's Degree");
    expect(pick('B.Tech')).toBe("Bachelor's Degree");
    expect(pick('Bachelor of Engineering')).toBe("Bachelor's Degree");
    expect(pick('BS')).toBe("Bachelor's Degree");
    expect(pick('PhD')).toBe('Doctor of Philosophy (Ph.D.)');
    expect(pick('MBA')).toBe('Master of Business Administration (M.B.A.)');
    expect(pick('Master of Business Administration')).toBe(
      'Master of Business Administration (M.B.A.)',
    );
    expect(pick('Doctor of Philosophy')).toBe('Doctor of Philosophy (Ph.D.)');
    expect(pick('Certificate in Data Science')).toBeNull();
    // A combined degree is two: left.
    expect(pick('BS/MS in Computer Science')).toBeNull();
    // Curly apostrophes in a board's options.
    expect(pickDegree('Master of Science', ['Bachelor’s Degree', 'Master’s Degree'])).toBe(1);
    expect(pick('')).toBeNull();
  });

  it('reads a field: the same words, a joined field’s first part, an abbreviation, else left', () => {
    const pick = (field: string) => DISCIPLINES[pickDiscipline(field, DISCIPLINES) ?? -1] ?? null;
    expect(pick('Computer Science')).toBe('Computer Science');
    expect(pick('Computer Science and Engineering')).toBe('Computer Science');
    // No clear match: left, never "Other" for a field the list may have.
    expect(pick('Underwater Basket Weaving')).toBeNull();
    expect(pick('CS')).toBe('Computer Science');
    // A part of a name is a different field: left.
    expect(pick('Biomedical Engineering')).toBeNull();
    expect(pick('Applied Mathematics')).toBeNull();
    // Only when every joined part is a field of its own.
    expect(
      ['Computer Engineering', 'Computer Science'][
        pickDiscipline('Electrical and Computer Engineering', [
          'Computer Engineering',
          'Computer Science',
        ]) ?? -1
      ] ?? null,
    ).toBeNull();
    expect(pickDiscipline(undefined, DISCIPLINES)).toBeNull();
  });
});

const MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

/** A year box, as Greenhouse's (a number input whose value React keeps). */
function YearBox({ id }: { id: string }) {
  const [value, setValue] = useState('');
  return <input id={id} type="number" value={value} onChange={(e) => setValue(e.target.value)} />;
}

/** Greenhouse's education section: rows of School (searched), Degree, Discipline; Add another. */
function Education({
  filledSchool,
  delayMs = 0,
  canAdd = true,
  withDates = false,
}: {
  filledSchool?: string;
  delayMs?: number;
  /** Each row's start and end, a month chosen and a year typed (Anduril's form). */
  withDates?: boolean;
  /** The education section offers "Add another" (the employment section always does). */
  canAdd?: boolean;
}) {
  const [jobs, setJobs] = useState(1);
  const [rows, setRows] = useState(1);
  const asOption = (o: string) => ({ value: o, label: o });
  const search = async (term: string) => {
    if (delayMs) await new Promise((resolve) => setTimeout(resolve, delayMs));
    return SCHOOLS.filter((s) => s.toLowerCase().includes(term.toLowerCase())).map(asOption);
  };
  return (
    <form>
      {Array.from({ length: rows }, (_, row) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: rows are only ever added, in order.
        <fieldset key={row}>
          <label htmlFor={`school--${row}`}>School</label>
          <AsyncSelect
            inputId={`school--${row}`}
            instanceId={`school--${row}`}
            classNamePrefix="select"
            loadOptions={search}
            {...(row === 0 && filledSchool ? { defaultValue: asOption(filledSchool) } : {})}
          />
          <label htmlFor={`degree--${row}`}>Degree</label>
          <Select
            inputId={`degree--${row}`}
            instanceId={`degree--${row}`}
            classNamePrefix="select"
            options={DEGREES.map(asOption)}
          />
          <label htmlFor={`discipline--${row}`}>Discipline</label>
          <Select
            inputId={`discipline--${row}`}
            instanceId={`discipline--${row}`}
            classNamePrefix="select"
            options={DISCIPLINES.map(asOption)}
          />
          {withDates
            ? (['start', 'end'] as const).map((which) => (
                <div key={which}>
                  <label htmlFor={`${which}-month--${row}`}>{which} month</label>
                  <Select
                    inputId={`${which}-month--${row}`}
                    instanceId={`${which}-month--${row}`}
                    classNamePrefix="select"
                    options={MONTH_NAMES.map(asOption)}
                  />
                  <label htmlFor={`${which}-year--${row}`}>{which} year</label>
                  <YearBox id={`${which}-year--${row}`} />
                </div>
              ))
            : null}
        </fieldset>
      ))}
      {canAdd ? (
        <button type="button" onClick={() => setRows((n) => n + 1)}>
          Add another
        </button>
      ) : null}
      <section>
        {Array.from({ length: jobs }, (_, job) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: rows are only ever added, in order.
          <input key={job} id={`company-name--${job}`} aria-label="Company name" />
        ))}
        <button type="button" onClick={() => setJobs((n) => n + 1)}>
          Add another
        </button>
      </section>
    </form>
  );
}

afterEach(cleanup);

describe('filling the education rows (#159)', () => {
  const LOADED_MS = 3000;
  const shown = (id: string) => chosenText(document.getElementById(id) as HTMLInputElement);

  it('fills a row per entry, adding rows, choosing Other for a school the list doesn’t have', async () => {
    render(<Education />);
    const filled = await fillEducation(
      document,
      [
        {
          school: 'University of Texas at Dallas',
          degree: 'Master of Science',
          field: 'Computer Science',
        },
        {
          school: 'Osmania University',
          degree: 'B.Tech',
          field: 'Computer Science and Engineering',
        },
      ],
      LOADED_MS,
    );
    expect(shown('school--0')).toBe('University of Texas - Dallas');
    expect(shown('degree--0')).toBe("Master's Degree");
    expect(shown('discipline--0')).toBe('Computer Science');
    expect(shown('school--1')).toBe('Other');
    expect(shown('degree--1')).toBe("Bachelor's Degree");
    expect(shown('discipline--1')).toBe('Computer Science');
    expect(filled).toHaveLength(6);
  }, 30_000);

  it('keeps a row the person filled, and leaves a degree it can’t read', async () => {
    render(<Education filledSchool="Stanford University" />);
    await fillEducation(
      document,
      [{ school: 'University of Texas at Dallas', degree: 'Certificate', field: 'Mathematics' }],
      LOADED_MS,
    );
    expect(shown('school--0')).toBe('Stanford University');
    expect(screen.queryByText("Master's Degree")).toBeNull();
    expect(shown('degree--0')).toBe('');
  }, 30_000);

  it('never chooses Other when a search is slower than the wait, or two schools fit', async () => {
    render(<Education delayMs={800} />);
    await fillEducation(document, [{ school: 'Osmania University' }], 300);
    expect(shown('school--0')).toBe('');
    cleanup();
    render(<Education />);
    // "University of Texas" alone fits Arlington, Austin and Dallas as well: left.
    await fillEducation(document, [{ school: 'University of Texas' }], LOADED_MS);
    expect(shown('school--0')).toBe('');
  }, 30_000);

  it('does nothing on a form with no education section', async () => {
    render(<form />);
    expect(await fillEducation(document, [{ school: 'Stanford University' }], LOADED_MS)).toEqual(
      [],
    );
  });

  it('leaves a school the list has under another name, never Other (review round 2)', async () => {
    render(<Education />);
    // Greenhouse answers with options, none of them this name: left for the person.
    await fillEducation(
      document,
      [{ school: 'Stanford University School of Engineering' }],
      LOADED_MS,
    );
    expect(shown('school--0')).toBe('');
  }, 30_000);

  it('places each entry in the next empty row, never twice, never in employment', async () => {
    render(<Education filledSchool="Stanford University" />);
    await fillEducation(
      document,
      [
        { school: 'Stanford University', degree: 'MS' },
        { school: 'University of Texas at Dallas', degree: 'BS' },
      ],
      LOADED_MS,
    );
    // The person's Stanford row is kept and not repeated; UT Dallas goes in the next row.
    expect(shown('school--0')).toBe('Stanford University');
    expect(shown('school--1')).toBe('University of Texas - Dallas');
    expect(document.getElementById('school--2')).toBeNull();
    cleanup();
    render(<Education canAdd={false} />);
    await fillEducation(
      document,
      [{ school: 'University of Texas at Dallas' }, { school: 'Stanford University' }],
      LOADED_MS,
    );
    // No education "Add another": the second entry waits; employment's button is never clicked.
    expect(document.getElementById('school--1')).toBeNull();
    expect(document.getElementById('company-name--1')).toBeNull();
  }, 30_000);

  it('leaves a nickname the list has spelled out, never Other (review round 3)', async () => {
    render(<Education />);
    // "Dallas" finds "University of Texas - Dallas": the list may have it, so the person chooses.
    await fillEducation(document, [{ school: 'UT Dallas' }], LOADED_MS);
    expect(shown('school--0')).toBe('');
  }, 30_000);

  it('keeps rows the person started, and numbers later rows in the report', async () => {
    render(<Education />);
    // The person chose a Degree in row 0 only: that row is theirs.
    const degree0 = document.getElementById('degree--0') as HTMLInputElement;
    const { choose } = await import('../src/greenhouse/dom.ts');
    await choose(degree0, (options) => options.indexOf("Master's Degree"), LOADED_MS);
    const filled = await fillEducation(
      document,
      [{ school: 'University of Texas at Dallas', degree: 'BS' }],
      LOADED_MS,
    );
    expect(shown('school--0')).toBe('');
    expect(shown('degree--0')).toBe("Master's Degree");
    expect(shown('school--1')).toBe('University of Texas - Dallas');
    expect(filled).toContain('School 2');
  }, 30_000);
});

describe('education dates (live forms, 2026-11-29)', () => {
  it('reads a résumé date as a month and a year, or a year alone, or nothing', () => {
    expect(monthYear('Aug 2018')).toEqual({ month: 8, year: 2018 });
    expect(monthYear('August, 2018')).toEqual({ month: 8, year: 2018 });
    expect(monthYear('Sept. 2019')).toEqual({ month: 9, year: 2019 });
    expect(monthYear('Expected May 2025')).toEqual({ month: 5, year: 2025 });
    expect(monthYear('05/2019')).toEqual({ month: 5, year: 2019 });
    expect(monthYear('2019-05')).toEqual({ month: 5, year: 2019 });
    expect(monthYear('2019')).toEqual({ year: 2019 });
    expect(monthYear('Present')).toEqual({});
    expect(monthYear('Spring 2020')).toEqual({});
    expect(monthYear('13/2019')).toEqual({});
    expect(monthYear(undefined)).toEqual({});
  });

  it("fills a row's start and end where the form asks, a year alone only in the year", async () => {
    render(<Education withDates />);
    const filled = await fillEducation(
      document,
      [
        {
          school: 'University of Texas at Dallas',
          degree: 'Master of Science',
          field: 'Computer Science',
          start: 'Aug 2016',
          end: '2018',
        },
      ],
      3000,
    );
    const shown = (id: string) => chosenText(document.getElementById(id) as HTMLInputElement);
    const typed = (id: string) => (document.getElementById(id) as HTMLInputElement).value;
    expect(shown('start-month--0')).toBe('August');
    expect(typed('start-year--0')).toBe('2016');
    expect(shown('end-month--0')).toBe('');
    expect(typed('end-year--0')).toBe('2018');
    expect(filled).toEqual([
      'School',
      'Degree',
      'Discipline',
      'Start date month',
      'Start date year',
      'End date year',
    ]);
  }, 30_000);
});

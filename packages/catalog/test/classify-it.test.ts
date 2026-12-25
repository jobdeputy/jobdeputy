import { describe, expect, it } from 'vitest';
import { createClassifier } from '../src/classify/classify.js';
import { FIELD_PACKS } from '../src/classify/packs/index.js';
import { IT_FAMILIES, itPack } from '../src/classify/packs/it.js';
import {
  type ItFacts,
  MAX_DESCRIPTION,
  readItFacts,
  readSponsorship,
  type Sponsorship,
} from '../src/classify/packs/it-facts.js';
import {
  FAMILY_CASES,
  IT_KNOWN_LIMITS,
  IT_TITLE_CASES,
  LEVEL_CASES,
  NEGATIVE_CASES,
  type TitleCase,
} from './classify-it-cases.js';

// The real title table: the pack is written against what the open lists hold.
const classify = createClassifier({ packs: FIELD_PACKS });

const check = (one: TitleCase) => {
  const got = classify({ title: one.title, ...one.more });
  expect(got.field, `${one.title}: ${one.why ?? ''}`).toBe(one.field);
  if (one.field === 'it') {
    expect(got.family, one.title).toBe(one.family);
    expect(got.occ.confidence, one.title).toBeGreaterThan(0);
  } else {
    expect(got.family, one.title).toBeUndefined();
  }
  if (one.level !== undefined) expect(got.level, one.title).toBe(one.level ?? undefined);
  if (one.grade !== undefined) expect(got.grade, one.title).toBe(one.grade);
};

describe('the IT field pack (#377)', () => {
  it('is registered, and the classifier accepts it as the core checks a pack', () => {
    expect(FIELD_PACKS).toContain(itPack);
    expect(itPack.id).toBe('it');
    expect(() => createClassifier({ packs: [itPack] })).not.toThrow();
    expect(new Set(itPack.families)).toEqual(new Set(IT_FAMILIES));
  });

  it.each(IT_TITLE_CASES.map((one) => [one.title, one] as const))('%s', (_, one) => check(one));

  it.fails.each(IT_KNOWN_LIMITS.map((one) => [one.title, one] as const))(
    'a known limit: %s',
    (_, one) => check(one),
  );

  it('gives an architect who leads the architect’s codes, not a developer’s (#398)', () => {
    for (const title of [
      'Salesforce Technical Architect Lead',
      'Lead Salesforce Technical Architect',
    ]) {
      expect(classify({ title }).occ, title).toMatchObject({ onet: '15-1299.08', isco: '2511' });
    }
    expect(classify({ title: 'Salesforce Technical Lead' }).occ).toMatchObject({
      onet: '15-1252.00',
    });
  });

  it('has titles for every family it claims, and IT words in other fields’ titles', () => {
    const families = new Set(FAMILY_CASES.map((one) => one.family));
    for (const family of IT_FAMILIES) expect(families, family).toContain(family);
    expect(NEGATIVE_CASES.length).toBeGreaterThan(50);
  });

  it('has a title for each of the sector’s level words', () => {
    // "Staff", "Staff+" and "Senior Staff" before each role are one word each: their titles are the
    // level cases' staff rows.
    const own = (itPack.levels ?? []).filter(({ phrase }) => !/^(senior )?staff\+? /i.test(phrase));
    expect(own.length).toBeLessThan((itPack.levels ?? []).length);
    for (const { phrase } of own) {
      const words = phrase.toLowerCase();
      const titled = [...LEVEL_CASES, ...IT_TITLE_CASES].some((one) =>
        one.title
          .toLowerCase()
          .replace(/[-\s()]+/g, ' ')
          .includes(words.replace(/[-\s]+/g, ' ')),
      );
      expect(titled, phrase).toBe(true);
    }
  });

  it('reads "Staff" that starts an IT title as a level before any role (#892)', () => {
    // Real titles from dev's US snapshot that had no level: their specialty is on no list.
    for (const title of [
      'Staff Spacecraft Platform Engineer',
      'Staff C++ Software Engineer',
      'Staff TDI Site Reliability Engineer, Okta Federal',
      'Staff Quantitative User Researcher',
      'Staff IT Program Manager',
    ]) {
      expect(classify({ title }), title).toMatchObject({ field: 'it', level: 'lead' });
    }
    expect(classify({ title: 'Senior Staff Spacecraft Platform Engineer' }).level).toBe(
      'principal',
    );
    // Not at the start, or with no role after it.
    expect(classify({ title: 'IT Support Staff' }).level).toBeUndefined();
    expect(classify({ title: 'Member of Technical Staff' }).level).toBeUndefined();
    // The lists still decide first, and a higher word still wins.
    expect(classify({ title: 'Senior Staff Software Engineer' }).level).toBe('principal');
    expect(classify({ title: 'Staff Engineering Manager' }).level).toBe('manager');
  });

  it('reads "Senior/Staff" as the higher of two levels, not as "Senior Staff" (#1169)', () => {
    for (const title of [
      'Senior/Staff Software Engineer - Rendering API',
      'Senior / Staff Technical Program Manager',
      'Senior/Staff Threat Intelligence Analyst',
      'Sr./Staff Machine Learning Engineer',
      'Senior/Staff+ Software Engineer',
      'Staff / Senior Machine Learning Engineer, Reinforcement Learning',
      'Staff/Sr. Data Engineer',
      'Senior or Staff Product Designer, Design Systems',
    ]) {
      expect(classify({ title }), title).toMatchObject({ field: 'it', level: 'lead' });
    }
    for (const title of [
      'Senior Staff Software Engineer',
      'Staff/Senior Staff Software Engineer, Agent Infrastructure',
      'Staff/Sr. Staff Machine Learning Engineer',
      'Senior Staff / Principal Machine Learning Scientist',
      'Staff/Principal Platform Engineer',
    ]) {
      expect(classify({ title }).level, title).toBe('principal');
    }
  });

  it('reads "Staff" in a part of its own after the role, as before it (#1178)', () => {
    for (const [title, level] of [
      ['Software Engineer - Staff', 'lead'],
      ['Software Engineer (Staff)', 'lead'],
      ['Software Engineer — Senior/Staff', 'lead'],
      ['Software Engineer — Senior/Staff (NYC)', 'lead'],
      ['Data Engineer, Senior Staff', 'principal'],
      ['Software Engineer - Staff Portal', undefined],
      ['Member of Technical Staff', undefined],
      ['IT Support - Staff', undefined],
      ['Network Administrator (Staff)', undefined],
      ['Data Center Technician - Staff', undefined],
      ['Spacecraft Platform Software Engineer - Staff', 'lead'],
      ['Staff Front- and Back-End Engineer', 'lead'],
      ['Engineering Manager - Staff', 'manager'],
    ] as const) {
      expect(classify({ title }).level, title).toBe(level);
    }
  });

  it('reads who runs software’s build engineers as IT (#1180)', () => {
    for (const title of [
      'Engineering Manager, Build Engineering - CI/CD',
      'Engineering Manager, Build Engineering (Android)',
    ]) {
      expect(classify({ title }), title).toMatchObject({ field: 'it', level: 'manager' });
    }
  });

  it('leaves who runs a team to the managers’ rule (#1188)', () => {
    for (const title of ['Payments Engineering Manager', 'Identity Engineering Manager']) {
      const got = classify({ title });
      expect(got, title).toMatchObject({ field: 'it', family: 'software', level: 'manager' });
      expect(got.occ.onet, title).toBe('11-3021.00');
    }
  });

  it('joins a team to a staff engineer as to an engineer (#1186)', () => {
    for (const [title, family, level] of [
      ['Staff Engineer - Backend', 'software', 'lead'],
      ['Staff Engineer (Fullstack)', 'software', 'lead'],
      ['Senior Staff Engineer, Android', 'software', 'principal'],
      ['Staff Engineer, Data Platform', 'data', 'lead'],
      ['Staff / Sr. Staff Engineer, Data Engineering', 'data', 'principal'],
      ['Sr. Staff Engineer - DevOps', 'cloud', 'principal'],
      ['Staff Engineer, Offensive Security', 'security', 'lead'],
    ] as const) {
      expect(classify({ title }), title).toMatchObject({ field: 'it', family, level });
    }
    for (const title of [
      'Staff Engineer',
      'Senior Staff Engineer',
      'Staff Engineer, Radar Systems',
      'Staff Engineer, Battery Test and Validation',
      'Staff Engineer - Mechanical',
      'Staff Nurse, Data Platform',
      'Staff Architect, Data Center',
    ]) {
      expect(classify({ title }).field, title).toBe('unclassified');
    }
    // Beside a grade, a heading or for a developer: as before.
    expect(classify({ title: 'Staff Engineer - Vice President' }).level).toBe('senior');
    for (const title of [
      'Staff Engineering - Manager',
      'Staff Engineer / DBA',
      'Staff Developer, Payments',
    ]) {
      expect(classify({ title }).field, title).toBe('it');
    }
  });

  it('reads the roles of any field last, so the other rules keep their codes (#1192)', () => {
    for (const [title, family, onet] of [
      ['Senior Data Integration Engineer', 'data', '15-1243.00'],
      ['ETL Data Integration Engineer', 'data', '15-1243.00'],
      ['Autonomy Engineer - Deep Learning', 'data', '15-2051.00'],
      ['Integration Architect - Oracle', 'software', '15-1299.08'],
      ['Senior Workday Integration Architect', 'software', '15-1299.08'],
      ['Embedded Systems Engineer - Linux', 'software', '15-1252.00'],
      ['Trading Systems Engineer - Linux', 'software', '15-1252.00'],
      ['Desktop Systems Engineer, Linux', 'it-support', '15-1244.00'],
      ['Blockchain Platform Developer', 'software', '15-1299.07'],
      ['WordPress Platform Developer', 'software', '15-1254.00'],
    ] as const) {
      const got = classify({ title });
      expect([got.family, got.occ.onet], title).toEqual([family, onet]);
    }
  });

  it('keeps the code of a web or a blockchain developer whose language follows (#1184)', () => {
    expect(classify({ title: 'Web Developer - JavaScript' }).occ.onet).toBe('15-1254.00');
    expect(classify({ title: 'Blockchain Developer - Golang' }).occ.onet).toBe('15-1299.07');
    expect(classify({ title: 'Market Access Developer - C++' }).occ.onet).toBe('15-1252.00');
  });

  it('keeps the managers of software teams whose names are near those trades (#1182)', () => {
    for (const title of [
      'Engineering Manager, Brand Safety & Verification',
      'Engineering Manager, Launch & Sandboxes',
      'Engineering Manager, SSCS: Supply Chain',
      'Engineering Manager - Finance & Supply Chain Engineering',
      'Engineering Manager, Cloud Cost Engineering',
      'Engineering Manager, Bare Metal',
      'Engineering Manager, Supplier Experience',
      'Engineering Manager, Event Sourcing',
      'Engineering Manager, Linux Kernel Sustaining',
      'Engineering Manager, UI Component Engineering',
      'Engineering Manager, AI Systems Safety',
      'Engineering Manager, Fleet Engineering',
    ]) {
      expect(classify({ title }), title).toMatchObject({ field: 'it', level: 'manager' });
    }
  });

  it('reads a bank’s vice president after a role as a grade, not an executive (#1178)', () => {
    for (const [title, level] of [
      ['Data Engineer - Vice President', 'senior'],
      ['Application Security Architect- Vice President', 'senior'],
      ['Data Engineer - SVP', 'senior'],
      ['Data Engineer - Executive Vice President', 'senior'],
      ['Lead Data Engineer - Vice President', 'lead'],
      ['Data Engineer - Assistant Vice President', undefined],
      ['Senior Cloud Platform Engineer - Vice President', 'senior'],
      ['Product Manager - Assistant Vice President / Vice President', undefined],
      ['Engineering Manager - Assistant Vice President / Vice President', 'manager'],
      ['Data Engineer - Associate / Vice President', undefined],
      ['Managing Consultant, Cyber Security - Vice President', 'senior'],
      ['Vice President, Software Engineering', 'executive'],
      ['Software Engineering, Payments - Vice President', 'executive'],
      ['General Manager, Software - Vice President', 'executive'],
      ['Head of Software Engineering - Vice President', 'executive'],
      ['Software Engineering Senior Vice President', 'executive'],
    ] as const) {
      expect(classify({ title }).level, title).toBe(level);
    }
  });

  it('reads the sector’s level words only for IT’s jobs', () => {
    expect(classify({ title: 'Staff Nurse' }).level).toBeUndefined();
    expect(classify({ title: 'Staff Accountant' }).level).toBeUndefined();
  });

  it('reads a source’s department only when the title says nothing', () => {
    expect(
      classify({ title: 'Wizard of Light Bulb Moments', hints: ['Data Science'] }),
    ).toMatchObject({ field: 'it', family: 'data', occ: { method: 'hint' } });
    expect(
      classify({ title: 'Wizard of Light Bulb Moments', hints: ['Information Technology'] }),
    ).toMatchObject({ field: 'it', family: 'it-support' });
    // "Engineering" holds plant and hardware engineers too: it says nothing of IT.
    expect(classify({ title: 'Wizard of Light Bulb Moments', hints: ['Engineering'] }).field).toBe(
      'unclassified',
    );
    // A title that names another field's role keeps it, whatever the department.
    expect(classify({ title: 'Account Executive', hints: ['Software Engineering'] }).field).toBe(
      'unclassified',
    );
  });

  it('gives the occupation code with the family, when the tables have one', () => {
    expect(classify({ title: 'Software Engineer' }).occ).toMatchObject({
      onet: '15-1252.00',
      method: 'rule',
    });
    expect(classify({ title: 'Penetration Tester' }).occ.onet).toBe('15-1299.04');
    expect(classify({ title: 'Member of Technical Staff' }).occ).toMatchObject({
      onet: '15-1252.00',
      isco: '2512',
      method: 'exact',
    });
  });

  it('gives a solutions architect the architect codes, and keeps a blockchain one’s (#565)', () => {
    for (const title of ['Solutions Architect', 'Professional Services Architect']) {
      expect(classify({ title }).occ, title).toMatchObject({ onet: '15-1299.08', isco: '2511' });
    }
    expect(classify({ title: 'AWS Solutions Architect' }).occ.onet).toBe('15-1299.08');
    expect(classify({ title: 'Professional Services Engineer' }).occ.onet).toBe('15-1252.00');
    expect(classify({ title: 'Blockchain Solutions Architect' }).occ.onet).toBe('15-1299.07');
  });
});

describe('the IT facts read from a description (#377)', () => {
  const facts = (text: string) => readItFacts(text);

  it.each<[string, string, Partial<ItFacts>]>([
    [
      'languages and tools, as written',
      'You know Java, TypeScript and Node.js; React/Redux; AWS (Lambda) and Kubernetes. C++ or C# a plus.',
      { skills: ['Java', 'TypeScript', 'C++', 'C#', 'React', 'Node.js', 'AWS', 'Kubernetes'] },
    ],
    [
      'one skill inside another is not read',
      'JavaScript and ASP.NET MVC; a good go-getter who can swift-ly spark ideas',
      { skills: ['JavaScript', '.NET'] },
    ],
    [
      'the spellings of one skill are one',
      'Golang, Postgres and PostgreSQL, reactjs, k8s, Power BI',
      { skills: ['Go', 'React', 'PostgreSQL', 'Power BI', 'Kubernetes'] },
    ],
    ['nothing', 'A friendly team in a sunny office.', { skills: [] }],
    [
      'a product’s name that is also plain English is read only as the product writes it',
      'You react quickly, know rust prevention, the airflow of a room and the sap of a tree; ASAP.',
      { skills: [] },
    ],
    [
      'nor a person or a place',
      'Report to Sarah Jenkins in our Cypress, TX office; Franz Kafka is a favourite author.',
      { skills: [] },
    ],
    [
      'nor an owner’s name (#1059)',
      'FanDuel Group is a subsidiary of Flutter Entertainment. Work with teams across Flutter.',
      { skills: [] },
    ],
    [
      'the framework beside that name',
      'Build with the Flutter SDK. FanDuel Group is a subsidiary of Flutter Entertainment.',
      { skills: ['Flutter'] },
    ],
    ['the framework', 'You have shipped Flutter apps.', { skills: ['Flutter'] }],
    [
      'the same names as the products write them',
      'React, Rust, Apache Spark, Cypress and Playwright; Airflow and dbt; Jenkins, SAP, Kafka.',
      {
        skills: ['Rust', 'React', 'Kafka', 'Spark', 'Airflow', 'dbt', 'Jenkins', 'Cypress'].concat([
          'Playwright',
          'SAP',
        ]),
      },
    ],
  ])('skills: %s', (_, text, want) => {
    expect(facts(text)).toEqual({ skills: [], ...want });
  });

  it.each<[string, Sponsorship | undefined]>([
    ['We are unable to sponsor visas for this role.', 'not_offered'],
    ['This role does not offer visa sponsorship.', 'not_offered'],
    ['Visa sponsorship is not available.', 'not_offered'],
    ['Candidates must be authorized to work in the US without sponsorship.', 'not_offered'],
    ["We can't sponsor H-1B visas.", 'not_offered'],
    ['Sponsorship: No. You must have the right to work in the UK.', 'not_offered'],
    ['We will sponsor a Skilled Worker visa for the right candidate.', 'offered'],
    ['We offer visa sponsorship and relocation.', 'offered'],
    ['H-1B sponsorship is available.', 'offered'],
    // Said of something else, or not said.
    ['Visa sponsorship: not offered.', 'not_offered'],
    [
      'Applicants who will require sponsorship now or in the future are not eligible for this role.',
      'not_offered',
    ],
    ['We sponsor visas.', 'offered'],
    ['Candidates requiring visa sponsorship will not be considered.', 'not_offered'],
    ['Sponsorship is not something we can offer for this position.', 'not_offered'],
    // A "no" or "not" that refuses nothing.
    ['We consider all applicants whether or not they need a visa; we can sponsor.', 'offered'],
    ['Not only do we sponsor visas, we pay for relocation.', 'offered'],
    ['Visa? No problem: sponsorship is available.', 'offered'],
    ['No cap on growth. Visa sponsorship offered.', 'offered'],
    ['No issue with visas: we will sponsor.', 'offered'],
    ['We sponsor hackathons and meetups.', undefined],
    ['Relocation support for the right candidate.', undefined],
    // #417: the role needs someone already allowed to work there.
    ['You must be authorized to work in the United States.', 'not_offered'],
    ['Applicants must be legally authorized to work in India.', 'not_offered'],
    ['You must have the right to work in the UK.', 'not_offered'],
    ['Must hold valid work authorization for the US.', 'not_offered'],
    ['You must be a US citizen.', 'not_offered'],
    ['Candidates must be a permanent resident.', 'not_offered'],
    ['US citizens and green card holders only.', 'not_offered'],
    ['This role requires US citizenship.', 'not_offered'],
    // Said of something else.
    ['You must be a good corporate citizen and care about the team.', undefined],
    ['We welcome citizens of every country; we sponsor visas.', 'offered'],
    ['Visa: you will travel to client sites.', undefined],
  ])('sponsorship: %s', (text, want) => {
    expect(facts(text).sponsorship).toBe(want);
    // #399: the sponsorship-only reader says the same.
    expect(readSponsorship(text)).toBe(want);
  });

  it.each<[string, string[] | undefined]>([
    ['Active TS/SCI with polygraph required.', ['TS/SCI', 'Polygraph']],
    ['Must hold a Top Secret clearance.', ['Top Secret']],
    ['An active Secret clearance is required.', ['Secret']],
    ['Ability to obtain a Public Trust clearance.', ['Public Trust']],
    ['A Public Trust position.', ['Public Trust']],
    ['Our top secret recipe for earning public trust.', undefined],
    ['SC clearance required; DV cleared preferred.', ['DV', 'SC']],
    ['BPSS on start.', ['BPSS']],
    ['Keep our secrets safe: a password manager.', undefined],
  ])('clearances: %s', (text, want) => {
    expect(facts(text).clearances).toEqual(want);
  });

  it('reads only the start of a very long text', () => {
    const long = `${'a '.repeat(MAX_DESCRIPTION)} Kubernetes`;
    expect(facts(long).skills).toEqual([]);
  });
});

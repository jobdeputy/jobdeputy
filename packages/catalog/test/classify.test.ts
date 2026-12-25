import { describe, expect, it } from 'vitest';
import { buildTitleTable } from '../src/classify/build-table.js';
import {
  CLASSIFIER_VERSION,
  type ClassifyInput,
  createClassifier,
} from '../src/classify/classify.js';
import type { FieldPack } from '../src/classify/pack.js';
import { loadTitleTable } from '../src/classify/table.js';

const lines = (...rows: string[]) => rows.map((row) => row.replaceAll(' | ', '\t')).join('\n');

/** A small table: the steps are tested on it, not on what the open lists happen to hold. */
const table = loadTitleTable(
  buildTitleTable(
    {
      onet: lines(
        '15-1252.00 | r | Software Developer',
        '15-1252.00 | a3 | Software Engineer',
        '15-1254.00 | a2 | Web Developer',
        '15-2051.00 | r | Data Scientist',
        '41-3091.00 | r | Account Executive',
        '13-1071.00 | r | Recruiter',
        '29-1141.00 | r | Registered Nurse',
        // Three occupations share the bare word; the likeliest is not the field's.
        '17-2141.00 | a4 | Engineer',
        '15-1252.00 | a2 | Engineer',
        '13-1111.00 | a3 | Analyst',
        '15-1211.00 | a1 | Analyst',
        '33-9032.00 | r | Security',
        '43-6011.00 | r | Executive Assistant',
      ),
      ukSoc: lines('2134 | p | Software developer', '9252 | p | Warehouse operative'),
      esco: lines('2512 | p | software developer', '2513 | p | web developer'),
    },
    'test',
  ),
);

const IT: FieldPack = {
  id: 'it',
  families: ['software', 'data', 'cloud'],
  spellings: { swe: 'software engineer' },
  rules: [
    { family: 'cloud', phrase: 'DevOps', isco: '2519' },
    { family: 'data', phrase: 'machine learning', onet: '15-2051.00' },
    { family: 'software', all: ['backend'], none: ['recruiter'] },
  ],
  aliases: { 'Member of Technical Staff': { family: 'software', onet: '15-1252.00' } },
  occupations: {
    onet: {
      '15-1252.00': 'software',
      '15-1254.00': 'software',
      '15-2051.00': 'data',
      '15-1211.00': 'data',
    },
    isco: { '2512': 'software', '2513': 'software', '2134': 'software' },
  },
  hints: [
    { phrase: 'Engineering', family: 'software' },
    { phrase: 'Data', family: 'data' },
  ],
  levels: [
    { phrase: 'Member of Technical Staff' },
    { phrase: 'SWE-2', level: 'mid', grade: true },
    { phrase: 'Staff', level: 'lead' },
  ],
};

const classify = createClassifier({ packs: [IT], table });
const of = (title: string, more: Partial<ClassifyInput> = {}) => classify({ title, ...more });

describe('classifying a job in code (#376)', () => {
  it('step 2: a field pack’s own rule decides first, with its code or the table’s', () => {
    expect(of('DevOps Engineer')).toEqual({
      field: 'it',
      family: 'cloud',
      occ: { isco: '2519', method: 'rule', confidence: 0.9 },
      classifierVersion: CLASSIFIER_VERSION,
    });
    expect(of('Machine Learning Engineer').occ).toMatchObject({
      onet: '15-2051.00',
      method: 'rule',
    });
    // No code of its own: the table's for this title, as it is the pack's.
    expect(of('Backend Software Engineer')).toMatchObject({
      family: 'software',
      occ: { onet: '15-1252.00', method: 'rule' },
    });
    expect(of('Backend Recruiter')).toMatchObject({ field: 'unclassified' });
  });

  it('step 3: an exact match, in a pack’s own names and then in the tables', () => {
    expect(of('Member of Technical Staff')).toMatchObject({
      field: 'it',
      family: 'software',
      occ: { onet: '15-1252.00', method: 'exact', confidence: 0.95 },
    });
    expect(of('Senior Software Developer (Remote)')).toEqual({
      field: 'it',
      family: 'software',
      // Two ISCO-08 codes for the title; the UK index's comes first.
      occ: { onet: '15-1252.00', isco: '2134', method: 'exact', confidence: 0.9 },
      level: 'senior',
      workplace: 'remote',
      classifierVersion: CLASSIFIER_VERSION,
    });
    // A pack's own spelling is read before the title is looked up.
    expect(of('SWE').occ).toMatchObject({ onet: '15-1252.00', method: 'exact' });
    // However the pack wrote it.
    const upper = createClassifier({
      packs: [{ ...IT, spellings: { SDE: 'software developer' } }],
      table,
    });
    expect(upper({ title: 'SDE' }).occ.method).toBe('exact');
  });

  it('keeps the code of a job that is no pack’s, as unclassified', () => {
    expect(of('Registered Nurse - ICU')).toEqual({
      field: 'unclassified',
      occ: { onet: '29-1141.00', method: 'exact', confidence: 0.9 },
      classifierVersion: CLASSIFIER_VERSION,
    });
    // A UK title, by its ISCO-08 code alone.
    expect(of('Warehouse Operative').occ).toEqual({
      isco: '9252',
      method: 'exact',
      confidence: 0.9,
    });
  });

  it('takes the first part of the title that is a known title as the role', () => {
    expect(of('Account Executive, Software Developer Tools')).toMatchObject({
      field: 'unclassified',
      occ: { onet: '41-3091.00' },
    });
    // A later part, when the first says nothing: a little less sure.
    expect(of('Payments - Web Developer').occ).toMatchObject({
      onet: '15-1254.00',
      method: 'exact',
      confidence: 0.81,
    });
  });

  it('asks the first part for its closest title before a later part is asked anything', () => {
    // "Security" is a guard's title in the tables, and here the team.
    expect(of('Founding Account Executive, Security').occ).toMatchObject({
      onet: '41-3091.00',
      method: 'close',
    });
    // A later part of one word is not looked up alone, also when the first says nothing.
    expect(of('Wizard of Light Bulb Moments, Security').occ.method).toBe('none');
    // A close title that is no pack's gives way to a pack's rule in a later part.
    expect(of('Founding Engineer, Machine Learning')).toMatchObject({
      field: 'it',
      family: 'data',
      occ: { onet: '15-2051.00', method: 'rule', confidence: 0.81 },
    });
    // Or to a later title of several words with the pack's code.
    expect(of('Founding Team Member - Software Engineer')).toMatchObject({
      field: 'it',
      family: 'software',
      occ: { onet: '15-1252.00', method: 'exact', confidence: 0.81 },
    });
    // A pack's own rule may still read it.
    expect(of('Wizard of Light Bulb Moments - DevOps')).toMatchObject({
      family: 'cloud',
      occ: { method: 'rule', confidence: 0.81 },
    });
  });

  it('lets a first part of one word give way to a later known title of several', () => {
    expect(of('Security - Software Developer').occ).toMatchObject({
      onet: '15-1252.00',
      method: 'exact',
      confidence: 0.81,
    });
    // Nor does the team's own table entry win over a later part close to a pack's title.
    expect(of('Security - Realtime Software Engineer')).toMatchObject({
      field: 'it',
      occ: { method: 'close' },
    });
    // A department and a role of one word are one title.
    const real = createClassifier({});
    expect(real({ title: 'Security - Analyst' }).occ).toMatchObject({
      onet: '15-1212.00',
      method: 'exact',
    });
    expect(real({ title: 'Engineering - Supervisor' }).occ).toMatchObject({
      onet: '11-9041.00',
      confidence: 0.9,
    });
    // Whatever the later word, when the two are a title the tables know.
    expect(real({ title: 'Security - Tester' }).occ).toMatchObject({
      onet: '15-1299.04',
      confidence: 0.9,
    });
    // A team's name alone is a guess.
    expect(real({ title: 'Engineering - Security' }).occ.confidence).toBe(0.45);
    expect(real({ title: 'Security Intern' }).occ.confidence).toBe(0.45);
    // After the job's own state the later word is the role.
    expect(
      real({ title: 'PA - Pharmacist', locations: [{ city: 'Pittsburgh', region: 'PA' }] }).occ,
    ).toMatchObject({ onet: '29-1051.00' });
    // A code that is a team's name with the word after it stays: an IT director in Italy.
    const rome = { locations: [{ city: 'Rome', country: 'IT' }] };
    expect(real({ title: 'IT - Director', ...rome })).toEqual(real({ title: 'IT - Director' }));
    expect(real({ title: 'IT - Software Engineer', ...rome }).occ).toMatchObject({
      onet: '15-1252.00',
      confidence: 0.9,
    });
    // Not when more follows, and not a code the tables do not compare.
    expect(real({ title: 'IT - Director, Sales', ...rome })).toEqual(
      real({ title: 'Director, Sales' }),
    );
    expect(
      real({ title: 'IN - Director, Nursing Services', locations: [{ region: 'IN' }] }),
    ).toEqual(real({ title: 'Director, Nursing Services' }));
    expect(real({ title: 'IN - Director', locations: [{ region: 'IN' }] })).toEqual(
      real({ title: 'Director' }),
    );
    // The two are asked as the one title they are.
    expect(
      real({ title: 'QC - Inspector', locations: [{ city: 'Montreal', region: 'QC' }] }),
    ).toEqual(real({ title: 'QC Inspector' }));
    // As the same title without the state, whatever follows it.
    for (const title of ['Director, Nursing Services', 'Nursing - Director', 'PT - Shift Lead']) {
      const state = real({ title: `TX - ${title}`, locations: [{ region: 'TX' }] });
      expect(state, title).toEqual(real({ title }));
    }
    // A team's name after a role of several words is not asked.
    expect(
      real({ title: 'CA - Detection Engineer, Security', locations: [{ region: 'CA' }] }).occ
        .confidence,
    ).toBeLessThan(0.8);
    const pa = { locations: [{ city: 'Pittsburgh', region: 'PA' }] };
    for (const title of ['PA - Pharmacist - Night Shift', 'PA - Oncology - Pharmacist']) {
      expect(real({ title, ...pa }).occ, title).toMatchObject({ onet: '29-1051.00' });
    }
    // A code the tables do not compare leaves the first part the role's.
    expect(
      real({ title: 'IN - Pharmacist - Technician', locations: [{ region: 'IN' }] }).occ,
    ).toMatchObject({ onet: '29-1051.00', confidence: 0.9 });
    // A team's name with a level is a guess as with "Intern".
    expect(real({ title: 'Senior Product' }).occ.confidence).toBe(0.45);
    // A guard's posting with its job type is as sure as without.
    expect(real({ title: 'Security - Part Time' }).occ.confidence).toBe(0.9);
    // A role beside the department, in either order, is as sure as alone.
    expect(real({ title: 'Recruiter - Engineering' }).occ.confidence).toBe(0.9);
    expect(real({ title: 'Engineering - Electrician' }).occ.confidence).toBe(0.9);
    // "Engineer" with a level is a role as written.
    expect(real({ title: 'Senior Engineer' }).occ.confidence).toBe(0.63);
    // Who heads engineering is not the team named after the comma.
    expect(real({ title: 'Director of Engineering, Platform Engineering' }).occ).toMatchObject({
      onet: '11-9041.00',
      confidence: 0.9,
    });
    // A hint of any length is read as a short one.
    expect(() => real({ title: 'Engineer', hints: ['x to the '.repeat(6000)] })).not.toThrow();
    // Two teams name no role: the tables are not asked about the second alone.
    expect(real({ title: 'IT - Security' }).occ.method).not.toBe('exact');
    // The team's own entry is a guess beside a later part no table knows.
    expect(real({ title: 'Security - GRC Analyst' }).occ).toMatchObject({
      isco: '5414',
      confidence: 0.45,
    });
    // A list's long form in brackets is a title: "X-Ray Tech (X-Ray Technologist)".
    expect(real({ title: 'X-Ray Technologist' }).occ).toMatchObject({
      onet: '29-2034.00',
      method: 'exact',
    });
    // A list's bracketed note is no title of its own: "social worker (mental health)".
    expect(of('Mental Health - Registered Nurse').occ.onet).toBe('29-1141.00');
    // Nor does the job's own state, though the tables know the letters as a title.
    expect(
      of('MD - Software Engineer', { locations: [{ city: 'Baltimore', region: 'MD' }] }).occ,
    ).toMatchObject({ onet: '15-1252.00', confidence: 0.9 });
    // Not a word that is itself a role: the later part is what it works on.
    expect(of('Recruiter - Software Developer').occ).toMatchObject({
      onet: '13-1071.00',
      confidence: 0.9,
    });
    // And a rule's excluded word counts in whichever part it stands.
    expect(of('Recruiter - Backend Engineering').field).toBe('unclassified');
    // Not to a later part that is no title: the one word is the role.
    expect(of('Recruiter - Night Shift').occ).toMatchObject({
      onet: '13-1071.00',
      confidence: 0.9,
    });
    expect(of('Executive Assistant to the CEO').occ).toMatchObject({
      onet: '43-6011.00',
      method: 'close',
    });
  });

  it('step 4: the closest title, less sure than an exact one', () => {
    const close = of('Embedded Software Developer');
    expect(close).toMatchObject({ field: 'it', family: 'software', occ: { method: 'close' } });
    expect(close.occ.confidence).toBeGreaterThan(0.4);
    expect(close.occ.confidence).toBeLessThan(0.8);
  });

  it('is less sure of a title with several codes, and lets the source’s hints choose among them', () => {
    // The likeliest "Engineer" is not IT's.
    expect(of('Engineer')).toMatchObject({
      field: 'unclassified',
      occ: { onet: '17-2141.00', method: 'exact', confidence: 0.63 },
    });
    expect(of('Engineer', { hints: ['Engineering - Platform'] })).toMatchObject({
      field: 'it',
      family: 'software',
      occ: { onet: '15-1252.00', method: 'exact', confidence: 0.63 },
    });
    // Never another field's code beside the pack's: the pack names O*NET codes, and this
    // title's ISCO-08 code is its own.
    const nurse: FieldPack = {
      id: 'it',
      families: ['software'],
      rules: [],
      occupations: { onet: { '15-1252.00': 'software' }, isco: { '2512': 'software' } },
    };
    const mixed = createClassifier({ packs: [nurse], table });
    expect(mixed({ title: 'Software Engineer' }).occ).toEqual({
      onet: '15-1252.00',
      method: 'exact',
      confidence: 0.9,
    });
    // A hint does not make an account executive an engineer.
    expect(of('Account Executive', { hints: ['Engineering'] }).field).toBe('unclassified');
  });

  it('step 5: the source’s hints, when the title says nothing', () => {
    expect(of('Wizard of Light Bulb Moments', { hints: ['Data & Analytics'] })).toEqual({
      field: 'it',
      family: 'data',
      occ: { method: 'hint', confidence: 0.4 },
      classifierVersion: CLASSIFIER_VERSION,
    });
  });

  it('step 6: otherwise unclassified, and says so', () => {
    expect(of('Wizard of Light Bulb Moments')).toEqual({
      field: 'unclassified',
      occ: { method: 'none', confidence: 0 },
      classifierVersion: CLASSIFIER_VERSION,
    });
    expect(of('').occ.method).toBe('none');
    expect(of('(Remote)')).toMatchObject({ field: 'unclassified', workplace: 'remote' });
  });

  it('takes the job type and workplace from the feed first, then from the title', () => {
    expect(of('Software Developer (Remote, Part-Time)')).toMatchObject({
      workplace: 'remote',
      employmentType: 'part_time',
    });
    expect(
      of('Software Developer (Remote, Part-Time)', {
        workplace: 'hybrid',
        employmentType: 'contract',
      }),
    ).toMatchObject({ workplace: 'hybrid', employmentType: 'contract' });
  });

  it('reads the sector’s own level words once the field is known', () => {
    // The first phrase the title has decides: this one is no level.
    expect(of('Member of Technical Staff').level).toBeUndefined();
    expect(of('Staff Software Developer')).toMatchObject({ field: 'it', level: 'lead' });
    expect(of('SWE-2')).toMatchObject({ field: 'it', level: 'mid', grade: 'SWE-2' });
    // A general word that says more stays.
    expect(of('Staff Software Developer, Principal').level).toBe('principal');
    // Not for a job of another field: a staff nurse leads nobody.
    expect(of('Staff Registered Nurse').level).toBeUndefined();
  });

  it('drops the job’s place and employer before the title is looked up', () => {
    expect(
      of('Software Developer - Berlin', { locations: [{ city: 'Berlin', country: 'DE' }] }).occ,
    ).toMatchObject({ method: 'exact', confidence: 0.9 });
    expect(of('Software Developer at Acme', { employer: 'Acme' }).occ.method).toBe('exact');
  });

  it('gives a pack no title that has one of its never-words in the part that is read', () => {
    const picky = createClassifier({
      packs: [{ ...IT, never: ['web', 'staff', 'zookeeper', 'Recruiters'] }],
      table,
    });
    // A code of the tables that is the pack's: the title keeps the code, not the field.
    expect(of('Web Developer')).toMatchObject({ field: 'it', family: 'software' });
    expect(picky({ title: 'Web Developer' })).toEqual({
      field: 'unclassified',
      occ: { onet: '15-1254.00', isco: '2513', method: 'exact', confidence: 0.9 },
      classifierVersion: CLASSIFIER_VERSION,
    });
    // The word in another part says where the job is, not what it is.
    expect(picky({ title: 'Software Developer - Web' })).toMatchObject({
      field: 'it',
      occ: { onet: '15-1252.00' },
    });
    // The pack's own name for a title, and a rule.
    expect(of('Member of Technical Staff').field).toBe('it');
    expect(picky({ title: 'Member of Technical Staff' }).field).toBe('unclassified');
    expect(picky({ title: 'Web DevOps' }).field).toBe('unclassified');
    // A hint, when the part that names the role has the word; and the word is read as a
    // title's words are.
    expect(of('Zookeeper', { hints: ['Engineering'] }).occ.method).toBe('hint');
    expect(picky({ title: 'Zookeeper', hints: ['Engineering'] }).field).toBe('unclassified');
    expect(picky({ title: 'Backend Recruiter', hints: ['Engineering'] }).field).toBe(
      'unclassified',
    );
    expect(picky({ title: 'Gardener - Web', hints: ['Engineering'] })).toMatchObject({
      field: 'it',
      occ: { method: 'hint' },
    });
    // A word cleaning takes out of every title would refuse nothing.
    expect(() => createClassifier({ packs: [{ ...IT, never: ['senior'] }], table })).toThrow(
      'is in no cleaned title',
    );
    expect(() => createClassifier({ packs: [{ ...IT, never: ['two words'] }], table })).toThrow(
      'is not one word',
    );
  });

  it('lets the likeliest ISCO code say the field only where no O*NET code can', () => {
    const lists = {
      onet: lines('41-3091.00 | r | Web Seller'),
      ukSoc: lines('2134 | p | Web seller', '2134 | p | Page builder'),
      esco: '',
    };
    const small = loadTitleTable(buildTitleTable(lists, 'test'));
    const one = createClassifier({ packs: [IT], table: small });
    // The O*NET code is another field's: the pack's ISCO code beside it does not make it IT.
    expect(one({ title: 'Web Seller' })).toMatchObject({
      field: 'unclassified',
      occ: { onet: '41-3091.00', isco: '2134' },
    });
    // With the source's hint it is, as a code that is not the likeliest is.
    expect(one({ title: 'Web Seller', hints: ['Engineering'] })).toMatchObject({
      field: 'it',
      occ: { isco: '2134', method: 'exact' },
    });
    // No O*NET code at all: the ISCO code is all there is.
    expect(one({ title: 'Page Builder' })).toMatchObject({ field: 'it', occ: { isco: '2134' } });
    // A pack that names no O*NET codes is read by its ISCO codes.
    const uk = createClassifier({
      packs: [{ ...IT, occupations: { isco: { '2134': 'software' } } }],
      table: small,
    });
    expect(uk({ title: 'Web Seller' }).field).toBe('it');
  });

  it('asks one word of `anyOf` anywhere in the title (#1180)', () => {
    const one = createClassifier({
      packs: [
        {
          ...IT,
          rules: [{ family: 'cloud', phrase: 'widget keeper', anyOf: ['release', 'linux'] }],
        },
      ],
      table,
    });
    expect(one({ title: 'Widget Keeper - Linux' }).family).toBe('cloud');
    expect(one({ title: 'Release Widget Keeper' }).family).toBe('cloud');
    expect(one({ title: 'Widget Keeper, Castings' }).field).toBe('unclassified');
  });

  it('asks one phrase of `anyPhrase` anywhere in the title (#1190)', () => {
    const one = createClassifier({
      packs: [
        {
          ...IT,
          rules: [{ family: 'cloud', phrase: 'widget keeper', anyPhrase: ['deep water', 'linux'] }],
        },
      ],
      table,
    });
    expect(one({ title: 'Widget Keeper - Deep Water' }).family).toBe('cloud');
    expect(one({ title: 'Linux Widget Keeper' }).family).toBe('cloud');
    // The words apart are not the phrase.
    expect(one({ title: 'Widget Keeper, Deep Blue Water' }).field).toBe('unclassified');
    expect(one({ title: 'Widget Keeper, Water' }).field).toBe('unclassified');
  });

  it('refuses a pack with a mistake when it is made, not per job', () => {
    const wrong = (pack: Partial<FieldPack>) => () =>
      createClassifier({ packs: [{ ...IT, ...pack }], table });
    expect(wrong({ rules: [{ family: 'hardware', phrase: 'FPGA' }] })).toThrow(
      'names a family it does not have: hardware',
    );
    expect(wrong({ rules: [{ family: 'software' }] })).toThrow('matches nothing');
    // #382: a family is a folder of the snapshots.
    expect(wrong({ families: [...IT.families, 'Data_ML'] })).toThrow('no folder name: Data_ML');
    expect(wrong({ families: [...IT.families, 'none'] })).toThrow('no folder name: none');
    // Words that are nothing once a title's words are read: the rule would match every title.
    expect(wrong({ rules: [{ family: 'software', phrase: 'of the' }] })).toThrow(
      'no word a title is compared by',
    );
    expect(wrong({ rules: [{ family: 'software', all: ['&'] }] })).toThrow(
      'no word a title is compared by',
    );
    // A level word is gone from a title before its rules are asked.
    expect(wrong({ rules: [{ family: 'software', phrase: 'principal engineer' }] })).toThrow(
      'has a word no cleaned title keeps',
    );
    expect(wrong({ hints: [{ phrase: '&', family: 'data' }] })).toThrow('has no word');
    expect(wrong({ rules: [{ family: 'data', phrase: 'data analyst', noneOf: ['&'] }] })).toThrow(
      'has no word',
    );
    expect(
      wrong({ rules: [{ family: 'data', phrase: 'data analyst', anyOf: ['intern'] }] }),
    ).toThrow('is in no cleaned title');
    expect(
      wrong({ rules: [{ family: 'data', phrase: 'data analyst', anyOf: ['power bi'] }] }),
    ).toThrow('is not one word');
    expect(
      wrong({ rules: [{ family: 'data', phrase: 'data analyst', anyPhrase: ['of the'] }] }),
    ).toThrow('has no word');
    expect(wrong({ rules: [{ family: 'software', phrase: 'Internet of Things' }] })).toThrow(
      'has "of" or "to the"',
    );
    expect(wrong({ rules: [{ family: 'software', phrase: 'UI / UX' }] })).toThrow(
      'is not one part',
    );
    expect(
      wrong({ aliases: { 'Reliability Engineer - Platform': { family: 'software' } } }),
    ).toThrow('is not one part');
    expect(wrong({ spellings: { 'ml ops': 'mlops' } })).toThrow('is not one word');
    // A rule's word is found in the two words the tables write as one.
    const cyber = createClassifier({
      packs: [{ ...IT, rules: [{ family: 'software', all: ['security', 'engineer'] }] }],
      table,
    });
    expect(cyber({ title: 'Cyber Security Engineer' }).occ.method).toBe('rule');
    // A spelling is kept as a title's word is read.
    const net = createClassifier({
      packs: [
        {
          ...IT,
          spellings: { '.NET': 'dotnet', ops: 'devops' },
          rules: [
            { family: 'software', all: ['dotnet'] },
            { family: 'data', all: ['devops'] },
          ],
        },
      ],
      table,
    });
    expect(net({ title: '.NET Developer' }).occ.method).toBe('rule');
    // As written: the short form, not the word the classifier's own spelling makes of it.
    expect(net({ title: 'Ops Engineer' }).family).toBe('data');
    expect(net({ title: 'Operations Manager' }).occ.method).not.toBe('rule');
    // A pack's own rule for the team's word still decides, whatever follows.
    const sec = createClassifier({
      packs: [{ ...IT, rules: [{ family: 'cloud', all: ['security'], none: ['guard'] }] }],
    });
    expect(sec({ title: 'Security - GRC Analyst' }).occ).toMatchObject({
      method: 'rule',
      confidence: 0.9,
    });
    // A rule on the role's word does not make the state a word of the role.
    const nurses = createClassifier({
      packs: [{ ...IT, rules: [{ family: 'software', all: ['nurse'] }] }],
    });
    expect(nurses({ title: 'MD - Nurse', locations: [{ region: 'MD' }] })).toEqual(
      nurses({ title: 'Nurse' }),
    );
    // A tool's version is no step, though a rule knows the tool.
    const py = createClassifier({
      packs: [{ ...IT, rules: [{ family: 'software', all: ['python'] }] }],
      table,
    });
    expect(py({ title: 'Software Engineer - Python 3' }).grade).toBeUndefined();
    // A step after words a pack's rule knows is the role's.
    expect(of('Payments Platform - Backend Engineer 2')).toMatchObject({
      level: 'mid',
      grade: '2',
    });
    // A word that stays in some place of a title is a rule's to name.
    expect(wrong({ rules: [{ family: 'software', all: ['tech', 'lead'] }] })).not.toThrow();
    expect(wrong({ aliases: { 'Lead Developer': { family: 'software' } } })).toThrow(
      'the alias "Lead Developer" has a word no cleaned title keeps',
    );
    expect(wrong({ rules: [{ family: 'software', all: ['backend'], none: ['intern'] }] })).toThrow(
      'the word "intern" of a rule for software is in no cleaned title',
    );
    expect(wrong({ occupations: { isco: { '2512': 'games' } } })).toThrow('games');
  });

  it('classifies with no pack at all: every job unclassified, with its code', () => {
    const bare = createClassifier({ table });
    expect(bare({ title: 'Software Developer' })).toMatchObject({
      field: 'unclassified',
      occ: { onet: '15-1252.00', method: 'exact' },
    });
  });

  it('uses the table in the repo unless told otherwise', () => {
    const real = createClassifier({ packs: [IT] });
    expect(real({ title: 'Senior Software Developer II - Payments (London)' })).toMatchObject({
      field: 'it',
      family: 'software',
      occ: { onet: '15-1252.00', isco: '2512', method: 'exact' },
      level: 'senior',
      grade: 'II',
    });
  });
});

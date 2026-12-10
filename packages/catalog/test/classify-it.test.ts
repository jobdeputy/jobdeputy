import { describe, expect, it } from 'vitest';
import { createClassifier } from '../src/classify/classify.js';
import { FIELD_PACKS } from '../src/classify/packs/index.js';
import { IT_FAMILIES, itPack } from '../src/classify/packs/it.js';
import {
  type ItFacts,
  MAX_DESCRIPTION,
  readItFacts,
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

  it('has titles for every family it claims, and IT words in other fields’ titles', () => {
    const families = new Set(FAMILY_CASES.map((one) => one.family));
    for (const family of IT_FAMILIES) expect(families, family).toContain(family);
    expect(NEGATIVE_CASES.length).toBeGreaterThan(50);
  });

  it('has a title for each of the sector’s level words', () => {
    for (const { phrase } of itPack.levels ?? []) {
      const words = phrase.toLowerCase();
      const titled = [...LEVEL_CASES, ...IT_TITLE_CASES].some((one) =>
        one.title
          .toLowerCase()
          .replace(/[-\s]+/g, ' ')
          .includes(words.replace(/[-\s]+/g, ' ')),
      );
      expect(titled, phrase).toBe(true);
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
    ['We sponsor hackathons and meetups.', undefined],
    ['Relocation support for the right candidate.', undefined],
    ['Visa: you will travel to client sites.', undefined],
  ])('sponsorship: %s', (text, want) => {
    expect(facts(text).sponsorship).toBe(want);
  });

  it.each<[string, string[] | undefined]>([
    ['Active TS/SCI with polygraph required.', ['TS/SCI', 'Polygraph']],
    ['Must hold a Top Secret clearance.', ['Top Secret']],
    ['An active Secret clearance is required.', ['Secret']],
    ['Ability to obtain a Public Trust.', ['Public Trust']],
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

import { describe, expect, it } from 'vitest';
import { IT_SKILLS, readItFacts } from '../src/classify/packs/it-facts.js';
import { MAX_FACET_SKILLS, readFacets } from '../src/facets.js';

// The words themselves are the IT pack's (#377, its own tests): here only what the visit keeps.
describe('readFacets (#381)', () => {
  it('gives an IT description the facts the IT pack reads', () => {
    const text =
      'You will build services in TypeScript on AWS, with PostgreSQL. Python is a plus. ' +
      'We can sponsor a visa for this role.';
    const facts = readItFacts(text);
    expect(facts.skills.length).toBeGreaterThan(0);
    expect(readFacets('it', text)).toEqual(facts);
  });

  it('keeps at most a set number of skills, in the pack’s order', () => {
    const everything = Object.keys(IT_SKILLS).join(', ');
    const all = readItFacts(everything).skills;
    expect(all.length).toBeGreaterThan(MAX_FACET_SKILLS);
    expect(readFacets('it', everything)?.skills).toEqual(all.slice(0, MAX_FACET_SKILLS));
  });

  it('gives nothing for a field without facts, or a text without any', () => {
    expect(readFacets('unclassified', 'Python and AWS')).toBeUndefined();
    expect(readFacets('toString', 'Python')).toBeUndefined();
    expect(readFacets('it', 'Friendly team, good coffee.')).toBeUndefined();
  });
});

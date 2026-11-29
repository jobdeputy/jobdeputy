import { describe, expect, it } from 'vitest';
import { postingExcerpt } from '../src/posting-excerpt.js';

// #172: what the fit reads of a posting. The company's story comes first in most postings, so
// the requirements must be moved ahead of it to fit the budget.

const story = `${'We build tools that people love. '.repeat(20)}`.trim();

const posting = [
  'About Example Co',
  story,
  '',
  'The Role',
  'You will build payment APIs.',
  '',
  'Benefits',
  '- Ten paid holidays',
  '',
  'Preferred Qualifications',
  '- Kafka',
  '',
  'Minimum Qualifications',
  '- 5+ years of Go',
  '- PostgreSQL',
].join('\n');

/** The start of `excerpt` is `expected`: the budget may cut what follows. */
const startsWith = (excerpt: string, expected: string) =>
  expect(excerpt.slice(0, expected.length)).toBe(expected);

describe('postingExcerpt', () => {
  it('leaves a posting that fits the budget as it is', () => {
    expect(postingExcerpt(posting, posting.length)).toBe(posting);
  });

  it('sends the requirements, then the wishes, then the rest in order, and boilerplate last', () => {
    startsWith(
      postingExcerpt(posting, posting.length - 1),
      [
        'Minimum Qualifications\n- 5+ years of Go\n- PostgreSQL',
        'Preferred Qualifications\n- Kafka',
        'The Role\nYou will build payment APIs.',
        `About Example Co\n${story}`,
        'Benefits\n- Ten paid holiday',
      ].join('\n\n'),
    );
  });

  it('keeps to the budget, so the requirements fit where the story used not to', () => {
    const excerpt = postingExcerpt(posting, 120);
    expect(excerpt).toHaveLength(120);
    expect(excerpt).toMatch(
      /^Minimum Qualifications\n- 5\+ years of Go\n- PostgreSQL\n\nPreferred/,
    );
    expect(posting.slice(0, 120)).not.toContain('Go');
  });

  it('reads headings in Markdown, with colons, and in capitals', () => {
    const text = `${story}\n\n**Requirements:**\n- Rust\n\nWHAT YOU WILL BRING\n- Go\n\n## Bonus points\n- Zig`;
    startsWith(
      postingExcerpt(text, 80),
      'Requirements\n- Rust\n\nWHAT YOU WILL BRING\n- Go\n\nBonus points\n- Zig\n\nWe build',
    );
  });

  it('keeps a sub-heading with no blank line under its heading, and opens one after a list', () => {
    const text = `${story}\n\nSkills & Qualifications\nMinimum\n- Go\nPreferred\n- Kafka`;
    startsWith(
      postingExcerpt(text, 80),
      'Skills & Qualifications\nMinimum\n- Go\n\nPreferred\n- Kafka\n\nWe build tools',
    );
  });

  it('does not take a bullet or a sentence for a heading', () => {
    const text = `${story}\n\nRequirements\n- Experience with Go\n1. Kafka\nYou have shipped APIs.`;
    startsWith(
      postingExcerpt(text, 80),
      'Requirements\n- Experience with Go\n1. Kafka\nYou have shipped APIs.\n\nWe build tool',
    );
  });

  it('cuts a posting with no headings at its start, as before', () => {
    const text = `${story} ${story}`;
    expect(postingExcerpt(text, 100)).toBe(text.slice(0, 100));
  });
});

// Review round 1: headings as postings write them.
describe('postingExcerpt headings', () => {
  const first = (text: string) => postingExcerpt(`${story}\n\n${text}`, 80);

  it('reads question headings, emoji, and nested Markdown marks', () => {
    expect(first('Who are you?\n- 5 years of Go')).toMatch(/^Who are you\?\n- 5 years of Go/);
    expect(first('🚀 Requirements\n- 5 years of Go')).toMatch(/^Requirements\n- 5 years of Go/);
    expect(first('### **Requirements**\n- 5 years of Go')).toMatch(/^Requirements\n- 5 years/);
    expect(first('**Requirements**:\n- 5 years of Go')).toMatch(/^Requirements\n- 5 years/);
  });

  it('reads a known heading with its list on the same line', () => {
    expect(first('Requirements: 5+ years of Go, PostgreSQL, Kafka and more.\n- AWS')).toMatch(
      /^Requirements\n5\+ years of Go, PostgreSQL, Kafka and more\.\n- AWS/,
    );
    expect(first('Note: we reply within a week.')).toMatch(/^We build/);
  });

  it('keeps a list without bullets under its heading', () => {
    expect(first('Requirements\nExperience with Go\n5+ years backend\nKnowledge of Kafka')).toMatch(
      /^Requirements\nExperience with Go\n5\+ years backend\nKnowledge of Kafka\n\nWe build/,
    );
  });

  it('sends benefits headed as what you get last, not as requirements', () => {
    const text = `${story}\n\nWhat you'll have\n- Equity\n\nWhat we offer\n- Health\n\nThe role\n- Go`;
    const excerpt = postingExcerpt(text, text.length - 1);
    expect(excerpt.indexOf('The role')).toBeLessThan(excerpt.indexOf("What you'll have"));
    expect(excerpt.indexOf('The role')).toBeLessThan(excerpt.indexOf('What we offer'));
  });

  it('does not take "Candidate experience" or "Skills you will gain" for what the job asks', () => {
    const text = `${story}\n\nCandidate experience\n- Two calls\n\nSkills you will gain\n- Rust`;
    expect(postingExcerpt(text, 40)).toMatch(/^We build/);
  });

  it('ranks a merged heading by its more telling part', () => {
    const titled = `Senior Backend Engineer\n\nAbout us\n${story}\n\nThe role\n- Go`;
    expect(postingExcerpt(titled, 60)).toMatch(/^The role\n- Go/);
    const nested = `${story}\n\nRequirements\n\nMinimum\n- Go`;
    expect(postingExcerpt(nested, 60)).toMatch(/^Requirements: Minimum\n- Go/);
  });

  it('never cuts a character in half', () => {
    const text = `${story}\n\nRequirements\n- Go 🚀`;
    const whole = postingExcerpt(text, text.length - 1);
    const at = whole.indexOf('🚀') + 1;
    expect(at).toBeGreaterThan(0);
    expect(postingExcerpt(text, at)).toBe(whole.slice(0, at - 1));
  });
});

// Review round 2: what must not be sent first, and lists that must stay whole.
describe('postingExcerpt sections', () => {
  it('keeps short sentences under a heading in its section', () => {
    const text = `${story}\n\nRequirements\nYou know Go well.\nStrong Kafka skills\nKnowledge of AWS.\n\nPreferred\n- Rust`;
    expect(postingExcerpt(text, 110)).toMatch(
      /^Requirements\nYou know Go well\.\nStrong Kafka skills\nKnowledge of AWS\.\n\nPreferred\n- Rust/,
    );
  });

  it('keeps the items under a heading that ends in a colon as its body', () => {
    const text = `${story}\n\nOur stack\n- Go, Kafka\n\nWhat you'll need:\nExperience with Go\n5+ years backend`;
    expect(postingExcerpt(text, 70)).toMatch(
      /^What you'll need\nExperience with Go\n5\+ years backend\n\nOur stack/,
    );
  });

  it('never takes a bullet for an inline heading', () => {
    const text = `${story}\n\nBenefits\n- Health insurance.\n- Bonus: 10% annual target.\n- 401k match.\n\nRequirements\n- Go`;
    const excerpt = postingExcerpt(text, text.length - 1);
    expect(excerpt).toMatch(/^Requirements\n- Go\n\nWe build/);
    expect(excerpt).toContain('Benefits\n- Health insurance.\n- Bonus: 10% annual target.');
  });

  it('sends pay, benefits, and the company last, whatever the heading starts with', () => {
    const text = `${story}\n\nMinimum salary\n$100k\n\nOur Benefits\n- Health\n\nAbout Example Co\nFounded 2020.\n\nAbout the team\n- Five engineers\n\nThe role\n- Go`;
    const excerpt = postingExcerpt(text, text.length - 1);
    expect(excerpt).toMatch(/^We build/);
    for (const last of ['Minimum salary', 'Our Benefits', 'About Example Co']) {
      expect(excerpt.indexOf(last)).toBeGreaterThan(excerpt.indexOf('The role'));
    }
    expect(excerpt.indexOf('About the team')).toBeLessThan(excerpt.indexOf('The role'));
  });

  it("does not take a job's title for its requirements", () => {
    const text = `Requirements Engineer\n\n${story}\n\nResponsibilities\n- Go`;
    expect(postingExcerpt(text, 60)).toMatch(/^Requirements Engineer\nWe build/);
    const titled = `Requirements Engineer\n${story}\n\nQualifications\n- Go`;
    expect(postingExcerpt(titled, 60)).toMatch(/^Qualifications\n- Go/);
  });

  it('does not send an empty heading first', () => {
    expect(postingExcerpt(`${story}\n\nRequirements`, 60)).toMatch(/^We build/);
  });
});

// Review round 3: lists set apart by blank lines, titles, and mixed headings.
describe('postingExcerpt edge headings', () => {
  it('folds a list with blank lines between unbulleted items into its heading', () => {
    const text = `Senior Engineer\n\n${story}\n\nRequirements\n\nStrong experience with Go\n\nKnowledge of Kafka\n\nBenefits\nHealth insurance`;
    expect(postingExcerpt(text, 80)).toMatch(
      /^Requirements\nStrong experience with Go\nKnowledge of Kafka\n\nSenior Engineer/,
    );
  });

  it('never sends a job titled like boilerplate last', () => {
    const text = `Benefits Analyst\n\nWhat you'll do\nAnalyse plans with Excel and SQL\n\nThe team\n${story}`;
    expect(postingExcerpt(text, 60)).toMatch(/^Benefits Analyst: What you'll do\nAnalyse plans/);
  });

  it('keeps headings about the role with the role, and the company last', () => {
    const text = `${story}\n\nAbout your role\nYou will build our Go APIs\n\nAbout us\n${story}`;
    const excerpt = postingExcerpt(text, text.length - 1);
    expect(excerpt.indexOf('About your role')).toBeLessThan(excerpt.indexOf('About us'));
    expect(excerpt.indexOf('About your role')).toBeGreaterThan(0);
  });

  it('sends a requirements heading that also names pay, or wishes too, first', () => {
    const pay = `${story}\n\nRequirements & compensation\n- Go 5 years\n\nThe team\n- Five`;
    expect(postingExcerpt(pay, 60)).toMatch(/^Requirements & compensation\n- Go/);
    const both = `${story}\n\nTech stack\n- Go\n\nRequired and preferred qualifications\n- Kafka`;
    expect(postingExcerpt(both, 60)).toMatch(/^Required and preferred qualifications\n- Kafka/);
  });

  it('reads a requirements heading on the first line, inline, as a section', () => {
    const text = `Requirements: Go, Kafka\n\nAbout the team\n${story}\n\nPreferred\n- Rust`;
    expect(postingExcerpt(text, 60)).toMatch(/^Requirements\nGo, Kafka\n\nPreferred\n- Rust/);
  });

  it('opens a known heading right after a bullet, but not a list item', () => {
    const text = `${story}\nWhat you'll do\n- Build APIs.\nRequirements\n- Go and Kafka`;
    expect(postingExcerpt(text, 60)).toMatch(/^Requirements\n- Go and Kafka/);
    const items = `${story}\n\nRequirements\n- Go\nExperience with Kafka\n\nThe team\n- Five`;
    expect(postingExcerpt(items, 60)).toMatch(/^Requirements\n- Go\nExperience with Kafka/);
  });
});

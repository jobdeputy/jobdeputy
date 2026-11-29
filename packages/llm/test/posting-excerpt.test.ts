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
        `About Example Co\n${story}`,
        'The Role\nYou will build payment APIs.',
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

  it('files an empty heading with the one under it ("Skills & Qualifications", "Preferred")', () => {
    const text = `${story}\n\nSkills & Qualifications\nMinimum\n- Go\nPreferred\n- Kafka`;
    startsWith(
      postingExcerpt(text, 80),
      'Skills & Qualifications: Minimum\n- Go\n\nPreferred\n- Kafka\n\nWe build tools',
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

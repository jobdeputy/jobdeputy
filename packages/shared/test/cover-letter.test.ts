import { describe, expect, it } from 'vitest';
import {
  COVER_LETTER_ERRORS,
  coverLetterKeys,
  createCoverLetterInput,
  letterBlocks,
  letterText,
  TAILORING_ERRORS,
} from '../src/index.js';
import { companyNames, namesCompany } from '../src/letter-checks.js';

const letter = {
  contact: { name: 'Sam Example', links: [] },
  company: 'Acme',
  jobTitle: 'Engineer',
  paragraphs: ['One\u0007 line.', 'Two.'],
};

describe('a letter names the company (#1175)', () => {
  it.each([
    ['I would like to join Current this year.', 'Current', true],
    ['In my current role I build services.', 'Current', false],
    ['In my current role I build what Current needs.', 'Current', true],
    ['Your team at Whoop does this.', 'WHOOP', true],
    ['Your team at Acme does this.', 'Acme, Inc.', true],
    // Only one plain word needs its capital.
    ['I would like to join the New York Times.', 'The New York Times', true],
    ['I want to join eBay.', 'Ebay', true],
    ['The team at monday.com does this.', 'Monday.com', true],
    // A name that starts small may start a sentence.
    ['Monday.com does this well.', 'monday.com', true],
    ['The work at 42dot suits me.', '42dot', true],
    ['Currently I build services.', 'Current', false],
  ])('%s (%s): %s', (text, company, named) => {
    expect(namesCompany(text, company)).toBe(named);
  });
});

describe('cover letters (#51 PR D)', () => {
  it('copies as greeting, body, and sign-off: no header, no control characters', () => {
    expect(letterText(letter)).toBe(
      'Dear Hiring Manager,\n\nOne line.\n\nTwo.\n\nSincerely,\nSam Example',
    );
  });

  it('joins only the real sign-off to the name, whatever the body says', () => {
    const text = letterText({
      ...letter,
      paragraphs: ['I remain, sincerely,', 'Sincerely,', 'Last.'],
    });
    expect(text).toBe(
      'Dear Hiring Manager,\n\nI remain, sincerely,\n\nSincerely,\n\nLast.\n\nSincerely,\nSam Example',
    );
  });

  it('leaves out an empty contact line, and falls back to a name', () => {
    const blocks = letterBlocks({ ...letter, contact: { name: ' ', links: [] } });
    expect(blocks.map((b) => b.kind)).toEqual([
      'name',
      'greeting',
      'paragraph',
      'paragraph',
      'signoff',
      'signature',
    ]);
    expect(blocks[0]?.text).toBe('Résumé');
  });

  it('keeps its files beside the version’s, and its own messages where they differ', () => {
    expect(coverLetterKeys('u', 'd')).toEqual({
      json: 'derived/users/u/documents/d/letter.json',
      pdf: 'derived/users/u/documents/d/letter.pdf',
      docx: 'derived/users/u/documents/d/letter.docx',
    });
    expect(Object.keys(COVER_LETTER_ERRORS).sort()).toEqual(Object.keys(TAILORING_ERRORS).sort());
    expect(COVER_LETTER_ERRORS.no_jobs).not.toBe(TAILORING_ERRORS.no_jobs);
  });

  it('takes a job ID and an AI source only', () => {
    const input = createCoverLetterInput(false);
    expect(input.safeParse({ jobId: 'a'.repeat(32) }).success).toBe(true);
    expect(input.safeParse({ jobId: 'a'.repeat(32), aiSource: 'stub' }).success).toBe(false);
    expect(input.safeParse({ jobId: 'x' }).success).toBe(false);
  });
});

describe('companyNames', () => {
  it('leaves out legal endings and the company word', () => {
    expect(companyNames('Acme, Inc.')).toEqual(['Acme, Inc.', 'Acme']);
    expect(companyNames('Bain & Company')).toEqual(['Bain & Company', 'Bain']);
  });

  it('stays fast on a name built to slow its endings check down', () => {
    const started = performance.now();
    companyNames(`Acme${' ,&'.repeat(20_000)}x`);
    expect(performance.now() - started).toBeLessThan(200);
  });
});

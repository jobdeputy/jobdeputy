import { describe, expect, test } from 'vitest';
import { copy } from '@/copy/index.ts';
import { draftLetter } from '@/lib/cover-letter-draft.ts';

const t = copy.coverLetterPage;
const RESUME = 'Alex Sample\nalex@example.com\nEXPERIENCE\n• Built REST APIs in TypeScript.';

describe('the role and company a post states (#773)', () => {
  test.each([
    ['Acme is hiring a Backend Engineer.\nRequirements: TypeScript.', 'Backend Engineer', 'Acme'],
    ['Job title: Data Analyst\nCompany: Globex', 'Data Analyst', 'Globex'],
    [
      'Senior Product Designer\nJoin Initech as our design lead.',
      'Senior Product Designer',
      'Initech',
    ],
    ['We are looking for a Platform Engineer to own our cloud.', 'Platform Engineer', null],
  ])('%s', (post, role, company) => {
    const draft = draftLetter(RESUME, post, 'formal', t.tones.formal, t.gaps);
    expect([draft.facts.role, draft.facts.company]).toEqual([role, company]);
  });
});

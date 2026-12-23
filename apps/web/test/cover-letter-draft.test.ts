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

describe('a letter from the job post alone (#602)', () => {
  const post =
    'Acme is hiring a Machine Learning Engineer. Requirements: Python, SQL and PyTorch. You will also use Kubernetes.';

  test.each(['formal', 'warm', 'short'] as const)(
    '%s: names the role and company, claims nothing, and leaves a blank per skill asked for',
    (tone) => {
      const draft = draftLetter('', post, tone, t.tones[tone], t.gaps);
      const text = draft.paragraphs.join('\n');
      expect(text).toContain('Machine Learning Engineer');
      expect(text).toContain('Acme');
      expect(text).not.toMatch(/my experience matches|my résumé shows|I also bring/i);
      expect(draft.gaps.length).toBeGreaterThanOrEqual(2);
      expect(draft.gaps.every((gap) => gap.startsWith('[Where you’ve used'))).toBe(true);
      expect(draft.facts.words).toBe(0);
    },
  );
});

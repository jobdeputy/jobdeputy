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

describe('the opening claims a fit only when the résumé shows one (#911)', () => {
  const post =
    'Acme is hiring a Backend Engineer. Requirements: TypeScript, PostgreSQL and Kubernetes.';
  const fits =
    'Alex Sample\nalex@example.com\nEXPERIENCE\nBackend Engineer, Globex\n' +
    '• Built REST APIs in TypeScript.\n• Tuned PostgreSQL queries for reports.\n' +
    '• Ran services on Kubernetes.';
  const little =
    'Sam Sample\nsam@example.com\nEXPERIENCE\nShop assistant, Mart\n• Served customers.';
  // #911 review: the current-job sentence makes the same claim.
  const claim = /experience matches|much of what this position|kind of work this role/i;

  test('says the experience matches when every required skill is on the résumé', () => {
    const text = draftLetter(fits, post, 'formal', t.tones.formal, t.gaps).paragraphs.join('\n');
    expect(text).toMatch(claim);
  });

  test.each(['formal', 'warm', 'short'] as const)(
    '%s: says no such thing on a résumé that shows little of the post',
    (tone) => {
      const draft = draftLetter(little, post, tone, t.tones[tone], t.gaps);
      expect(draft.paragraphs[0]).toContain('Backend Engineer');
      expect(draft.paragraphs.join('\n')).not.toMatch(claim);
    },
  );

  test('says no such thing while a required skill is missing, even with most of the rest', () => {
    const most = fits.replace('\n• Ran services on Kubernetes.', '');
    const draft = draftLetter(most, post, 'formal', t.tones.formal, t.gaps);
    expect(draft.facts.missing).toBe('Kubernetes');
    expect(draft.paragraphs.join('\n')).not.toMatch(claim);
  });
});

describe('the page says the résumé is optional (#911)', () => {
  test('its line under the title, the tab title and the description', () => {
    for (const text of [t.subline, t.tabTitle, t.metaDescription])
      expect(text).not.toMatch(/from your résumé and the job post|letter from your résumé/);
    expect(t.subline).toMatch(/job post/);
    expect(t.subline).toMatch(/Add your résumé/);
  });
});

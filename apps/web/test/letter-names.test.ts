import { describe, expect, test } from 'vitest';
import { copy } from '@/copy/index.ts';
import { draftLetter, TONES } from '@/lib/cover-letter-draft.ts';
import { type LetterBody, paragraphsOf, renamed, typed } from '@/lib/letter-names.ts';

const t = copy.coverLetterPage;
const POST = 'Globex is hiring a Data Analyst.\nRequirements: SQL and Python.';
const RESUME =
  'Alex Sample\nalex@example.com\nEXPERIENCE\nSenior Data Analyst, Initech\n• Wrote SQL reports for 12 teams.';

const bodyOf = (post = POST, tone: (typeof TONES)[number] = 'formal'): LetterBody => {
  const draft = draftLetter(RESUME, post, tone, t.tones[tone], t.gaps);
  return { text: draft.paragraphs.join('\n\n'), names: draft.names };
};
const edit = (body: LetterBody, from: string, to: string) => {
  expect(body.text).toContain(from);
  return typed(body, body.text.replace(from, to));
};

describe('a new company or role changes the names in the letter and nothing else (#943)', () => {
  test.each(TONES)('%s: marks each place that names one', (tone) => {
    const { text, names } = bodyOf(POST, tone);
    expect(names.length).toBeGreaterThanOrEqual(2);
    for (const { kind, start, end } of names)
      expect(text.slice(start, end)).toBe(kind === 'company' ? 'Globex' : 'Data Analyst');
    expect(text).not.toMatch(/[\uE000-\uE002]/);
  });

  test('the company, in every place, with the person’s own sentence kept', () => {
    const mine = 'I have used your maps every week since March.';
    const body = edit(bodyOf(), 'Thank you', `${mine} Thank you`);
    const next = renamed(body, 'company', 'Acme Labs');
    expect(next.text).toBe(body.text.replaceAll('Globex', 'Acme Labs'));
    expect(next.text).toContain(mine);
    expect(next.text).not.toContain('Globex');
    // And again, from there.
    expect(renamed(next, 'company', 'Umbrella').text).toBe(
      body.text.replaceAll('Globex', 'Umbrella'),
    );
  });

  test('the role, but never the title the person holds, though it contains the role', () => {
    const next = renamed(bodyOf(), 'role', 'BI Developer');
    expect(next.text).toContain('apply for the BI Developer position');
    expect(next.text).toContain('I currently work as Senior Data Analyst.');
  });

  test('a name the person wrote themselves is theirs', () => {
    const body = edit(bodyOf(), 'Thank you', 'I met Globex at a fair. Thank you');
    expect(renamed(body, 'company', 'Acme').text).toContain('I met Globex at a fair.');
  });

  test('a name the person changed or wrote up against no longer follows', () => {
    for (const mine of ['your lovely team', 'Globexes']) {
      const body = edit(bodyOf(), 'at Globex', `at ${mine}`);
      expect(renamed(body, 'company', 'Acme').text).toContain(`at ${mine}`);
    }
  });

  test('typing before, after and between, and a deletion, keep each place', () => {
    let body = bodyOf();
    body = edit(body, 'I am writing', 'Hello! I am writing');
    body = edit(body, 'position at', 'opening at');
    body = edit(body, ' my application', '');
    body = typed(body, `${body.text}\n\nPS: see you soon.`);
    const next = renamed(renamed(body, 'role', 'Statistician'), 'company', 'Acme');
    expect(next.text).toBe(
      body.text
        .replaceAll('Globex', 'Acme')
        .replace('the Data Analyst opening', 'the Statistician opening'),
    );
  });

  test('a name not found in the post fills its blank, and emptied is a blank again', () => {
    const body = bodyOf('We need someone who knows SQL.');
    expect(body.text).toContain('[the company]');
    const named = renamed(body, 'company', 'Acme');
    expect(named.text).not.toContain('[the company]');
    expect(renamed(named, 'company', t.gaps.company).text).toBe(body.text);
  });

  test('a new tone keeps the names in the boxes, an emptied one too', () => {
    const draft = draftLetter(RESUME, POST, 'warm', t.tones.warm, t.gaps, {
      company: '',
      role: 'BI Developer',
    });
    expect(draft.paragraphs[0]).toContain('BI Developer role at [the company]');
    expect(draft.facts.readCompany).toBe('Globex');
  });

  test('a blank line starts a paragraph', () => {
    expect(paragraphsOf('One\nstill one\n \nTwo')).toEqual(['One\nstill one', 'Two']);
  });
});

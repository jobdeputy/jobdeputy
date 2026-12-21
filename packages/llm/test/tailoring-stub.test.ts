import { describe, expect, it } from 'vitest';
import { writeCoverLetter } from '../src/tasks/cover-letter.js';
import { extractJobKeywords } from '../src/tasks/job-keywords.js';
import { structureResume } from '../src/tasks/structure-resume.js';
import { tailorResume } from '../src/tasks/tailor-resume.js';
import { stubKeywords, stubTailor, stubTailoringSource } from '../src/tasks/tailoring-stub.js';

// The dev stub (integration tests) through the real task functions: a whole tailoring run
// with no provider, the way the deployed worker makes it.
const text = [
  'Sam Example',
  'Backend developer',
  'Software Engineer, Example Logistics',
  '• Built REST APIs in TypeScript.',
  'Skills: TypeScript, Node.js',
  'Education: University of Example',
].join('\n');

describe('stubTailoringSource', () => {
  it('structures, lists keywords, and tailors honestly, one call each', async () => {
    const source = stubTailoringSource('stub-model');
    const structured = await structureResume(text, 'Profile Name', source);
    expect(structured.result.status).toBe('ok');
    expect(structured.grounded?.rejections).toBe(0);
    const base = structured.grounded?.resume;
    expect(base).toMatchObject({
      contact: { name: 'Sam Example', headline: 'Backend developer' },
      skills: [{ group: 'Skills', items: ['TypeScript', 'Node.js'] }],
      experience: [
        {
          id: 'e1',
          title: 'Software Engineer',
          employer: 'Example Logistics',
          bullets: ['Built REST APIs in TypeScript.'],
        },
      ],
      education: [{ id: 'd1', school: 'University of Example' }],
    });
    if (!base) throw new Error('no base');

    const keywords = await extractJobKeywords(
      [
        {
          title: 'Backend Engineer',
          description: 'Build the APIs of Example Test Co.\nTypeScript\nAWS',
        },
      ],
      source,
    );
    expect(keywords.keywords[0]?.map((k) => k.term)).toEqual([
      'Backend Engineer',
      'APIs',
      'TypeScript',
      'AWS',
    ]);

    const run = await tailorResume(
      {
        company: 'Example Test Co',
        base,
        evidence: [],
        jobs: [{ id: 'j1', title: 'Backend Engineer', keywords: keywords.keywords[0] ?? [] }],
      },
      source,
    );
    expect(run.attempts).toHaveLength(1);
    expect(run.best?.issues).toEqual([]);
    expect(run.status).toBe('partial');
    expect(run.best?.scores).toEqual([
      expect.objectContaining({ base: 55, tailored: 55, missingProven: [] }),
    ]);

    // PR D: a cover letter that passes every honesty check on its first call.
    const letter = await writeCoverLetter(
      {
        company: 'Example Test Co',
        resume: base,
        evidence: [],
        job: {
          title: 'Backend Engineer',
          description: 'Build the APIs of Example Test Co.\nTypeScript\nAWS',
          keywords: keywords.keywords[0] ?? [],
        },
      },
      source,
    );
    expect(letter.attempts.map((a) => a.issues)).toEqual([[]]);
    expect(letter.status).toBe('ok');
    expect(letter.best?.paragraphs?.[0]).toBe(
      'I am writing to apply for the Backend Engineer role at Example Test Co. The role fits the work I have done so far, and I would like to bring that work to your team.',
    );
    expect(letter.best?.paragraphs?.join(' ')).toContain('Built REST APIs in TypeScript.');
  });

  it('writes a letter within 200–400 words even from a résumé with no bullets or skills', async () => {
    const letter = await writeCoverLetter(
      {
        company: 'Example Test Co',
        resume: {
          contact: { name: 'Sam Example', links: [] },
          skills: [],
          experience: [{ id: 'e1', title: 'Engineer', employer: 'Example Logistics', bullets: [] }],
          education: [],
          certifications: [],
          projects: [],
        },
        evidence: [],
        job: { title: 'Backend Engineer', description: '', keywords: [] },
      },
      stubTailoringSource('stub-model'),
    );
    expect(letter.attempts.map((a) => a.issues)).toEqual([[]]);
    expect(letter.status).toBe('ok');
  });
});

describe('stubKeywords', () => {
  const prompt = (description: string) =>
    `<data name="jobs">\nid: j1\ntitle: Engineer\ndescription: ${description}\n</data>`;
  const terms = (description: string) => stubKeywords(prompt(description)).j1.map((k) => k.term);

  it('lists words with two capitals, once each', () => {
    expect(terms('AWS and TypeScript, AWS again; Python, iOS, S3 and EC2x')).toEqual([
      'Engineer',
      'AWS',
      'TypeScript',
    ]);
  });

  it('stays fast on a posting built to slow its word search down', () => {
    const started = performance.now();
    expect(terms(`${'A'.repeat(50_000)}1`)).toEqual(['Engineer']);
    expect(performance.now() - started).toBeLessThan(200);
  });
});

describe('stubTailor', () => {
  const skills = (lines: string[]) =>
    stubTailor(`<data name="resume">\n${lines.join('\n')}\n</data>`).skills;

  it('reads the skill groups under skills: and nothing after them', () => {
    expect(
      skills([
        'headline: Developer',
        'skills:',
        '  Languages: TypeScript, Go',
        '  no group here',
        '  Tools: CI: Actions, Git',
        'e1: Engineer',
        '  - Built: an API',
      ]),
    ).toEqual([
      { group: 'Languages', items: ['TypeScript', 'Go'] },
      { group: 'Tools', items: ['CI: Actions', 'Git'] },
    ]);
    expect(skills(['headline: Developer'])).toEqual([]);
  });

  it('stays fast on a résumé built to slow its skills search down', () => {
    const started = performance.now();
    expect(skills(['skills:', `  ${'a: a'.repeat(50_000)}`])).toHaveLength(1);
    expect(performance.now() - started).toBeLessThan(200);
  });
});

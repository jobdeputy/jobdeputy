import { JOB_KEYWORDS_PROMPT, matchScore } from '@jobdeputy/shared/match-score';
import { resumeFindings } from '@jobdeputy/shared/resume-findings';
import { describe, expect, it } from 'vitest';
import {
  draftKeywords,
  MIN_WORD_LIST_SKILLS,
  wordListKeywords,
  wordListSkills,
} from '../src/skill-keywords.js';

const POSTING =
  'Backend engineer. You will build services in Golang on Kubernetes and AWS, with PostgreSQL. Nice to have: Kafka.';

describe('wordListKeywords (#611)', () => {
  it('lists the skills the IT word list finds, as hard skills not marked required', () => {
    expect(wordListKeywords(POSTING)).toEqual([
      { term: 'Go', kind: 'hard_skill', required: false },
      { term: 'PostgreSQL', kind: 'hard_skill', required: false },
      { term: 'Kafka', kind: 'hard_skill', required: false },
      { term: 'AWS', kind: 'hard_skill', required: false },
      { term: 'Kubernetes', kind: 'hard_skill', required: false },
    ]);
  });

  it('gives none under the floor: too few skills to mean anything', () => {
    expect(MIN_WORD_LIST_SKILLS).toBe(3);
    expect(wordListKeywords('Registered nurse. Java and Python a plus.')).toBeUndefined();
    expect(wordListKeywords('Java, Python and SQL.')).toHaveLength(3);
    expect(wordListKeywords('')).toBeUndefined();
  });

  it('names the skills alone, under the floor too (#1023)', () => {
    expect(wordListSkills('Registered nurse. Java and Python a plus.')).toEqual(['Java', 'Python']);
    expect(wordListSkills('ASP.NET services in C#.')).toEqual(['C#']);
    expect(wordListSkills('')).toEqual([]);
  });

  it('keeps only names the score code finds in the posting, so the résumé is matched alike', () => {
    // The list reads ".NET" in "ASP.NET", but the score code reads "ASP.NET" as its own name.
    const terms = wordListKeywords('ASP.NET services in C#, SQL and Azure.')?.map((k) => k.term);
    expect(terms).toEqual(['C#', 'SQL', 'Azure']);
  });

  it('scores a résumé by the share of those skills it shows', () => {
    const keywords = wordListKeywords(POSTING) ?? [];
    const score = matchScore(keywords, 'Go developer: Kubernetes, AWS, Postgres.');
    expect(score.score).toBe(80);
    expect(score.missing.map((k) => k.term)).toEqual(['Kafka']);
  });
});

describe('draftKeywords (#611)', () => {
  const ai = [{ term: 'Rust', kind: 'hard_skill' as const, required: true }];

  it("uses the job's current AI keywords first", () => {
    expect(
      draftKeywords({
        description: POSTING,
        descriptionHash: 'h1',
        keywords: { descriptionHash: 'h1', promptVersion: JOB_KEYWORDS_PROMPT, terms: ai },
      }),
    ).toEqual({ terms: ai, source: 'ai' });
  });

  it('uses the word list when the AI keywords are missing or not current', () => {
    for (const keywords of [
      undefined,
      { descriptionHash: 'old', promptVersion: JOB_KEYWORDS_PROMPT, terms: ai },
      { descriptionHash: 'h1', promptVersion: 'job-keywords@v1', terms: ai },
    ]) {
      const got = draftKeywords({
        description: POSTING,
        descriptionHash: 'h1',
        ...(keywords ? { keywords } : {}),
      });
      expect(got?.source).toBe('word_list');
      expect(got?.terms.map((k) => k.term)).toContain('Kubernetes');
    }
  });

  it('gives none without a description or with too few skills', () => {
    expect(draftKeywords({})).toBeUndefined();
    expect(draftKeywords({ description: 'Warehouse associate, forklift.' })).toBeUndefined();
  });
});

describe('the word list in a résumé check (#1022)', () => {
  it('names the skills a job shows and the skills section leaves out', () => {
    const { findings } = resumeFindings(
      {
        contact: { name: 'Sam Example', links: [] },
        skills: [{ group: 'Tools', items: ['K8s'] }],
        experience: [
          {
            id: 'e1',
            employer: 'Example Logistics',
            title: 'Backend Engineer',
            bullets: ['Moved 3 services from PostgreSQL to Kafka on Kubernetes'],
          },
        ],
        education: [],
        certifications: [],
        projects: [],
      },
      { now: new Date('2026-06-15'), skillsIn: wordListSkills },
    );
    expect(findings.find((f) => f.id === 'skills-not-listed')?.data).toEqual({
      count: 2,
      names: ['PostgreSQL', 'Kafka'],
    });
    expect(findings.some((f) => f.id === 'skills-not-shown')).toBe(false);
  });
});

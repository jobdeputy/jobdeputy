import { describe, expect, it } from 'vitest';
import {
  atsReport,
  countAtsCheck,
  FREE_ATS_CHECKS,
  formatChecks,
  healthScore,
  jobKeywords,
  usedAtsChecks,
  writingChecks,
} from '@/lib/ats-check.ts';
import { docxLayout } from '@/lib/ats-file.ts';
import { FAKE_RESUME, fakeDocx } from './fake-docx.ts';

const RESUME_BULLETS = FAKE_RESUME.join('\n');

const JOB = `Senior Backend Engineer
We build payments infrastructure.

Requirements:
- 5+ years of Python and PostgreSQL
- Experience with AWS and Docker
- Bachelor's degree in Computer Science

Nice to have:
- Kubernetes
- AWS Certified Solutions Architect`;

const RESUME = `Sam Example
sam@example.com · +1 555 010 0199

Experience
Backend Engineer, Acme (2019 – present)
Built Python services on AWS with PostgreSQL and Docker.

Education
Bachelor's degree in Computer Science, 2018

Skills
Python, PostgreSQL, AWS, Docker`;

describe('jobKeywords (#561)', () => {
  it('finds skills, a degree, a certification and the title, without AI', () => {
    const keywords = jobKeywords(JOB);
    const byTerm = Object.fromEntries(keywords.map((k) => [k.term, k]));
    expect(byTerm.Python).toMatchObject({ kind: 'hard_skill', required: true });
    expect(byTerm.Kubernetes).toMatchObject({ kind: 'hard_skill', required: false });
    expect(byTerm['AWS Certified']).toMatchObject({ kind: 'certification', required: false });
    expect(byTerm["Bachelor's degree"]).toMatchObject({ kind: 'education', required: true });
    expect(byTerm['Senior Backend Engineer']).toMatchObject({ kind: 'title' });
  });

  it('counts every skill as required in a post with no headings', () => {
    const keywords = jobKeywords('We use Python and Kubernetes every day.');
    expect(keywords.filter((k) => k.kind === 'hard_skill').every((k) => k.required)).toBe(true);
  });

  it('takes no sentence as a title', () => {
    expect(jobKeywords('We are hiring a great engineer.').some((k) => k.kind === 'title')).toBe(
      false,
    );
  });
});

describe('atsReport (#561)', () => {
  it('scores the résumé, lists what is missing and passes at 80', () => {
    const report = atsReport(RESUME, JOB);
    expect(report.missing.map((k) => k.term)).toContain('Kubernetes');
    expect(report.matched.map((k) => k.term)).toEqual(
      expect.arrayContaining(['Python', 'PostgreSQL', 'AWS', 'Docker']),
    );
    expect(report.score).toBeGreaterThan(0);
    expect(report.passes).toBe((report.score ?? 0) >= 80);
  });

  it('gives no score for a post with nothing to look for', () => {
    expect(atsReport(RESUME, 'Join our friendly team.').score).toBeNull();
  });

  it('flags a keyword repeated past the cap (stuffing)', () => {
    const stuffed = `${RESUME}\nPython Python Python Python Python`;
    expect(atsReport(stuffed, JOB).stuffed).toContain('Python');
  });
});

describe('formatChecks (#561)', () => {
  it('passes headings, email, phone and dates, and flags a short résumé', () => {
    const checks = Object.fromEntries(formatChecks(RESUME).map((c) => [c.id, c.ok]));
    expect(checks).toMatchObject({ headings: true, email: true, phone: true, dates: true });
    expect(checks.length).toBe(false);
  });

  it('flags missing headings and contact details', () => {
    const checks = Object.fromEntries(formatChecks('Just some text').map((c) => [c.id, c.ok]));
    expect(checks).toMatchObject({ headings: false, email: false, phone: false, dates: false });
  });
});

describe('the free-check limit (#561)', () => {
  const store = () => {
    const data = new Map<string, string>();
    return {
      getItem: (k: string) => data.get(k) ?? null,
      setItem: (k: string, v: string) => void data.set(k, v),
    };
  };

  it('counts checks in the browser, from zero', () => {
    const s = store();
    expect(usedAtsChecks(s)).toBe(0);
    expect(countAtsCheck(s)).toBe(1);
    expect(countAtsCheck(s)).toBe(2);
    expect(usedAtsChecks(s)).toBe(2);
    expect(FREE_ATS_CHECKS).toBe(3);
  });

  it('still lets the check run without storage (private browsing)', () => {
    const broken = {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('blocked');
      },
    };
    expect(usedAtsChecks(broken)).toBe(0);
    expect(countAtsCheck(broken)).toBe(1);
  });
});

describe('writing checks and health (#561)', () => {
  it('passes strong bullets: verbs, numbers, no "I", no clichés', () => {
    const checks = Object.fromEntries(writingChecks(RESUME_BULLETS).map((c) => [c.id, c.ok]));
    expect(checks).toEqual({
      verbs: true,
      numbers: true,
      firstPerson: true,
      cliches: true,
      longBullets: true,
    });
  });

  it('flags weak bullets, with the lines to fix', () => {
    const weak = '- I was responsible for the website\n- Helped the team as a team player';
    const checks = Object.fromEntries(writingChecks(weak).map((c) => [c.id, c]));
    expect(checks.verbs?.ok).toBe(false);
    expect(checks.numbers?.ok).toBe(false);
    expect(checks.firstPerson?.examples).toEqual(['I was responsible for the website']);
    expect(checks.cliches?.examples).toEqual(['team player', 'responsible for']);
  });

  it('scores health from the checks, and with no job post gives no match score', () => {
    expect(healthScore([true, true, false, false])).toBe(50);
    const report = atsReport(RESUME, '   ', ['tables']);
    expect(report.resumeOnly).toBe(true);
    expect(report.score).toBeNull();
    expect(report.health).toBeLessThan(atsReport(RESUME, '').health);
  });
});

describe('docxLayout (#561)', () => {
  it('finds a table and contact details in the page header', async () => {
    const bytes = fakeDocx(FAKE_RESUME, { table: true, headerEmail: true });
    expect(await docxLayout(bytes)).toEqual(['tables', 'headerContact']);
  });

  it('finds nothing in a plain résumé', async () => {
    expect(await docxLayout(fakeDocx(FAKE_RESUME))).toEqual([]);
  });
});

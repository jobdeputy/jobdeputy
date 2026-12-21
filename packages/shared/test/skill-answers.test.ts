import { describe, expect, it } from 'vitest';
import {
  learningForJob,
  newSkillAnswersInput,
  openAnswers,
  type SkillAnswer,
  skillKey,
  sortMissing,
} from '../src/skill-answers.js';

const AT = '2026-12-20T00:00:00.000Z';
const JOB = 'a'.repeat(32);
const answers: SkillAnswer[] = [
  { skill: 'Kubernetes', answer: 'learning', jobIds: [JOB], at: AT },
  { skill: 'Terraform', answer: 'learning', jobIds: [], at: AT },
  { skill: 'PHP', answer: 'not_for_me', at: AT },
];

describe('skill answers (#614)', () => {
  it('sorts a score’s missing keywords by what the person answered, the score unchanged', () => {
    const score = {
      tailored: 40,
      missingProven: ['Go'],
      missingUnproven: ['K8s', 'PHP', 'Rust', 'Kafka'],
    };
    expect(sortMissing(score, answers, ['Rust'])).toEqual({
      tailored: 40,
      // Rust is on the profile now: shown true, so never asked again.
      missingProven: ['Go', 'Rust'],
      missingUnproven: ['Kafka'],
      // Matched as the score matches names. Never among the proven.
      missingLearning: ['K8s'],
    });
  });

  it('a skill the profile holds ends its answer: having it wins', () => {
    expect(openAnswers(answers, ['Kubernetes', 'PHP']).map((a) => a.skill)).toEqual(['Terraform']);
    expect(
      sortMissing({ missingProven: [], missingUnproven: ['K8s'] }, answers, ['Kubernetes'])
        .missingProven,
    ).toEqual(['K8s']);
  });

  it('gives an offer’s job the learning skills kept with it or asked by it, never a held one', () => {
    const job = { jobId: JOB, asked: ['terraform', 'PHP', 'Rust'] };
    expect(learningForJob(answers, job, [])).toEqual(['Kubernetes', 'Terraform']);
    expect(learningForJob(answers, job, ['Terraform'])).toEqual(['Kubernetes']);
    expect(learningForJob(answers, { jobId: 'b'.repeat(32), asked: [] }, [])).toEqual([]);
  });

  it('keys a name with nothing the score reads by its text, and refuses "have" as an answer', () => {
    expect(skillKey('K8s')).toBe(skillKey('Kubernetes'));
    // Alone, "go" is the language, never the verb the score passes over.
    expect(skillKey('go')).toBe(skillKey('Go'));
    expect(openAnswers([{ skill: 'Go', answer: 'learning', at: AT }], ['go'])).toEqual([]);
    expect(skillKey('日本語')).not.toBe('');
    const have = { answers: [{ skill: 'Go', answer: 'have' }] };
    expect(newSkillAnswersInput.safeParse(have).success).toBe(false);
  });
});

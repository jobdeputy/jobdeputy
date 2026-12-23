import { describe, expect, it } from 'vitest';
import {
  type JobFacts,
  type JobStage,
  jobNextStep,
  type MainAction,
} from '../src/components/jobs/job-next-step.ts';

/** A job with a link, its posting open, free résumés left, and nothing made yet. */
const JOB: JobFacts = {
  applied: false,
  asking: false,
  closed: false,
  hasLink: true,
  cooling: false,
  resumes: 'read',
  working: false,
  failed: false,
  canTailor: true,
};
const looked = { looked: true, below: false };

describe('where a job stands, and its one next step (#854)', () => {
  it.each<[string, Partial<JobFacts>, JobStage, MainAction | null]>([
    ['nothing made yet', {}, 'new', 'tailor'],
    ['its résumés being read', { resumes: 'loading' }, 'loading', null],
    ['its résumés not read', { resumes: 'unread' }, 'unread', 'read-again'],
    ['a run at work', { working: true }, 'tailoring', null],
    ['a re-tailor at work, a résumé kept', { working: true, resume: looked }, 'tailoring', null],
    ['a run failed', { failed: true }, 'failed', 'try-again'],
    ['a résumé not looked at', { resume: { looked: false, below: false } }, 'review', 'review'],
    ['a résumé below the line', { resume: { looked: true, below: true } }, 'review', 'review'],
    ['a résumé looked at', { resume: looked }, 'ready', 'apply'],
    ['a re-tailor failed, a résumé kept', { failed: true, resume: looked }, 'ready', 'apply'],
    ['no runs left, but a résumé', { canTailor: false, resume: looked }, 'ready', 'apply'],
    ['ready, in the company’s cooldown', { cooling: true, resume: looked }, 'cooling', 'apply'],
    ['new, in the company’s cooldown', { cooling: true }, 'new', 'tailor'],
    ['ready, without a link', { hasLink: false, resume: looked }, 'no-link', 'applied'],
    ['a draft to read', { draft: { looked: false } }, 'draft', 'review-draft'],
    ['a draft read', { draft: { looked: true } }, 'draft-read', 'use-draft'],
    ['a draft beside a résumé', { draft: { looked: false }, resume: looked }, 'ready', 'apply'],
    [
      'no runs left, but a draft',
      { canTailor: false, draft: { looked: true } },
      'draft-read',
      'use-draft',
    ],
    ['no runs left', { canTailor: false }, 'no-allowance', 'own-key'],
    [
      'no runs left, the last failed',
      { canTailor: false, failed: true },
      'no-allowance',
      'own-key',
    ],
    ['the employer’s site opened', { asking: true }, 'asking', 'applied'],
    ['the site opened while a run works', { asking: true, working: true }, 'asking', 'applied'],
    ['closed', { closed: true, resume: looked }, 'closed', 'other-jobs'],
    ['closed, its site opened before', { closed: true, asking: true }, 'asking', 'applied'],
    ['applied to', { applied: true }, 'applied', null],
    ['applied to, closed since', { applied: true, closed: true, resume: looked }, 'applied', null],
  ])('%s', (_, facts, stage, main) => {
    expect(jobNextStep({ ...JOB, ...facts })).toEqual({ stage, main });
  });
});

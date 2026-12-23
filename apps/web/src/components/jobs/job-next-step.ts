/**
 * #854: where a job stands, and the one next step: worked out from what the pane already has, by
 * fixed rules (no AI call, nothing stored). The words are `copy.matchesPage.next`; the pane
 * (`next-step.tsx`) draws the stage and its one main button.
 */

export type JobStage =
  /** Applied to, at any later stage: the follow-up is the pane's own, nothing to apply with. */
  | 'applied'
  /** The employer's site was opened from here: did they apply? */
  | 'asking'
  /** The posting is gone, or the employer closed it. */
  | 'closed'
  /** The company's résumés are being read. */
  | 'loading'
  /** They could not be read. */
  | 'unread'
  /** A résumé is being made. */
  | 'tailoring'
  /** A tailored résumé to look at, or one below the ready line. */
  | 'review'
  /** Ready to apply, on the employer's site. */
  | 'ready'
  /** Ready, but the company had the most applications for now. */
  | 'cooling'
  /** Ready, for a job the person added without a link: they apply where they found it. */
  | 'no-link'
  /** An assistant's draft to read, then one read: to use. */
  | 'draft'
  | 'draft-read'
  /** No free résumé left this month, and no AI key of their own in use. */
  | 'no-allowance'
  /** The last tailoring didn't finish, and there is no earlier résumé. */
  | 'failed'
  /** Nothing made yet. */
  | 'new';

/** The one main button, by what it does. */
export type MainAction =
  | 'tailor'
  | 'try-again'
  | 'review'
  | 'review-draft'
  | 'use-draft'
  | 'apply'
  | 'applied'
  | 'own-key'
  | 'read-again'
  | 'other-jobs';

export interface JobFacts {
  /** Its stage is `applied` or later. */
  applied: boolean;
  /** "Did you apply?" is waiting for an answer (known while the pane is open only). */
  asking: boolean;
  closed: boolean;
  /** Somewhere to apply: the job's apply page, or its posting. */
  hasLink: boolean;
  /** The company's cooldown is on (0013). */
  cooling: boolean;
  /** The company's résumés: being read, not read, or what they are now. */
  resumes: 'loading' | 'unread' | 'read';
  /** A run is at work. */
  working: boolean;
  /** The newest run ended failed. */
  failed: boolean;
  /** The newest ready résumé: whether they have looked at it, and if it is short of the 80% line. */
  resume?: { looked: boolean; below: boolean } | undefined;
  /** An assistant's draft waiting to be used. */
  draft?: { looked: boolean } | undefined;
  /** A run can start: a free one is left, or the person's own key makes it. */
  canTailor: boolean;
}

const MAIN: Record<JobStage, MainAction | null> = {
  applied: null,
  asking: 'applied',
  closed: 'other-jobs',
  loading: null,
  unread: 'read-again',
  tailoring: null,
  review: 'review',
  ready: 'apply',
  // The same button, unavailable: it says why and until when, and comes back by itself.
  cooling: 'apply',
  'no-link': 'applied',
  draft: 'review-draft',
  'draft-read': 'use-draft',
  'no-allowance': 'own-key',
  failed: 'try-again',
  new: 'tailor',
};

function stageOf(job: JobFacts): JobStage {
  if (job.applied) return 'applied';
  if (job.asking) return 'asking';
  if (job.closed) return 'closed';
  if (job.resumes !== 'read') return job.resumes;
  if (job.working) return 'tailoring';
  if (job.resume) {
    if (!job.resume.looked || job.resume.below) return 'review';
    if (job.cooling) return 'cooling';
    return job.hasLink ? 'ready' : 'no-link';
  }
  if (job.draft) return job.draft.looked ? 'draft-read' : 'draft';
  if (!job.canTailor) return 'no-allowance';
  return job.failed ? 'failed' : 'new';
}

export function jobNextStep(job: JobFacts): { stage: JobStage; main: MainAction | null } {
  const stage = stageOf(job);
  return { stage, main: MAIN[stage] };
}

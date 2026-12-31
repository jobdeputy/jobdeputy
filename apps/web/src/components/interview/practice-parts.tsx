import { useMemo, useState } from 'react';
import { AI_MODEL_PATH, openPlace } from '@/components/app-shell.tsx';
import { NoKey } from '@/components/chat/key-guide.tsx';
import { type ChatKey, KeyState } from '@/components/chat/key-states.tsx';
import { type ChatStep, type ProblemsOf, problemWords } from '@/components/chat/words.ts';
import { Button } from '@/components/ui/button.tsx';
import { copy, fill } from '@/copy/index.ts';
import { companyName, type JobSummary } from '@/lib/api/jobs.ts';
import { useAuth } from '@/lib/auth/index.ts';
import { rememberReturnTo } from '@/lib/auth/return-to.ts';
import type { ChatProblem } from '@/lib/chat/conversation.ts';

/** #1213: what interview practice's screens share. */
const text = copy.practicePage;

export const PRACTICE_BOX =
  'grid min-w-0 content-start gap-4 rounded-[22px] border border-line-soft bg-surface p-5 shadow-panel sm:p-6';

/**
 * The résumé the questions are made from: the one sent, where the application says which, else the
 * default one (what was sent may be another: it wasn't saved).
 */
export function resumeUsed(job: JobSummary) {
  return job.appliedResumeId
    ? fill(text.resume.tailored, { company: companyName(job) })
    : text.resume.usual;
}

const STEPS: Readonly<Record<string, ChatStep>> = {
  'practice-needs-own-key': 'key',
  'practice-key-invalid': 'key',
  'practice-needs-agreement': 'none',
  'practice-key-rejected': 'key',
  'practice-model-not-found': 'key',
  'practice-no-credit': 'key',
  'practice-model-refused': 'key',
  'practice-model-unsupported': 'key',
  'practice-too-long': 'key',
  'practice-no-answer': 'key',
  'practice-no-job': 'none',
  'practice-no-posting': 'none',
  'practice-no-resume': 'none',
  'practice-resume-not-read': 'none',
  'practice-daily-limit': 'none',
  'account-deleted': 'none',
  'signed-out': 'sign-in',
};
const PRACTICE: ProblemsOf = { name: 'practice', words: text.problems, steps: STEPS };

/** Why the last step gave nothing, or not all of it, and where to put it right. */
export function PracticeProblem({ problem }: { problem: ChatProblem }) {
  const auth = useAuth();
  const [failed, setFailed] = useState(false);
  // Once: a wait counted down in an alert would be read out again at every letter typed.
  const { words, step } = useMemo(() => problemWords(problem, Date.now(), PRACTICE), [problem]);
  return (
    <div
      role="alert"
      className="grid w-full justify-items-start gap-3 rounded-[22px] border border-line-strong bg-surface p-5 text-start"
    >
      <p className="m-0 text-[0.9375rem] leading-normal font-[650] text-danger-ink">
        {failed ? copy.chat.signInFailed : words}
      </p>
      {step === 'key' && (
        <Button asChild variant="outline" className="min-h-11">
          <a href={AI_MODEL_PATH} onClick={(event) => openPlace(event, AI_MODEL_PATH)}>
            {copy.chat.toKey}
          </a>
        </Button>
      )}
      {step === 'sign-in' && (
        <Button
          variant="outline"
          className="min-h-11"
          onClick={() => {
            rememberReturnTo(window.location.pathname + window.location.search);
            auth.signInAgain().catch(() => setFailed(true));
          }}
        >
          {copy.chat.signIn}
        </Button>
      )}
    </div>
  );
}

/** What the person's key still needs before they can practise, or go on. */
export function PracticeKey({ found, onAgreed }: { found: ChatKey; onAgreed: () => void }) {
  if (found.state === 'none') {
    return (
      <section aria-labelledby="practice-key" className="grid gap-3">
        <h2 id="practice-key" className="m-0 text-center text-xl font-[700] tracking-[-0.02em]">
          {text.noKey}
        </h2>
        <NoKey onOpen={openPlace} />
      </section>
    );
  }
  return <KeyState use="practice" found={found} onOpen={openPlace} onAgreed={onAgreed} />;
}

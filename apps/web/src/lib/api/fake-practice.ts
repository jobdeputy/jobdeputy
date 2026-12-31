import {
  PRACTICE_KINDS,
  type PracticeEvent,
  type PracticeQuestion,
  type PracticeRequest,
  practiceRequest,
} from '@jobdeputy/shared/practice';
import type { AiKey, AiSettings } from './ai.ts';
import type { ApiClient } from './client.ts';
import type { JobSummary } from './jobs.ts';

/**
 * #1213: the test build's interview practice, beside its chat (`fake-chat.ts`, whose switches it
 * shares): the same contract and refusals as apps/api/src/practice.ts, and canned answers.
 */
export const FAKE_QUESTIONS: readonly PracticeQuestion[] = [
  'Tell me about a service you built that many people relied on. What was your part in it?',
  'It’s your first week, and a release has slowed the site down. What would you do first?',
  'This job asks for Kubernetes, which isn’t on your résumé. How would you get up to speed?',
  'Tell me about a time you and a teammate disagreed about a design. How did it end?',
  'A deadline can’t move, and the work won’t fit. What would you tell the team?',
  'You haven’t led a team before. What makes you ready to guide newer engineers here?',
].map((question, at) => ({ kind: PRACTICE_KINDS[at % 3] ?? 'did', question }));

const FEEDBACK = {
  worked: ['You said clearly what you did yourself, ', 'and why it mattered.'],
  stronger: ['Finish with the result: ', 'what changed, and how you knew it had worked.'],
  job: ['The posting puts reliability first. ', 'Say how you kept the service running.'],
} as const;

export const FAKE_POINTS = {
  well: ['You explain your own part clearly.', 'You give a real example each time.'],
  work: ['End each answer with a result.', 'Prepare one short story about Kubernetes.'],
} as const;

const done: PracticeEvent = { type: 'done', usage: { inputTokens: 5200, outputTokens: 300 } };

function answerOf({ step }: PracticeRequest): PracticeEvent[] {
  if (step === 'questions') {
    return FAKE_QUESTIONS.map((question) => ({ type: 'question', question }));
  }
  if (step === 'feedback') {
    return (['worked', 'stronger', 'job'] as const).flatMap((part) =>
      FEEDBACK[part].map((text): PracticeEvent => ({ type: 'part', part, text })),
    );
  }
  return (['well', 'work'] as const).flatMap((list) =>
    FAKE_POINTS[list].map((text): PracticeEvent => ({ type: 'point', list, text })),
  );
}

/** A refusal before the answer, by its `code`; any other code comes in the middle of it. */
export const PRACTICE_REFUSALS: Readonly<Record<string, number>> = {
  'practice-needs-own-key': 422,
  'practice-key-checking': 422,
  'practice-key-invalid': 422,
  'practice-needs-agreement': 422,
  'practice-no-job': 404,
  'practice-no-posting': 422,
  'practice-no-resume': 422,
  'practice-resume-not-read': 409,
  'practice-minute-limit': 429,
  'practice-daily-limit': 429,
};

/** Why the step is refused, as the endpoint says it; or its events, and whether it is held open. */
export async function fakePractice(
  api: ApiClient,
  body: unknown,
  how: string | null,
): Promise<{ status: number; code?: string } | { events: PracticeEvent[]; held: boolean }> {
  const { data: request } = practiceRequest.safeParse(body);
  if (!request) return { status: 400 };
  const refuse = (code: string) => ({ status: PRACTICE_REFUSALS[code] ?? 500, code });
  if (how && how in PRACTICE_REFUSALS) return refuse(how);
  const [{ keys }, { defaultSource }, { jobs }] = await Promise.all([
    api.request<{ keys: AiKey[] }>('GET', '/me/ai-keys'),
    api.request<AiSettings>('GET', '/me/ai-settings'),
    api.request<{ jobs: JobSummary[] }>('GET', '/me/applications?limit=50'),
  ]);
  const key = keys.find((each) => each.provider === defaultSource);
  if (!key) return refuse('practice-needs-own-key');
  if (key.status === 'checking') return refuse('practice-key-checking');
  if (key.status === 'invalid') return refuse('practice-key-invalid');
  if (!key.practiceConsentAt) return refuse('practice-needs-agreement');
  if (!jobs.some((job) => job.jobId === request.jobId)) return refuse('practice-no-job');

  const all = answerOf(request);
  const some = all.slice(0, 3);
  switch (how) {
    case null:
      return { events: [...all, done], held: false };
    case 'slow':
      return { events: some, held: true };
    case 'cut-off':
      return { events: some, held: false };
    case 'partial':
    case 'cut_short':
      return { events: [...some, { type: 'notice', notice: how }, done], held: false };
    default: {
      // A provider that refuses says nothing first; one that breaks off has.
      const before = how === 'practice-unavailable' ? some : [];
      const problem = { title: how, status: 503, code: how };
      return { events: [...before, { type: 'error', problem }], held: false };
    }
  }
}

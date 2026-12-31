import {
  type ChatChange,
  type ChatEvent,
  chatRequest,
  encodeStreamEvent,
} from '@jobdeputy/shared/chat';
import { PRACTICE_PATH } from '@jobdeputy/shared/practice';
import type { ChatEndpoint } from '../chat/stream.ts';
import type { AiKey, AiSettings } from './ai.ts';
import type { SavedAnswers } from './answers.ts';
import type { ApiClient } from './client.ts';
import { fakePractice } from './fake-practice.ts';
import type { JobSummary, Matches } from './jobs.ts';
import type { Role } from './roles.ts';

/**
 * #857: the test build's in-app chat, beside its API (`fake.ts`): the same contract and refusals as
 * apps/api/src/chat.ts, and a canned answer in several parts. Two switches in the tab's storage
 * (screenshots, e2e): whether the site has the chat at all, as `/config.json` says it (off, as in
 * prod, unless set), and how the next answers go (`FakeAnswer`).
 */
const ON_KEY = 'jobdeputy.fake-chat.on';
const ANSWER_KEY = 'jobdeputy.fake-chat.answer';

export const fakeChatOn = () => globalThis.sessionStorage?.getItem(ON_KEY) === '1';

/**
 * How an answer goes: whole when unset. `slow` holds after its first parts until it is stopped;
 * `cut-off` ends without its end; `signed-out` is API Gateway's own 401; `thinking` says nothing;
 * a notice's name comes with that notice; `job-link` links to a job's page; `card-stage`,
 * `card-roles` and `card-search` suggest a change to what is saved now. After `card-changed` the
 * same setting is saved elsewhere, as from another tab, and `card-full` is for a job whose company
 * takes no more applications for now (the "cooling" board): its save is refused. Anything else is a
 * problem's `code`: a refusal's before the answer, a provider's in the middle of it.
 */
export type FakeAnswer =
  | 'slow'
  | 'cut-off'
  | 'signed-out'
  | 'thinking'
  | 'partial'
  | 'cut_short'
  | 'job-link'
  | 'card-stage'
  | 'card-roles'
  | 'card-search'
  | 'card-changed'
  | 'card-full'
  | (string & {});

const REFUSALS: Readonly<Record<string, number>> = {
  'chat-needs-own-key': 422,
  'chat-key-checking': 422,
  'chat-key-invalid': 422,
  'chat-needs-agreement': 422,
  'chat-minute-limit': 429,
  'chat-daily-limit': 429,
  'cost-paused': 429,
};

/** The canned answer: a list, bold, and a link to one of the app's own pages. */
export const fakeAnswerParts = (origin: string): string[] => [
  'Two jobs fit you best',
  ' today:\n\n1. **Senior Backend',
  ' Engineer** at Acme: you have 5 of its 6 main skills.\n',
  '2. **Platform Engineer** at Globex: it asks for Kubernetes, which isn’t on your profile.\n\n',
  `Both are open to applications. See them in ${origin}/mat`,
  'ches.',
];

/** A job's address in the canned `job-link` answer, and one like it that no lookup gave. */
export const FAKE_JOB_LINK = 'https://boards.greenhouse.io/acme/jobs/4567';

/** What the endpoint's own checks make of a suggestion (apps/api/src/chat-changes.ts). */
async function fakeChange(api: ApiClient, how: string): Promise<ChatChange | undefined> {
  if (how === 'card-roles') {
    const { roles } = await api.request<{ roles: Role[] }>('GET', '/me/roles');
    const before = roles.map(({ roleId, title, version }) => ({ roleId, title, version }));
    const kept = before.map((role) => role.title);
    // The last goes where there are several: the card says so.
    const stay = kept.length > 1 ? kept.slice(0, -1) : kept;
    return { kind: 'roles', before, after: [...stay, 'Site Reliability Engineer'] };
  }
  if (how === 'card-search' || how === 'card-changed') {
    const saved = await api.request<SavedAnswers>('GET', '/me/preferences/search');
    const { minSalary = null, locations = [] } = saved as Partial<
      Extract<ChatChange, { kind: 'search' }>['before']
    >;
    const pay = { amount: 150_000, currency: 'USD', period: 'year' as const };
    const places = [{ city: 'Seattle', region: 'Washington', country: 'US' }];
    if (how === 'card-changed') {
      const { updatedAt: _, ...settings } = saved;
      const elsewhere = { ...settings, locations: [{ country: 'CA' }] };
      await api.request('PUT', '/me/preferences/search', elsewhere);
    }
    return {
      kind: 'search',
      before: { minSalary, locations },
      after: { minSalary: pay, locations: places },
    };
  }
  const [{ jobs: applied }, { jobs: matches }] = await Promise.all([
    api.request<{ jobs: JobSummary[] }>('GET', '/me/applications?limit=50'),
    api.request<Matches>('GET', '/me/matches'),
  ]);
  const full = matches.find((each) => each.coolingDownUntil);
  const job = how === 'card-full' ? full : (applied[0] ?? matches[0]);
  if (!job) return undefined;
  const { jobId, title, companyKey, companyName, status: before = 'new' } = job;
  const after = before === 'new' ? 'applied' : before === 'applied' ? 'interviewing' : 'offer';
  return {
    ...{ kind: 'stage', jobId, title, companyKey, before, after },
    ...(companyName ? { companyName } : {}),
  };
}

export function createFakeChat({
  api,
  delay = 120,
  answer = () => globalThis.sessionStorage?.getItem(ANSWER_KEY) ?? null,
  now = Date.now,
}: {
  /** The API's fake: the person's key and its agreement are there. */
  api: ApiClient;
  /** Between two parts of an answer. */
  delay?: number;
  answer?: () => FakeAnswer | null;
  now?: () => number;
}): ChatEndpoint {
  const refuse = (code: string, status = REFUSALS[code] ?? 500) => {
    const more = code.endsWith('-minute-limit')
      ? { retryAfter: 30 }
      : code.endsWith('-daily-limit')
        ? { resetAt: new Date(Math.ceil((now() + 1) / 86_400_000) * 86_400_000).toISOString() }
        : {};
    return Response.json({ title: code, status, code, ...more }, { status });
  };

  /** Why the person's key can't answer, as `findChatKey` says it. */
  async function keyProblem(): Promise<string | null> {
    const [{ keys }, { defaultSource }] = await Promise.all([
      api.request<{ keys: AiKey[] }>('GET', '/me/ai-keys'),
      api.request<AiSettings>('GET', '/me/ai-settings'),
    ]);
    const key = keys.find((each) => each.provider === defaultSource);
    if (!key) return 'chat-needs-own-key';
    if (key.status === 'checking') return 'chat-key-checking';
    if (key.status === 'invalid') return 'chat-key-invalid';
    return key.chatConsentAt ? null : 'chat-needs-agreement';
  }

  return {
    url: 'https://api.jobdeputy.example/chat/messages',
    async fetch(url, init) {
      const signal = init?.signal ?? undefined;
      const wait = () =>
        new Promise<void>((resolve, reject) => {
          const timer = setTimeout(resolve, delay);
          signal?.addEventListener('abort', () => {
            clearTimeout(timer);
            reject(signal.reason);
          });
        });
      await wait();
      const how: string | null = answer();
      if (how === 'signed-out') return Response.json({ message: 'Unauthorized' }, { status: 401 });
      // #1213: interview practice, at its own address beside the chat's.
      if (String(url).endsWith(PRACTICE_PATH)) {
        const step = await fakePractice(api, JSON.parse(String(init?.body)), how);
        if ('events' in step) return streamed(step.events, step.held, wait);
        if (step.code) return refuse(step.code, step.status);
        return Response.json({ title: 'Invalid', status: 400 }, { status: 400 });
      }
      // The endpoint's own check: a request over its limits is refused here too.
      const checked = chatRequest.safeParse(JSON.parse(String(init?.body)));
      if (!checked.success)
        return Response.json({ title: 'Invalid', status: 400 }, { status: 400 });
      const problem = how && how in REFUSALS ? how : await keyProblem();
      if (problem) return refuse(problem);

      const parts = fakeAnswerParts(globalThis.location?.origin ?? '');
      const text = parts.map((part): ChatEvent => ({ type: 'text', text: part }));
      const done: ChatEvent = { type: 'done', usage: { inputTokens: 900, outputTokens: 80 } };
      const change = how?.startsWith('card-') ? await fakeChange(api, how) : undefined;
      const say = (words: string): ChatEvent => ({ type: 'text', text: words });
      const events: ChatEvent[] =
        how === null
          ? [...text, done]
          : change
            ? [
                { type: 'change', change },
                say('That fits what you told me. '),
                say('Check the card, and choose if you want it.'),
                done,
              ]
            : how === 'job-link'
              ? [
                  { type: 'links', links: [FAKE_JOB_LINK] },
                  say(`Your best match is [Senior Backend Engineer](${FAKE_JOB_LINK}) at Acme.`),
                  say(`\n\nIts page: ${FAKE_JOB_LINK}\n\n`),
                  say(`Another address stays text: ${FAKE_JOB_LINK}8`),
                  done,
                ]
              : how === 'slow' || how === 'cut-off'
                ? text.slice(0, 3)
                : how === 'thinking'
                  ? [{ type: 'notice', notice: 'cut_short' }, done]
                  : how === 'partial' || how === 'cut_short'
                    ? [...text.slice(0, 4), { type: 'notice', notice: how }, done]
                    : [
                        ...text.slice(0, 3),
                        { type: 'error', problem: { title: how, status: 503, code: how } },
                      ];
      return streamed(events, how === 'slow', wait);
    },
  };
}

/** The events one by one, each after a wait; then the end, or `held` until the reader leaves. */
function streamed(events: readonly object[], held: boolean, wait: () => Promise<void>): Response {
  const encoder = new TextEncoder();
  const body = new ReadableStream<Uint8Array<ArrayBuffer>>({
    async start(controller) {
      try {
        for (const event of events) {
          await wait();
          controller.enqueue(encoder.encode(encodeStreamEvent(event)));
        }
        while (held) await wait();
        controller.close();
      } catch (error) {
        controller.error(error);
      }
    },
  });
  return new Response(body, { headers: { 'content-type': 'text/event-stream' } });
}

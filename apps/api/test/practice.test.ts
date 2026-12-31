import { Writable } from 'node:stream';
import type { AiKey, Job } from '@jobdeputy/db';
import {
  CHAT_LIMITS,
  type ModelSource,
  PRACTICE_STUB_TEXT,
  runChat,
  stubPracticeSource,
} from '@jobdeputy/llm';
import { type StubReply, stubSource } from '@jobdeputy/llm/testing';
import { DEFAULT_CRAWL_LIMITS, MONITOR_GROUP, tailoringKeys } from '@jobdeputy/shared';
import {
  LOW_COST_PRACTICE_STEPS_PER_DAY,
  PRACTICE_ANSWER_MAX_CHARS,
  PRACTICE_STEPS_PER_DAY,
  type PracticeEvent,
  practiceEvent,
} from '@jobdeputy/shared/practice';
import type { APIGatewayProxyEvent } from 'aws-lambda';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { answerPractice, type PracticeDeps, practiceJob } from '../src/practice.js';

const NOW = new Date('2026-12-31T10:00:20Z');
const USER = '11111111-1111-4111-8111-111111111111';
const JOB_ID = 'a'.repeat(32);
const TAILORED = '01J8ZQ4Y3N5W6X7Y8Z9A0B1C2D';
const KEY = { userId: USER, provider: 'openai', modelId: 'm', status: 'valid' } as AiKey;
const ANSWER = 'I traced it to one slow query.';
const NOTE = 'Their manager is called Robin.';

const resume = (summary: string) => ({
  contact: { name: 'Sam Example', links: [] },
  summary,
  skills: [],
  experience: [],
  education: [],
  certifications: [],
  projects: [],
});
const job = (over: Partial<Job> = {}): Job =>
  ({
    userId: USER,
    jobId: JOB_ID,
    status: 'interviewing',
    title: 'Platform engineer',
    companyName: 'Example Co',
    companyKey: 'example',
    description: 'You will run Kubernetes.',
    appliedResumeId: TAILORED,
    note: { text: NOTE, savedAt: 'x' },
    ...over,
  }) as Job;
const DEFAULT_RESUME = {
  documentId: 'd1',
  isDefault: true,
  status: 'ready',
  eTag: 'e',
  parsed: { noText: false },
  structured: { eTag: 'e', s3Key: 'default.json' },
};
const question = { kind: 'did', question: 'What did you fix?' };
const BODIES = {
  questions: { step: 'questions', jobId: JOB_ID },
  feedback: { step: 'feedback', jobId: JOB_ID, question, answer: ANSWER },
  summary: { step: 'summary', jobId: JOB_ID, answers: [{ question, answer: ANSWER }] },
} as const;

class Sent {
  head: { statusCode: number; headers: Record<string, string> } | undefined;
  text = '';
  readonly out = new Writable({
    write: (chunk, _encoding, done) => {
      this.text += String(chunk);
      done();
    },
  });
  open = (head: { statusCode: number; headers: Record<string, string> }) => {
    this.head = head;
    return this.out;
  };
  get events(): PracticeEvent[] {
    const lines = this.text.split('\n\n').filter(Boolean);
    return lines.map((line) => practiceEvent.parse(JSON.parse(line.replace(/^data: /, ''))));
  }
  get body() {
    return JSON.parse(this.text);
  }
}

const event = (body: unknown, claims: Record<string, unknown> = {}): APIGatewayProxyEvent =>
  ({
    httpMethod: 'POST',
    resource: '/practice',
    body: JSON.stringify(body),
    isBase64Encoded: false,
    requestContext: {
      requestId: 'req-1',
      authorizer: { claims: { sub: USER, username: 'u', client_id: 'web', ...claims } },
    },
  }) as unknown as APIGatewayProxyEvent;

const own = (reply: StubReply) => {
  const stub = stubSource(() => reply);
  return { source: { ...stub, keySource: 'own' } as ModelSource, model: stub.model };
};

function fake(over: Partial<PracticeDeps> = {}) {
  const calls: string[] = [];
  const recordUsage = vi.fn<PracticeDeps['recordUsage']>(async () => {});
  const deps: PracticeDeps = {
    limits: async () => DEFAULT_CRAWL_LIMITS,
    isBeingDeleted: async () => false,
    clientIds: ['web'],
    origin: 'https://site.example',
    now: () => NOW,
    findKey: async () => ({ key: KEY }),
    countMinute: async () => {
      calls.push('minute');
      return { ok: true };
    },
    countDay: async (_, perDay) => {
      calls.push(`day ${perDay}`);
      return { ok: true };
    },
    jobs: { getMany: async () => [job()] },
    documents: { list: async () => [DEFAULT_RESUME] as never },
    profiles: { get: async () => ({ skills: ['Terraform'] }) as never },
    readJson: async (key) => resume(key === 'default.json' ? 'The default.' : 'The tailored.'),
    model: async (_, step) => {
      calls.push(`model ${step}`);
      return stubPracticeSource('m', step);
    },
    run: runChat,
    recordMetrics: vi.fn(),
    recordUsage,
    logger: { error: vi.fn() } as never,
    ...over,
  };
  return { deps, calls, recordUsage };
}
async function ask(body: unknown, over: Partial<PracticeDeps> = {}, claims = {}) {
  const faked = fake(over);
  const sent = new Sent();
  await answerPractice(event(body, claims), sent.open, faked.deps);
  expect(sent.out.writableEnded).toBe(true);
  return { ...faked, sent };
}

let logged: string[];
beforeEach(() => {
  logged = [];
  for (const stream of [process.stdout, process.stderr]) {
    vi.spyOn(stream, 'write').mockImplementation((chunk) => logged.push(String(chunk)) > 0);
  }
  for (const level of ['log', 'info', 'warn', 'error', 'debug'] as const) {
    vi.spyOn(console, level).mockImplementation((...args) => void logged.push(args.join(' ')));
  }
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('POST /chat/practice (#1213)', () => {
  it('gives six questions, counted first, and the tokens as practice', async () => {
    const { sent, calls, recordUsage } = await ask(BODIES.questions);
    expect(calls).toEqual(['minute', `day ${PRACTICE_STEPS_PER_DAY}`, 'model questions']);
    expect(sent.head).toMatchObject({
      statusCode: 200,
      headers: {
        'content-type': 'text/event-stream; charset=utf-8',
        'cache-control': 'no-store',
        'access-control-allow-origin': 'https://site.example',
      },
    });
    const kinds = sent.events.map((e) => (e.type === 'question' ? e.question.kind : e.type));
    expect(kinds).toEqual(['did', 'would', 'gap', 'did', 'would', 'did', 'done']);
    expect(recordUsage).toHaveBeenCalledExactlyOnceWith(
      USER,
      NOW,
      expect.objectContaining({ keySource: 'own', task: 'practice', calls: 1, runs: 1 }),
    );
  });

  it('gives an answer’s feedback in its parts, in pieces as it is written', async () => {
    const { sent } = await ask(BODIES.feedback);
    const pieces = sent.events.filter((e) => e.type === 'part');
    expect(pieces.length).toBeGreaterThan(6);
    const joined = (part: string) => pieces.map((e) => (e.part === part ? e.text : '')).join('');
    expect(joined('worked')).toBe('You said what you did, in order.');
    expect(joined('stronger')).toBe('Say how it ended.');
    expect(joined('job')).toContain('ownership');
    expect(sent.events.at(-1)?.type).toBe('done');
  });

  it('gives the summary’s points', async () => {
    const { sent } = await ask(BODIES.summary);
    expect(sent.events.map((e) => (e.type === 'point' ? e.list : e.type))).toEqual([
      'well',
      'work',
      'done',
    ]);
  });

  it('never logs the job, the question, the answer or the feedback', async () => {
    for (const body of Object.values(BODIES)) await ask(body);
    const failing = {
      ...own({ text: '' }).source,
      create: () => {
        throw new Error(ANSWER);
      },
    };
    await ask(BODIES.feedback, { model: async () => failing });
    const log = logged.join('\n');
    expect(log).toContain('Practice step answered');
    for (const text of [ANSWER, question.question, 'Kubernetes', 'Platform engineer', 'in order'])
      expect(log).not.toContain(text);
  });

  it.each([
    ['no step', { jobId: JOB_ID }],
    ['a job ID that is none', { step: 'questions', jobId: '../x' }],
    ['an empty answer', { ...BODIES.feedback, answer: '  ' }],
    ['a long answer', { ...BODIES.feedback, answer: 'x'.repeat(PRACTICE_ANSWER_MAX_CHARS + 1) }],
    ['another field', { ...BODIES.questions, resume: 'mine' }],
    ['nothing answered', { ...BODIES.summary, answers: [{ question, answer: null }] }],
    ['seven answers', { ...BODIES.summary, answers: Array(7).fill({ question, answer: 'x' }) }],
  ])('refuses %s, uncounted', async (_, body) => {
    const { sent, calls } = await ask(body);
    expect(sent.head?.statusCode).toBe(400);
    expect(calls).toEqual([]);
  });

  it.each([
    ['another client of the pool', { client_id: 'extension' }],
    ['no person', { sub: undefined }],
    ['the monitor', { 'cognito:groups': MONITOR_GROUP }],
  ])('refuses the token of %s', async (_, claims) => {
    const { sent, calls } = await ask(BODIES.questions, {}, claims);
    expect(sent.head?.statusCode).toBe(401);
    expect(calls).toEqual([]);
  });

  it('refuses while the account is being deleted, and while paused', async () => {
    const deleting = await ask(BODIES.questions, { isBeingDeleted: async () => true });
    expect(deleting.sent.head?.statusCode).toBe(410);
    const paused = await ask(BODIES.questions, {
      limits: async () => ({ ...DEFAULT_CRAWL_LIMITS, costMode: 'paused' }),
    });
    expect(paused.sent.body.code).toBe('cost-paused');
    expect([...deleting.calls, ...paused.calls]).toEqual([]);
  });

  it.each([
    [{ why: 'none' } as const, 'practice-needs-own-key'],
    [{ why: 'checking' } as const, 'practice-key-checking'],
    [{ why: 'invalid', reason: 'no-credit' } as const, 'practice-key-invalid'],
    [{ why: 'no-agreement' } as const, 'practice-needs-agreement'],
  ])('refuses without a key it may use (%o): no model of ours instead', async (found, code) => {
    const { sent, calls } = await ask(BODIES.questions, { findKey: async () => found });
    expect(sent.head?.statusCode).toBe(422);
    expect(sent.body).toMatchObject({ code, requestId: 'req-1' });
    expect(calls).toEqual(['minute']);
  });

  it('says when a limit is reached and when to go on, and runs nothing', async () => {
    const minute = await ask(BODIES.questions, {
      countMinute: async () => ({ ok: false, limit: 'calls_per_minute', retryAfter: 40 }),
    });
    expect(minute.sent.head).toMatchObject({ statusCode: 429, headers: { 'retry-after': '40' } });
    expect(minute.sent.body.code).toBe('practice-minute-limit');
    const resetAt = '2027-01-01T00:00:00.000Z';
    const day = await ask(BODIES.questions, {
      countDay: async () => ({ ok: false, limit: 'calls_per_day', resetAt }),
    });
    expect(day.sent.head?.headers['retry-after']).toBe(String(13 * 3600 + 59 * 60 + 40));
    expect(day.sent.body).toMatchObject({ code: 'practice-daily-limit', resetAt });
    expect(day.sent.body.detail).toContain('about 5 whole practices');
    expect([...minute.calls, ...day.calls]).toEqual(['minute']);
  });

  it('allows one whole practice a day in low-cost mode', async () => {
    const { calls } = await ask(BODIES.questions, {
      limits: async () => ({ ...DEFAULT_CRAWL_LIMITS, costMode: 'low-cost' }),
    });
    expect(calls).toContain(`day ${LOW_COST_PRACTICE_STEPS_PER_DAY}`);
  });
});

describe('an answer that goes wrong (#1213)', () => {
  it('says that a model gave nothing usable, and still counts its tokens', async () => {
    const { source, model } = own({ text: 'As an AI, I would rather not.' });
    const { sent, recordUsage } = await ask(BODIES.feedback, { model: async () => source });
    expect(sent.events).toEqual([
      { type: 'error', problem: expect.objectContaining({ code: 'practice-no-answer' }) },
    ]);
    expect(model.calls).toBe(1);
    expect(recordUsage).toHaveBeenCalledOnce();
  });

  it('says that there are fewer questions than asked for', async () => {
    const { source } = own({ text: 'did: One?\nwould: Two?' });
    const { sent } = await ask(BODIES.questions, { model: async () => source });
    expect(sent.events.map((e) => e.type)).toEqual(['question', 'question', 'notice', 'done']);
  });

  it('keeps what came before the longest answer was reached', async () => {
    const { source } = own({ text: '[worked]\nGood start', cutOff: true });
    const { sent } = await ask(BODIES.feedback, { model: async () => source });
    expect(sent.events).toEqual([
      { type: 'part', part: 'worked', text: 'Good start' },
      { type: 'notice', notice: 'cut_short' },
      { type: 'done', usage: expect.anything() },
    ]);
  });

  it.each([
    ['questions', 'did: One?\nwould: Tell me what you would do if the', 'question'],
    ['summary', '[well]\n- You are clear.\n[work]\n- Finish each', 'point'],
  ] as const)('never shows half a line of the %s as a whole one', async (step, text, type) => {
    const cut = own({ text, cutOff: true }).source;
    const { sent } = await ask(BODIES[step], { model: async () => cut });
    expect(sent.events.map((e) => e.type)).toEqual([type, 'notice', 'done']);
    // A provider whose answer breaks off, too.
    const broken = {
      ...cut,
      create: () => ({
        async *stream() {
          yield { type: 'modelMessageStartEvent', role: 'assistant' };
          yield { type: 'modelContentBlockDeltaEvent', delta: { type: 'textDelta', text } };
        },
      }),
    } as unknown as ModelSource;
    const failed = await ask(BODIES[step], { model: async () => broken });
    expect(failed.sent.events.map((e) => e.type)).toEqual([type, 'error']);
  });

  it('gives a provider’s refusal in the app’s own words, after one call', async () => {
    const create = vi.fn(() => {
      throw Object.assign(new Error('Incorrect API key provided: sk-secret'), { status: 401 });
    });
    const source = { ...own({ text: '' }).source, create } as ModelSource;
    const { sent, recordUsage } = await ask(BODIES.questions, { model: async () => source });
    expect(sent.events).toEqual([
      { type: 'error', problem: expect.objectContaining({ code: 'practice-key-rejected' }) },
    ]);
    expect(sent.text + logged.join()).not.toContain('sk-secret');
    expect(create).toHaveBeenCalledOnce();
    expect(recordUsage).not.toHaveBeenCalled();
  });

  it('says it is ours when it is, without what went wrong', async () => {
    const { sent } = await ask(BODIES.questions, {
      model: async () => {
        throw new Error('KMS said no to 1234');
      },
    });
    expect(sent.events).toEqual([
      { type: 'error', problem: expect.objectContaining({ code: 'practice-failed' }) },
    ]);
    expect(logged.join()).not.toContain('1234');
  });

  it('ends in time when the model never finishes, after one call', async () => {
    vi.useFakeTimers();
    const { source, model } = own({ hangMs: 600_000 });
    const { deps } = fake({ model: async () => source });
    const sent = new Sent();
    let ended = false;
    void answerPractice(event(BODIES.feedback), sent.open, deps).then(() => {
      ended = true;
    });
    await vi.advanceTimersByTimeAsync(CHAT_LIMITS.timeoutMs - 2_000);
    expect(ended).toBe(false);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(ended).toBe(true);
    expect(model.calls).toBe(1);
    expect(['done', 'error']).toContain(sent.events.at(-1)?.type);
  });
});

describe('what a practice is about (#1213)', () => {
  const read = (over: Partial<PracticeDeps> = {}) =>
    practiceJob(USER, JOB_ID, fake(over).deps, 'req-1');
  const jobs = (found?: Job) => ({ jobs: { getMany: async () => (found ? [found] : []) } });
  const gone = (name: string) =>
    vi.fn(async (key: string) => {
      if (key !== 'default.json') throw Object.assign(new Error('x'), { name });
      return resume('The default.');
    });

  it('is the job and the résumé it was applied to with, and never the private note', async () => {
    const readJson = vi.fn(async () => resume('The tailored.'));
    const found = await read({ readJson });
    expect(readJson).toHaveBeenCalledExactlyOnceWith(tailoringKeys(USER, TAILORED).json);
    expect(found).toEqual({
      title: 'Platform engineer',
      company: 'Example Co',
      description: 'You will run Kubernetes.',
      resume: expect.objectContaining({ summary: 'The tailored.' }),
      confirmedSkills: ['Terraform'],
    });
    expect(JSON.stringify(found)).not.toContain(NOTE);
  });

  it('takes the default résumé where none was recorded, or it is gone', async () => {
    const { appliedResumeId: _, ...without } = job();
    const wanted = { resume: { summary: 'The default.' } };
    expect(await read(jobs(without as Job))).toMatchObject(wanted);
    expect(await read({ readJson: gone('NoSuchKey') })).toMatchObject(wanted);
    expect(await read({ readJson: gone('AccessDenied') })).toMatchObject(wanted);
  });

  it('passes on any other failure to read it', async () => {
    await expect(read({ readJson: gone('SlowDown') })).rejects.toThrow('x');
  });

  it.each([
    ['a job that isn’t theirs', jobs(), 404, 'practice-no-job'],
    ['a job not applied to', jobs(job({ status: 'new' })), 404, 'practice-no-job'],
    ['no posting', jobs(job({ description: ' ' })), 422, 'practice-no-posting'],
    [
      'no résumé at all',
      { readJson: gone('NoSuchKey'), documents: { list: async () => [] } },
      422,
      'practice-no-resume',
    ],
    [
      'a default résumé not read yet',
      {
        readJson: gone('NoSuchKey'),
        documents: { list: async () => [{ ...DEFAULT_RESUME, structured: undefined }] as never },
      },
      409,
      'practice-resume-not-read',
    ],
  ])('refuses %s, before the day is counted', async (_, over, status, code) => {
    const { sent, calls } = await ask(BODIES.questions, over);
    expect(sent.head?.statusCode).toBe(status);
    expect(sent.body.code).toBe(code);
    expect(calls).toEqual(['minute']);
  });

  it('is sent to the model without the person’s name', async () => {
    const run = vi.fn(runChat);
    await ask(BODIES.feedback, { run });
    const sent = JSON.stringify(run.mock.calls[0]?.[0].data);
    expect(sent).toContain('The tailored.');
    expect(sent).toContain(ANSWER);
    expect(sent).not.toContain('Sam Example');
    expect(sent).not.toContain(NOTE);
  });
});

it('has a pretend answer for every step', () => {
  expect(Object.keys(PRACTICE_STUB_TEXT).sort()).toEqual(Object.keys(BODIES).sort());
});

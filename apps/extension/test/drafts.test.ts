import { EXTENSION_API_ROUTES } from '@jobdeputy/shared/extension';
import { describe, expect, it, vi } from 'vitest';
import { createApi } from '../src/api.ts';
import type { Auth } from '../src/auth/session.ts';
import { draftStatus, startDrafts } from '../src/drafts.ts';
import { jobIdFor } from '../src/fill/posting.ts';
import { isContentRequest } from '../src/messages.ts';

const settings = {
  apiUrl: 'https://api.jobdeputy.test',
  authDomain: 'https://auth.jobdeputy.test',
  clientId: 'e2etestclient0000000000000',
  filesOrigin: 'https://files.jobdeputy.test',
};
const auth = {
  accessToken: vi.fn(async () => 't'),
  signedOutByApi: vi.fn(async () => {}),
} as unknown as Auth;
const json = (status: number, body: unknown = {}) => new Response(JSON.stringify(body), { status });

const POSTING = { companyKey: 'greenhouse:acme', postingId: '8940982002' };
const JOB = { title: 'Engineer', companyName: 'Acme', description: 'Build the APIs.' };
const QUESTIONS = [{ id: 'question_1', question: 'Why Acme?' }];
const DOC = '01J8ZQ4Y3N5W6X7Y8Z9A0B1C2D';

function apiAnswering(status: number, body: unknown) {
  const calls: { route: string; body?: unknown }[] = [];
  const fetch = vi.fn(async (url: string, init?: RequestInit) => {
    calls.push({
      route: `${init?.method ?? 'GET'} ${new URL(url).pathname}`,
      ...(init?.body ? { body: JSON.parse(init.body as string) } : {}),
    });
    return json(status, body);
  });
  return {
    api: createApi({ settings, auth, fetch: fetch as unknown as typeof globalThis.fetch }),
    calls,
  };
}

describe('asking for drafts, in the service worker (#160)', () => {
  it('asks for the posting the form is on, with the page’s job and its questions', async () => {
    const { api, calls } = apiAnswering(202, {
      answerDrafts: { documentId: DOC, status: 'queued' },
    });
    expect(await startDrafts(api, POSTING, JOB, QUESTIONS)).toEqual({
      ok: true,
      state: 'started',
      documentId: DOC,
    });
    expect(calls[0]).toEqual({
      route: 'POST /me/answer-drafts',
      body: {
        jobId: await jobIdFor(POSTING),
        posting: { companyKey: 'greenhouse:acme', ...JOB },
        questions: QUESTIONS,
      },
    });
  });

  it.each([
    ['ai_runs', 429, 'ai-runs'],
    ['answer_drafts_daily', 429, 'daily'],
    ['no_resume', 422, 'no-resume'],
    ['model_needed', 422, 'no-model'],
  ])('says %s as %s', async (code, status, reason) => {
    const { api } = apiAnswering(status, { code, detail: 'Words.' });
    expect(await startDrafts(api, POSTING, JOB, QUESTIONS)).toEqual({
      ok: false,
      reason,
      message: 'Words.',
    });
  });

  it('says a key the AI setting names that doesn’t work', async () => {
    // As the API answers it: its code (#197).
    const coded = apiAnswering(422, {
      title: 'Validation failed',
      code: 'ai-key-not-usable',
      errors: [
        { path: 'aiSource', message: 'Use platform or a provider you saved a working key for' },
      ],
    });
    expect(await startDrafts(coded.api, POSTING, JOB, QUESTIONS)).toEqual({
      ok: false,
      reason: 'key',
    });
    // And from an API before that code.
    const { api } = apiAnswering(422, {
      title: 'Validation failed',
      errors: [
        { path: 'aiSource', message: 'Use platform or a provider you saved a working key for' },
      ],
    });
    expect(await startDrafts(api, POSTING, JOB, QUESTIONS)).toEqual({ ok: false, reason: 'key' });
  });

  it('follows a run under way for the job, or says busy without one', async () => {
    const withId = apiAnswering(409, { code: 'answers_busy', documentId: DOC, detail: 'Busy.' });
    expect(await startDrafts(withId.api, POSTING, JOB, QUESTIONS)).toEqual({
      ok: true,
      state: 'busy',
      documentId: DOC,
    });
    const without = apiAnswering(409, { code: 'answers_busy', detail: 'Busy.' });
    expect(await startDrafts(without.api, POSTING, JOB, QUESTIONS)).toEqual({
      ok: false,
      reason: 'busy',
      message: 'Busy.',
    });
  });

  it('says any other refusal as failed', async () => {
    const { api } = apiAnswering(400, { title: 'Validation failed' });
    expect(await startDrafts(api, POSTING, JOB, QUESTIONS)).toEqual({
      ok: false,
      reason: 'failed',
    });
  });

  it('reads the run: drafting, its drafts, or why it failed', async () => {
    const at = async (body: unknown) => draftStatus(apiAnswering(200, body).api, DOC);
    expect(await at({ answerDrafts: { status: 'processing' } })).toEqual({
      ok: true,
      state: 'drafting',
    });
    expect(
      await at({
        answerDrafts: {
          status: 'ready',
          answers: { question_1: 'Because.', q2: null },
          result: 'partial',
        },
      }),
    ).toEqual({
      ok: true,
      state: 'ready',
      answers: { question_1: 'Because.', q2: null },
      result: 'partial',
    });
    expect(
      await at({
        answerDrafts: { status: 'failed', error: 'no_honest_draft', message: 'Try again.' },
      }),
    ).toEqual({ ok: true, state: 'failed', error: 'no_honest_draft', message: 'Try again.' });
    // A run that's gone: forgotten, never waited on.
    expect(await draftStatus(apiAnswering(404, { title: 'Not found' }).api, DOC)).toEqual({
      ok: true,
      state: 'gone',
    });
    // A ready run it can't read is over, never waited on.
    expect(await at({ answerDrafts: { status: 'ready', answers: { q: 3 } } })).toEqual({
      ok: true,
      state: 'failed',
    });
    expect(await at({})).toEqual({ ok: true, state: 'failed' });
    // Any other refusal is a blip: the run goes on.
    expect(await draftStatus(apiAnswering(503, {}).api, DOC)).toEqual({
      ok: false,
      reason: 'failed',
    });
  });

  it('calls only routes the API lets extension tokens reach (EXTENSION_API_ROUTES)', async () => {
    const started = apiAnswering(202, { answerDrafts: { documentId: DOC } });
    await startDrafts(started.api, POSTING, JOB, QUESTIONS);
    const read = apiAnswering(200, { answerDrafts: { status: 'queued' } });
    await draftStatus(read.api, DOC);
    const routes = [...started.calls, ...read.calls].map((c) =>
      c.route.replace(DOC, '{documentId}'),
    );
    expect(routes).toEqual(['POST /me/answer-drafts', 'GET /me/answer-drafts/{documentId}']);
    for (const route of routes) expect(EXTENSION_API_ROUTES).toContain(route);
  });
});

describe('what a form may ask about drafts (#160)', () => {
  const ask = { type: 'draft-answers', job: JOB, questions: QUESTIONS };
  it('takes a run with the page’s job and up to 20 questions, each once', () => {
    expect(isContentRequest(ask)).toBe(true);
    expect(isContentRequest({ ...ask, questions: [{ ...QUESTIONS[0], maxChars: 500 }] })).toBe(
      true,
    );
    expect(isContentRequest({ ...ask, questions: [] })).toBe(false);
    expect(isContentRequest({ ...ask, questions: [QUESTIONS[0], QUESTIONS[0]] })).toBe(false);
    const many = Array.from({ length: 21 }, (_, i) => ({ id: `q${i}`, question: 'Why?' }));
    expect(isContentRequest({ ...ask, questions: many })).toBe(false);
    expect(isContentRequest({ ...ask, job: { ...JOB, description: 'x'.repeat(20_001) } })).toBe(
      false,
    );
    expect(isContentRequest({ ...ask, jobId: 'a'.repeat(32) })).toBe(false);
    expect(isContentRequest({ ...ask, questions: [{ id: 'q', question: 'Why?', extra: 1 }] })).toBe(
      false,
    );
  });

  it('reads a run by its ID only', () => {
    expect(isContentRequest({ type: 'draft-status', documentId: DOC })).toBe(true);
    expect(isContentRequest({ type: 'draft-status', documentId: '../me' })).toBe(false);
    expect(isContentRequest({ type: 'draft-status' })).toBe(false);
  });
});

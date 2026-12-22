import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { draftable } from '../src/greenhouse/answers.ts';
import { forgetDrafts } from '../src/greenhouse/drafted.ts';
import { DRAFT_MARK, draftQuestions, runDrafts } from '../src/greenhouse/drafts.ts';
import { ASHBY_FORM, ashby } from '../src/sites/ashby.ts';
import { htmlText, longAnswers, postingJob, sitePage } from '../src/sites/drafts.ts';
import { SITES } from '../src/sites/index.ts';
import { LEVER_FORM, lever } from '../src/sites/lever.ts';
import { answersGiven } from '../src/sites/new-answers.ts';

afterEach(() => {
  forgetDrafts();
  document.body.innerHTML = '';
  document.title = '';
});

const fixture = (name: string) => readFileSync(join(import.meta.dirname, 'fixtures', name), 'utf8');

const CARD = 'name:cards[0b1c2d3e-0000-4000-8000-000000000001][field0]';
const LEVER = 'https://jobs.lever.co/Acme/0b1c2d3e-0000-4000-8000-000000000002/apply?source=x';
const ID = '01J8ZQ4Y3N5W6X7Y8Z9A0B1C2D';

/** Lever's saved form, with a company's own long question as Lever draws one. */
function leverForm() {
  document.body.innerHTML = fixture('lever-form.html');
  const form = document.querySelector(LEVER_FORM) as HTMLFormElement;
  form.insertAdjacentHTML(
    'beforeend',
    `<ul><li class="application-question custom-question"><div class="application-label"><div class="text">Why do you want to work here?<span class="required">✱</span></div></div><div class="application-field"><textarea name="${CARD.slice(5)}" required></textarea></div></li></ul>`,
  );
  return form;
}

const ld = (data: unknown) =>
  `<html><head><script type="application/ld+json">${JSON.stringify(data)}</script></head></html>`;
const POSTING = {
  '@context': 'http://schema.org',
  '@type': 'JobPosting',
  title: 'Platform Engineer',
  hiringOrganization: { '@type': 'Organization', name: 'Acme Corp' },
  description: '<p>Build the APIs.</p><ul><li>TypeScript</li><li>AWS</li></ul>',
};
const page = (html: string, status = 200) =>
  vi.fn(async (_url: unknown, _init?: unknown) => new Response(html, { status }));

describe('AI drafts on Lever’s and Ashby’s forms (#54, #160)', () => {
  it('asks only for the company’s own long questions, never Lever’s note to the employer', () => {
    const form = leverForm();
    const keys = longAnswers(lever, form).map((field) => field.key);
    expect(keys).toContain(CARD);
    const asked = draftQuestions(form, new Set(), (root) => longAnswers(lever, root));
    expect(asked).toEqual([{ id: CARD, question: 'Why do you want to work here?' }]);
    expect(draftable({ id: 'name:comments', label: 'Why Acme?', kind: 'text' })).toBe(false);
  });

  it('reads the job from the posting’s own page, and puts the draft in its field', async () => {
    const form = leverForm();
    const get = page(ld(POSTING));
    const sent: unknown[] = [];
    const replies = [
      { ok: true, state: 'started', documentId: ID },
      { ok: true, state: 'ready', answers: { [CARD]: 'Because of the APIs.' }, result: 'ok' },
    ];
    const outcome = await runDrafts(
      () => form,
      document,
      'lever:acme',
      async (request) => {
        sent.push(request);
        return replies.shift();
      },
      '',
      { refused: new Set() },
      async () => {},
      undefined,
      sitePage(lever, LEVER, document, get as unknown as typeof fetch),
    );
    expect(outcome).toEqual({ ok: true, placed: 1, none: 0, retry: 0, asked: true });
    expect(get).toHaveBeenCalledTimes(1);
    expect(get.mock.calls[0]?.[0]).toBe(
      'https://jobs.lever.co/Acme/0b1c2d3e-0000-4000-8000-000000000002',
    );
    expect(sent[0]).toEqual({
      type: 'draft-answers',
      job: {
        title: 'Platform Engineer',
        companyName: 'Acme Corp',
        description: 'Build the APIs.\nTypeScript\nAWS',
      },
      questions: [{ id: CARD, question: 'Why do you want to work here?' }],
    });
    const box = form.querySelector<HTMLTextAreaElement>(`[name="${CARD.slice(5)}"]`);
    expect(box?.value).toBe('Because of the APIs.');
    expect(box?.closest('.application-question')?.hasAttribute(DRAFT_MARK)).toBe(true);
    // Unchanged, it's the AI's words: never offered as the person's own answer to save.
    expect(answersGiven(lever, form).answers).toEqual([]);
  });

  it('spends no run when the posting’s page can’t be read', async () => {
    const form = leverForm();
    const send = vi.fn(async () => null);
    const failing = vi.fn(async () => Promise.reject(new TypeError('offline')));
    for (const get of [page('', 404), failing]) {
      const outcome = await runDrafts(
        () => form,
        document,
        'lever:acme',
        send,
        '',
        { refused: new Set() },
        async () => {},
        undefined,
        sitePage(lever, LEVER, document, get as unknown as typeof fetch),
      );
      expect(outcome).toEqual({ ok: false, reason: 'failed' });
    }
    expect(send).not.toHaveBeenCalled();
  });

  it('a posting that describes itself nowhere: its title', async () => {
    document.title = 'Acme - Platform Engineer';
    const get = page('<p>No block</p>') as unknown as typeof fetch;
    expect(await sitePage(lever, LEVER, document, get).job()).toEqual({
      title: 'Acme - Platform Engineer',
      companyName: 'Acme',
      description: 'Acme - Platform Engineer',
    });
  });

  it('reads only a JobPosting with a title and a description, as text', () => {
    expect(postingJob(ld({ '@type': 'Organization', name: 'x' }), 'acme')).toBeNull();
    expect(postingJob(ld(null), 'acme')).toBeNull();
    expect(postingJob(ld({ ...POSTING, description: '' }), 'acme')).toBeNull();
    expect(postingJob('<script type="application/ld+json">{oops</script>', 'acme')).toBeNull();
    expect(postingJob(ld({ ...POSTING, hiringOrganization: undefined }), 'acme')?.companyName).toBe(
      'acme',
    );
    expect(htmlText('<div>One <b>two</b></div><script>three()</script><p>four</p>')).toBe(
      'One two\nfour',
    );
  });

  it('finds Ashby’s long answers, and is on for both sites and not SmartRecruiters', () => {
    document.body.innerHTML = fixture('ashby-form.html');
    const form = document.querySelector(ASHBY_FORM) as HTMLElement;
    expect(longAnswers(ashby, form)).toEqual([]);
    // The saved form asks no long question: one added, as Ashby draws its entries.
    form
      .querySelector('[data-field-path]')
      ?.insertAdjacentHTML(
        'afterend',
        '<div class="ashby-application-form-field-entry" data-field-path="q1"><label class="ashby-application-form-question-title">Why Acme?</label><textarea></textarea></div>',
      );
    expect(draftQuestions(form, new Set(), (root) => longAnswers(ashby, root))).toEqual([
      { id: 'path:q1', question: 'Why Acme?' },
    ]);
    expect([SITES.lever.drafts, SITES.ashby.drafts, SITES.smartrecruiters.drafts]).toEqual([
      true,
      true,
      undefined,
    ]);
  });
});

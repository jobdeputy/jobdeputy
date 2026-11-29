import { afterEach, describe, expect, it, vi } from 'vitest';
import { draftable } from '../src/greenhouse/answers.ts';
import {
  DRAFT_MARK,
  draftQuestions,
  pageJob,
  placeDrafts,
  runDrafts,
} from '../src/greenhouse/drafts.ts';
import type { ContentRequest, DraftsAnswer } from '../src/messages.ts';

afterEach(() => {
  document.body.innerHTML = '';
  document.head.innerHTML = '';
  document.title = '';
});

/** A long-answer question as Greenhouse draws one (a text area in its field wrapper). */
const area = (id: string, label: string, extra = '') =>
  `<div class="field-wrapper"><label id="${id}-label" for="${id}">${label}</label><textarea id="${id}" class="input input__multi-line" ${extra}></textarea></div>`;
const line = (id: string, label: string) =>
  `<div class="field-wrapper"><label id="${id}-label" for="${id}">${label}</label><input id="${id}" type="text" value=""/></div>`;

function form(...fields: string[]): HTMLFormElement {
  document.body.innerHTML = `<form id="application-form">${fields.join('')}</form>`;
  return document.getElementById('application-form') as HTMLFormElement;
}

describe('which questions AI may draft (#160)', () => {
  it('drafts open questions, about this company too, never facts, consents or self-ID', () => {
    const q = (label: string) => draftable({ id: 'question_1', label, kind: 'text' });
    expect(q('Why do you want to work at Discord?')).toBe(true);
    expect(q('Tell us about a machine learning system you shipped.')).toBe(true);
    expect(q('Who referred you?')).toBe(false);
    expect(q('Will you now or in the future require visa sponsorship?')).toBe(false);
    expect(q('What are your salary expectations?')).toBe(false);
    expect(q('How did you hear about this job?')).toBe(false);
    expect(q('I certify that the information above is true')).toBe(false);
    expect(q('What is your gender identity?')).toBe(false);
    expect(q('Have you ever been convicted of a crime?')).toBe(false);
    expect(draftable({ id: 'cover_letter_text', label: 'Cover Letter', kind: 'text' })).toBe(false);
    expect(draftable({ id: 'question_2', label: 'Why us?', kind: 'choice' })).toBe(false);
  });

  it('asks only the form’s empty long answers, with the field’s own limit', () => {
    const f = form(
      area('question_1', 'Why do you want to work at Acme?', 'maxlength="500"'),
      area('question_2', 'Tell us about a project you led.'),
      area('question_3', 'Who referred you?'),
      line('question_4', 'Tell us about yourself in one line.'),
    );
    (document.getElementById('question_2') as HTMLTextAreaElement).value = 'My own words.';
    expect(draftQuestions(f)).toEqual([
      { id: 'question_1', question: 'Why do you want to work at Acme?', maxChars: 500 },
    ]);
  });
});

describe('the job as the page shows it (#160)', () => {
  it('reads the title, the company from the page’s title, and the description', () => {
    document.title = 'Job Application for Staff Engineer at Discord';
    document.body.innerHTML =
      '<div class="job__title"><h1>Staff Engineer</h1></div><div class="job__description"><p>Build ranking at scale.</p></div>';
    expect(pageJob(document, 'greenhouse:discord')).toEqual({
      title: 'Staff Engineer',
      companyName: 'Discord',
      description: 'Build ranking at scale.',
    });
  });

  it('falls back to the logo, then the board’s key, and to the title for a description', () => {
    document.title = 'Careers';
    document.body.innerHTML =
      '<img alt="Acme Logo"/><div class="job__title"><h1>Engineer</h1></div>';
    expect(pageJob(document, 'greenhouse:acme')).toEqual({
      title: 'Engineer',
      companyName: 'Acme',
      description: 'Engineer',
    });
    document.body.innerHTML = '<div class="job__title"><h1>Engineer</h1></div>';
    expect(pageJob(document, 'greenhouse:acme').companyName).toBe('acme');
  });
});

describe('drafts on the page (#160)', () => {
  it('puts each draft into its field only while empty, outlined until the person edits it', () => {
    const f = form(area('question_1', 'Why Acme?'), area('question_2', 'A project?'));
    const mine = document.getElementById('question_2') as HTMLTextAreaElement;
    mine.value = 'Typed meanwhile.';
    const placed = placeDrafts(
      f,
      { question_1: 'Because of the work.', question_2: 'Draft.', question_9: 'Gone.' },
      '#526fe5',
    );
    expect(placed).toBe(1);
    const drafted = document.getElementById('question_1') as HTMLTextAreaElement;
    expect(drafted.value).toBe('Because of the work.');
    expect(mine.value).toBe('Typed meanwhile.');
    const wrapper = drafted.closest('.field-wrapper') as HTMLElement;
    expect(wrapper.hasAttribute(DRAFT_MARK)).toBe(true);
    expect(document.getElementById('jobdeputy-draft-style')?.textContent).toContain('#526fe5');
    drafted.dispatchEvent(new Event('input', { bubbles: true }));
    expect(wrapper.hasAttribute(DRAFT_MARK)).toBe(false);
  });
});

describe('one drafting run (#160)', () => {
  function setup(replies: (DraftsAnswer | null)[]) {
    document.title = 'Job Application for Engineer at Acme';
    const f = form(area('question_1', 'Why Acme?'), area('question_2', 'A project you led?'));
    const sent: ContentRequest[] = [];
    const send = vi.fn(async (request: ContentRequest) => {
      sent.push(request);
      return replies.shift() ?? null;
    });
    const wait = vi.fn(async () => {});
    return { f, send, sent, wait };
  }

  it('asks once, follows the run until ready, and places its drafts', async () => {
    const { f, send, sent, wait } = setup([
      { ok: true, state: 'started', documentId: '01J8ZQ4Y3N5W6X7Y8Z9A0B1C2D' },
      { ok: true, state: 'drafting' },
      null,
      { ok: true, state: 'ready', answers: { question_1: 'Because.', question_2: null } },
    ]);
    expect(await runDrafts(f, document, 'greenhouse:acme', send, '', wait)).toEqual({
      ok: true,
      placed: 1,
      none: 1,
    });
    expect(sent[0]).toMatchObject({
      type: 'draft-answers',
      job: { title: 'Engineer', companyName: 'Acme', description: 'Engineer' },
      questions: [
        { id: 'question_1', question: 'Why Acme?' },
        { id: 'question_2', question: 'A project you led?' },
      ],
    });
    expect(sent.slice(1)).toEqual(
      Array(3).fill({ type: 'draft-status', documentId: '01J8ZQ4Y3N5W6X7Y8Z9A0B1C2D' }),
    );
    expect(wait).toHaveBeenCalledTimes(3);
  });

  it('says why when the API refuses, or the run fails', async () => {
    const refused = setup([{ ok: false, reason: 'ai-runs' }]);
    expect(
      await runDrafts(refused.f, document, 'greenhouse:acme', refused.send, '', refused.wait),
    ).toEqual({
      ok: false,
      reason: 'ai-runs',
    });
    const failed = setup([
      { ok: true, state: 'started', documentId: '01J8ZQ4Y3N5W6X7Y8Z9A0B1C2D' },
      { ok: true, state: 'failed', message: 'There was no job to draft answers for.' },
    ]);
    expect(
      await runDrafts(failed.f, document, 'greenhouse:acme', failed.send, '', failed.wait),
    ).toEqual({
      ok: false,
      reason: 'stopped',
      message: 'There was no job to draft answers for.',
    });
  });

  it('sends nothing when no open question is left', async () => {
    const { send, wait } = setup([]);
    const empty = form(line('first_name', 'First Name'));
    expect(await runDrafts(empty, document, 'greenhouse:acme', send, '', wait)).toEqual({
      ok: true,
      placed: 0,
      none: 0,
    });
    expect(send).not.toHaveBeenCalled();
  });
});

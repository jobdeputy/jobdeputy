import { afterEach, describe, expect, it, vi } from 'vitest';
import { draftable } from '../src/greenhouse/answers.ts';
import { isUnchangedDraft } from '../src/greenhouse/drafted.ts';
import {
  DRAFT_MARK,
  type DraftsState,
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
      '<div class="image-container"><a class="logo"><img alt="Acme Logo"/></a></div><div class="job__title"><h1>Engineer</h1></div>';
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
    // The page's own events leave it outlined: only the person's typing takes it away.
    drafted.dispatchEvent(new Event('input', { bubbles: true }));
    expect(wrapper.hasAttribute(DRAFT_MARK)).toBe(true);
    expect(isUnchangedDraft('question_1', drafted.value)).toBe(true);
    expect(isUnchangedDraft('question_1', 'Because of the work, and more.')).toBe(false);
  });
});

const fresh = (): DraftsState => ({ refused: new Set() });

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
      {
        ok: true,
        state: 'ready',
        answers: { question_1: 'Because.', question_2: null },
        result: 'ok',
      },
    ]);
    expect(await runDrafts(() => f, document, 'greenhouse:acme', send, '', fresh(), wait)).toEqual({
      ok: true,
      placed: 1,
      none: 1,
      retry: 0,
      asked: true,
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
      await runDrafts(
        () => refused.f,
        document,
        'greenhouse:acme',
        refused.send,
        '',
        fresh(),
        refused.wait,
      ),
    ).toEqual({
      ok: false,
      reason: 'ai-runs',
    });
    const failed = setup([
      { ok: true, state: 'started', documentId: '01J8ZQ4Y3N5W6X7Y8Z9A0B1C2D' },
      { ok: true, state: 'failed', message: 'There was no job to draft answers for.' },
    ]);
    expect(
      await runDrafts(
        () => failed.f,
        document,
        'greenhouse:acme',
        failed.send,
        '',
        fresh(),
        failed.wait,
      ),
    ).toEqual({
      ok: false,
      reason: 'stopped',
      message: 'There was no job to draft answers for.',
    });
  });

  it('sends nothing when no open question is left', async () => {
    const { send, wait } = setup([]);
    const empty = form(line('first_name', 'First Name'));
    expect(
      await runDrafts(() => empty, document, 'greenhouse:acme', send, '', fresh(), wait),
    ).toEqual({
      ok: true,
      placed: 0,
      none: 0,
      retry: 0,
      asked: false,
    });
    expect(send).not.toHaveBeenCalled();
  });

  it('follows a run still going on the next click, without asking for another', async () => {
    const { f, send, sent } = setup([
      { ok: true, state: 'started', documentId: '01J8ZQ4Y3N5W6X7Y8Z9A0B1C2D' },
      ...Array(100).fill({ ok: true, state: 'drafting' }),
    ]);
    const state = fresh();
    const wait = vi.fn(async () => {});
    expect(await runDrafts(() => f, document, 'greenhouse:acme', send, '', state, wait)).toEqual({
      ok: false,
      reason: 'still',
    });
    expect(state.pending).toBe('01J8ZQ4Y3N5W6X7Y8Z9A0B1C2D');
    const ready = setup([
      { ok: true, state: 'ready', answers: { question_1: 'Because.' }, result: 'ok' },
    ]);
    expect(
      await runDrafts(() => ready.f, document, 'greenhouse:acme', ready.send, '', state, wait),
    ).toEqual({ ok: true, placed: 1, none: 0, retry: 0, asked: true });
    expect(ready.sent).toEqual([
      { type: 'draft-status', documentId: '01J8ZQ4Y3N5W6X7Y8Z9A0B1C2D' },
    ]);
    expect(state.pending).toBeUndefined();
    expect(sent.filter((r) => r.type === 'draft-answers')).toHaveLength(1);
  });

  it('keeps waiting through a few failed checks; a question with no honest answer isn’t asked again', async () => {
    const { f, send, sent } = setup([
      { ok: true, state: 'started', documentId: '01J8ZQ4Y3N5W6X7Y8Z9A0B1C2D' },
      { ok: false, reason: 'failed' },
      { ok: false, reason: 'failed' },
      {
        ok: true,
        state: 'ready',
        answers: { question_1: 'Because.', question_2: null },
        result: 'ok',
      },
    ]);
    const state = fresh();
    expect(
      await runDrafts(
        () => f,
        document,
        'greenhouse:acme',
        send,
        '',
        state,
        async () => {},
      ),
    ).toEqual({ ok: true, placed: 1, none: 1, retry: 0, asked: true });
    expect(state.refused).toEqual(new Set(['question_2']));
    expect(sent).toHaveLength(4);
    // question_1 is drafted now and question_2 was refused: nothing left to ask.
    expect(draftQuestions(f, state.refused)).toEqual([]);
  });

  it('places drafts in the form the page shows when they arrive, and says when none went in', async () => {
    const { send } = setup([
      { ok: true, state: 'started', documentId: '01J8ZQ4Y3N5W6X7Y8Z9A0B1C2D' },
      { ok: true, state: 'ready', answers: { question_1: 'Because.' }, result: 'ok' },
    ]);
    let current: ParentNode = form(area('question_1', 'Why Acme?'));
    const wait = vi.fn(async () => {
      // The page draws the form again meanwhile, and the person answers it there.
      current = form(area('question_1', 'Why Acme?'));
      (document.getElementById('question_1') as HTMLTextAreaElement).value = 'Mine.';
    });
    expect(
      await runDrafts(() => current, document, 'greenhouse:acme', send, '', fresh(), wait),
    ).toEqual({ ok: false, reason: 'changed' });
    expect((document.getElementById('question_1') as HTMLTextAreaElement).value).toBe('Mine.');
  });

  it('asks at most six, leaves out a limit or ID the API refuses, never an empty title', () => {
    const f = form(
      ...Array.from({ length: 8 }, (_, i) => area(`question_${i}`, `Tell us about project ${i}.`)),
      area('question_big', 'Tell us more.', 'maxlength="524288"'),
      area(`q${'x'.repeat(200)}`, 'Tell us about a long one.'),
    );
    expect(draftQuestions(f).map((q) => q.id)).toEqual(
      Array.from({ length: 6 }, (_, i) => `question_${i}`),
    );
    const late = draftQuestions(f, new Set(Array.from({ length: 8 }, (_, i) => `question_${i}`)));
    expect(late).toEqual([{ id: 'question_big', question: 'Tell us more.' }]);
    document.title = '';
    document.body.innerHTML = '';
    expect(pageJob(document, 'greenhouse:acme').title).toBe('A role at acme');
  });

  it('drafts a question about rating or experience, not one about pay or start dates', () => {
    const q = (label: string) => draftable({ id: 'question_1', label, kind: 'text' });
    expect(q('How would you rate your proficiency in Python? Explain.')).toBe(true);
    expect(q('Where would you start when debugging a slow service?')).toBe(true);
    expect(q('What is your expected hourly rate?')).toBe(false);
    expect(q('When can you start?')).toBe(false);
    expect(q('What is your notice period?')).toBe(false);
  });

  it('a run with no honest answer for any question: none of them is offered again', async () => {
    const { f, send } = setup([
      { ok: true, state: 'started', documentId: '01J8ZQ4Y3N5W6X7Y8Z9A0B1C2D' },
      { ok: true, state: 'failed', error: 'no_honest_draft', message: 'No answer…' },
    ]);
    const state = fresh();
    await runDrafts(
      () => f,
      document,
      'greenhouse:acme',
      send,
      '',
      state,
      async () => {},
    );
    expect(state.refused).toEqual(new Set(['question_1', 'question_2']));
    expect(draftQuestions(f, state.refused)).toEqual([]);
  });

  it('a partial run’s unsettled questions stay offered, and are said as worth another try', async () => {
    const { f, send } = setup([
      { ok: true, state: 'started', documentId: '01J8ZQ4Y3N5W6X7Y8Z9A0B1C2D' },
      {
        ok: true,
        state: 'ready',
        answers: { question_1: 'Because.', question_2: null },
        result: 'partial',
      },
    ]);
    const state = fresh();
    expect(
      await runDrafts(
        () => f,
        document,
        'greenhouse:acme',
        send,
        '',
        state,
        async () => {},
      ),
    ).toEqual({ ok: true, placed: 1, none: 0, retry: 1, asked: true });
    expect(state.refused.size).toBe(0);
    expect(draftQuestions(f, state.refused).map((q) => q.id)).toEqual(['question_2']);
  });

  it('follows a run already under way for this job (a reload lost track of it)', async () => {
    const { f, send, sent } = setup([
      { ok: true, state: 'busy', documentId: '01J8ZQ4Y3N5W6X7Y8Z9A0B1C2E' },
      { ok: true, state: 'ready', answers: { question_1: 'Because.' }, result: 'ok' },
    ]);
    expect(
      await runDrafts(
        () => f,
        document,
        'greenhouse:acme',
        send,
        '',
        fresh(),
        async () => {},
      ),
    ).toEqual({ ok: true, placed: 1, none: 0, retry: 0, asked: true });
    expect(sent[1]).toEqual({ type: 'draft-status', documentId: '01J8ZQ4Y3N5W6X7Y8Z9A0B1C2E' });
  });

  it('stops asking and places nothing once its panel is gone; a gone run is forgotten', async () => {
    const { f, send, sent } = setup([
      { ok: true, state: 'started', documentId: '01J8ZQ4Y3N5W6X7Y8Z9A0B1C2D' },
      { ok: true, state: 'ready', answers: { question_1: 'Because.' }, result: 'ok' },
    ]);
    let alive = true;
    const wait = async () => {
      alive = false;
    };
    expect(
      (
        await runDrafts(
          () => f,
          document,
          'greenhouse:acme',
          send,
          '',
          fresh(),
          wait,
          () => alive,
        )
      ).ok,
    ).toBe(false);
    expect(sent).toHaveLength(1);
    expect((document.getElementById('question_1') as HTMLTextAreaElement).value).toBe('');
    const gone = setup([{ ok: true, state: 'gone' }]);
    const state: DraftsState = { pending: '01J8ZQ4Y3N5W6X7Y8Z9A0B1C2D', refused: new Set() };
    expect(
      await runDrafts(
        () => gone.f,
        document,
        'greenhouse:acme',
        gone.send,
        '',
        state,
        async () => {},
      ),
    ).toEqual({ ok: false, reason: 'stopped' });
    expect(state.pending).toBeUndefined();
  });

  it('reads the company from the board’s own header logo only', () => {
    document.title = 'Careers';
    document.body.innerHTML =
      '<footer><img alt="Greenhouse Logo"/></footer><div class="job__title"><h1>Engineer</h1></div>';
    expect(pageJob(document, 'greenhouse:acme').companyName).toBe('acme');
    document.body.innerHTML =
      '<div class="image-container"><a class="logo"><img alt="Discord Logo"/></a></div>';
    expect(pageJob(document, 'greenhouse:discord').companyName).toBe('Discord');
  });

  it('says offline when every check failed offline, and keeps following the run', async () => {
    const { f, send } = setup([
      { ok: true, state: 'started', documentId: '01J8ZQ4Y3N5W6X7Y8Z9A0B1C2D' },
      ...Array(5).fill({ ok: false, reason: 'offline' }),
    ]);
    const state = fresh();
    expect(
      await runDrafts(
        () => f,
        document,
        'greenhouse:acme',
        send,
        '',
        state,
        async () => {},
      ),
    ).toEqual({ ok: false, reason: 'offline' });
    expect(state.pending).toBe('01J8ZQ4Y3N5W6X7Y8Z9A0B1C2D');
  });

  it('remembers refusals of a run it found under way', async () => {
    const { f, send } = setup([
      { ok: true, state: 'busy', documentId: '01J8ZQ4Y3N5W6X7Y8Z9A0B1C2E' },
      { ok: true, state: 'failed', error: 'no_honest_draft' },
    ]);
    const state = fresh();
    await runDrafts(
      () => f,
      document,
      'greenhouse:acme',
      send,
      '',
      state,
      async () => {},
    );
    expect(state.refused).toEqual(new Set(['question_1', 'question_2']));
  });

  it('drafts ordinary questions that only sound like referrals or earlier applications', () => {
    const q = (label: string) => draftable({ id: 'question_1', label, kind: 'text' });
    expect(q('Tell us about a time you had to get to know someone very different from you.')).toBe(
      true,
    );
    expect(q('Describe a time you applied for funding or a grant.')).toBe(true);
    expect(q('Do you know anyone who works at Acme?')).toBe(false);
    expect(q('Have you previously applied to Acme?')).toBe(false);
    expect(q('Do you have any relatives working here?')).toBe(false);
  });
});

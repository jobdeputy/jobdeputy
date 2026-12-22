import {
  ANSWER_DRAFT_QUESTIONS,
  ANSWER_FIELD_ID_CHARS,
  ANSWER_POSTING_CHARS,
  ANSWER_QUESTION_CHARS,
} from '@jobdeputy/shared/answer-drafts';
import type { ContentRequest, DraftJob, DraftQuestion, DraftsAnswer } from '../messages.ts';
import { draftable } from './answers.ts';
import { setText } from './dom.ts';
import { rememberDraft } from './drafted.ts';
import { DRAFT_MARK, isEmpty, scan, wrapperOf } from './fill.ts';

export { DRAFT_MARK };

/**
 * #160: AI-drafted answers to a form's open questions, on the person's click. The form's open
 * long answers are sent with the job as the page shows it; one run drafts them (one AI run); each
 * draft goes into its field only while the field is still empty, outlined, for the person to read
 * and make their own. Nothing is saved here: the drafts live in the page's fields.
 */

/** How often the run is asked about, and how long at most (the API stops a run after an hour). */
export const POLL_MS = 3_000;
export const POLL_LIMIT_MS = 5 * 60_000;

/** A field limit the API takes (a larger one, a framework's default, is no limit at all). */
const MAX_LIMIT = 100_000;

/** A form's long answer, as the drafts read and fill it. */
export interface DraftField {
  key: string;
  label: string;
  element: HTMLTextAreaElement;
  /** Where its outline goes. */
  wrapper: HTMLElement;
  empty: boolean;
}

/** What differs by job site: a form's long answers, and the job its page is for. */
export interface DraftPage {
  fields(form: ParentNode): DraftField[];
  /** Null when it couldn't be read now: nothing is asked for. */
  job(): DraftJob | null | Promise<DraftJob | null>;
}

/** Greenhouse's long answers. */
function greenhouseFields(form: ParentNode): DraftField[] {
  return scan(form).flatMap((field): DraftField[] => {
    const [element] = field.elements;
    if (!(element instanceof HTMLTextAreaElement)) return [];
    const { key, label } = field;
    return [{ key, label, element, wrapper: wrapperOf(element), empty: isEmpty(field) }];
  });
}

/**
 * The form's open questions AI may draft: empty long answers, as `draftable` says, at most as
 * many as one run drafts (the rest wait for the next click), and none a run already found no
 * honest answer for (`skip`).
 */
export function draftQuestions(
  form: ParentNode,
  skip: ReadonlySet<string> = new Set(),
  fields: DraftPage['fields'] = greenhouseFields,
): DraftQuestion[] {
  const questions: DraftQuestion[] = [];
  for (const field of fields(form)) {
    if (!field.empty) continue;
    if (skip.has(field.key) || field.key.length > ANSWER_FIELD_ID_CHARS) continue;
    if (!field.label || !draftable({ id: field.key, label: field.label, kind: 'text' })) continue;
    const question = field.label.slice(0, ANSWER_QUESTION_CHARS);
    const limit = field.element.maxLength;
    questions.push({
      id: field.key,
      question,
      ...(limit > 0 && limit <= MAX_LIMIT ? { maxChars: limit } : {}),
    });
    if (questions.length === ANSWER_DRAFT_QUESTIONS) break;
  }
  return questions;
}

const text = (node: Element | null | undefined) =>
  (node as HTMLElement | null | undefined)?.innerText?.trim() ?? node?.textContent?.trim() ?? '';

/**
 * The job as the page shows it: its title, the company's name ("Job Application for {title} at
 * {company}", else the logo's "{company} Logo", else the board's key), and its description (the
 * title when the page has none, as a company site's frame may).
 */
export function pageJob(doc: Document, companyKey: string): DraftJob {
  const fromTitle = /^Job Application for (.+) at (.+)$/.exec(doc.title.trim());
  const logo = /^(.+) Logo$/.exec(
    // The board's own header logo only (a footer's or a partner's names another company).
    doc.querySelector('.image-container .logo img[alt$=" Logo"]')?.getAttribute('alt') ?? '',
  );
  const companyName =
    fromTitle?.[2]?.trim() || logo?.[1]?.trim() || companyKey.replace(/^greenhouse:/, '');
  // Never empty (a frame may have no heading and no title): the API needs one.
  const title =
    text(doc.querySelector('.job__title h1')) ||
    fromTitle?.[1]?.trim() ||
    doc.title.trim() ||
    `A role at ${companyName}`;
  const description = text(doc.querySelector('.job__description')) || title;
  return {
    title: title.slice(0, 300),
    companyName: companyName.slice(0, 200),
    description: description.slice(0, ANSWER_POSTING_CHARS),
  };
}

/**
 * Puts each draft into its field while the field is still empty (the person's own words stay),
 * outlined in `color` until they change it. Says how many went in.
 */
export function placeDrafts(
  form: ParentNode,
  answers: Record<string, string | null>,
  color: string,
  fields: DraftPage['fields'] = greenhouseFields,
): number {
  const doc = (form as Node).ownerDocument ?? (form as Document);
  if (!doc.getElementById('jobdeputy-draft-style')) {
    const style = doc.createElement('style');
    style.id = 'jobdeputy-draft-style';
    style.textContent = `[${DRAFT_MARK}]{outline:2px solid ${color || 'Highlight'};outline-offset:6px;border-radius:6px}`;
    doc.head.append(style);
  }
  let placed = 0;
  for (const { key, element, wrapper, empty } of fields(form)) {
    const draft = answers[key];
    if (!draft || !empty) continue;
    if (!setText(element, draft)) continue;
    placed += 1;
    // Unchanged, it's the AI's words (never offered to save as the person's): by key and text.
    rememberDraft(key, draft);
    wrapper.setAttribute(DRAFT_MARK, '');
    // The outline goes once the person types in it (their own events only, not the page's).
    const typed = (event: Event) => {
      if (!event.isTrusted) return;
      wrapper.removeAttribute(DRAFT_MARK);
      element.removeEventListener('input', typed);
    };
    element.addEventListener('input', typed);
  }
  return placed;
}

export type DraftsOutcome =
  /**
   * `none`: questions with no honest answer from the résumé; `retry`: ones the run couldn't
   * settle (out of tries), worth another click; `asked`: false when nothing was left to ask.
   */
  | { ok: true; placed: number; none: number; retry: number; asked: boolean }
  | {
      ok: false;
      reason:
        | 'signed-out'
        | 'offline'
        | 'failed'
        | 'ai-runs'
        | 'daily'
        | 'busy'
        | 'no-resume'
        | 'no-model'
        | 'key'
        | 'paused'
        | 'stopped'
        | 'still'
        | 'changed';
      /** The API's own words for why, when it gave them. */
      message?: string;
    };

/**
 * What a panel remembers between clicks: a run still going when the panel stopped waiting (the
 * next click follows it, never asks for another), and the questions a run found no honest answer
 * for (never asked again in this panel).
 */
export interface DraftsState {
  pending?: string | undefined;
  /** The questions the pending run was asked (unknown when it was found under way). */
  asking?: string[] | undefined;
  refused: Set<string>;
}

/** Status checks that may fail in a row (a throttle, a blip) before the panel stops waiting. */
const FAILURES_ALLOWED = 3;

/**
 * One drafting run: asked for (or the pending one followed), followed until it ends, its drafts
 * placed in the form on the page then (`form`: the page may have drawn it again meanwhile).
 */
export async function runDrafts(
  form: () => ParentNode,
  doc: Document,
  companyKey: string,
  send: (request: ContentRequest) => Promise<unknown>,
  color: string,
  state: DraftsState,
  wait: (ms: number) => Promise<void> = (ms) => new Promise((done) => setTimeout(done, ms)),
  /** False once the panel that started the run is gone: nothing more is asked or placed. */
  alive: () => boolean = () => true,
  page: DraftPage = { fields: greenhouseFields, job: () => pageJob(doc, companyKey) },
): Promise<DraftsOutcome> {
  let documentId = state.pending;
  if (!documentId) {
    const questions = draftQuestions(form(), state.refused, page.fields);
    if (questions.length === 0) return { ok: true, placed: 0, none: 0, retry: 0, asked: false };
    const job = await page.job();
    if (!job || !alive()) return { ok: false, reason: 'failed' };
    const asked = (await send({
      type: 'draft-answers',
      job,
      questions,
    }).catch(() => null)) as DraftsAnswer | null;
    if (!asked) return { ok: false, reason: 'failed' };
    if (!asked.ok) return asked;
    if (asked.state === 'started') {
      state.asking = questions.map((q) => q.id);
    } else if (asked.state === 'busy') {
      // A run for this job is under way (a reload lost track of it): followed, not repeated.
      state.asking = undefined;
    } else {
      return { ok: false, reason: 'failed' };
    }
    documentId = asked.documentId;
    state.pending = documentId;
  }
  let failures = 0;
  for (let waited = 0; waited < POLL_LIMIT_MS; waited += POLL_MS) {
    await wait(POLL_MS);
    if (!alive()) return { ok: false, reason: 'failed' };
    const now = (await send({ type: 'draft-status', documentId }).catch(
      () => null,
    )) as DraftsAnswer | null;
    if (now?.ok === false && now.reason === 'signed-out') return now;
    // A lost or refused answer (the worker restarting, a throttle, a blip): asked again on the
    // next turn, a few times; the run goes on meanwhile.
    if (!now?.ok) {
      failures += 1;
      // Offline throughout: said as offline (the run goes on; the next click follows it).
      if (failures > FAILURES_ALLOWED) {
        return { ok: false, reason: now?.reason === 'offline' ? 'offline' : 'still' };
      }
      continue;
    }
    failures = 0;
    if (now.state === 'drafting' || now.state === 'started' || now.state === 'busy') continue;
    // A run found under way: its questions are the ones a click would ask now.
    const asking =
      state.asking ?? draftQuestions(form(), state.refused, page.fields).map((q) => q.id);
    state.pending = undefined;
    state.asking = undefined;
    if (now.state === 'gone') return { ok: false, reason: 'stopped' };
    if (now.state === 'failed') {
      // No honest answer for any of them: not asked again (another click would spend a run).
      if (now.error === 'no_honest_draft') for (const id of asking) state.refused.add(id);
      return { ok: false, reason: 'stopped', ...(now.message ? { message: now.message } : {}) };
    }
    if (!alive()) return { ok: false, reason: 'failed' };
    const nulls = Object.keys(now.answers).filter((id) => now.answers[id] === null);
    // A partial run's nulls ran out of tries: worth another click. Otherwise, refusals.
    if (now.result === 'ok') for (const id of nulls) state.refused.add(id);
    const drafted = Object.keys(now.answers).length - nulls.length;
    const placed = placeDrafts(form(), now.answers, color, page.fields);
    // Drafts came, but their fields had answers by then (or the form changed): none went in.
    if (placed === 0 && drafted > 0) return { ok: false, reason: 'changed' };
    const partial = now.result === 'partial';
    return {
      ok: true,
      placed,
      none: partial ? 0 : nulls.length,
      retry: partial ? nulls.length : 0,
      asked: true,
    };
  }
  // Still queued or drafting: the next click follows this run.
  return { ok: false, reason: 'still' };
}

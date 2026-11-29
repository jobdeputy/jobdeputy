import {
  ANSWER_DRAFT_QUESTIONS_MAX,
  ANSWER_POSTING_CHARS,
  ANSWER_QUESTION_CHARS,
} from '@jobdeputy/shared/answer-drafts';
import type { ContentRequest, DraftJob, DraftQuestion, DraftsAnswer } from '../messages.ts';
import { draftable } from './answers.ts';
import { setText } from './dom.ts';
import { isEmpty, scan, wrapperOf } from './fill.ts';

/**
 * #160: AI-drafted answers to a form's open questions, on the person's click. The form's open
 * long answers are sent with the job as the page shows it; one run drafts them (one AI run); each
 * draft goes into its field only while the field is still empty, outlined, for the person to read
 * and make their own. Nothing is saved here: the drafts live in the page's fields.
 */

/** A drafted field's mark: outlined on the page until the person changes the draft. */
export const DRAFT_MARK = 'data-jobdeputy-draft';
/** How often the run is asked about, and how long at most (the API stops a run after an hour). */
export const POLL_MS = 3_000;
export const POLL_LIMIT_MS = 5 * 60_000;

/** The form's open questions AI may draft: empty long answers, as `draftable` says. */
export function draftQuestions(form: ParentNode): DraftQuestion[] {
  const questions: DraftQuestion[] = [];
  for (const field of scan(form)) {
    const [element] = field.elements;
    if (!(element instanceof HTMLTextAreaElement) || !isEmpty(field)) continue;
    if (!field.label || !draftable({ id: field.key, label: field.label, kind: 'text' })) continue;
    const question = field.label.slice(0, ANSWER_QUESTION_CHARS);
    questions.push({
      id: field.key,
      question,
      ...(element.maxLength > 0 ? { maxChars: element.maxLength } : {}),
    });
    if (questions.length === ANSWER_DRAFT_QUESTIONS_MAX) break;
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
  const title = text(doc.querySelector('.job__title h1')) || fromTitle?.[1]?.trim() || doc.title;
  const logo = /^(.+) Logo$/.exec(
    doc.querySelector('img[alt$=" Logo"]')?.getAttribute('alt') ?? '',
  );
  const companyName =
    fromTitle?.[2]?.trim() || logo?.[1]?.trim() || companyKey.replace(/^greenhouse:/, '');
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
): number {
  const doc = (form as Node).ownerDocument ?? (form as Document);
  if (!doc.getElementById('jobdeputy-draft-style')) {
    const style = doc.createElement('style');
    style.id = 'jobdeputy-draft-style';
    style.textContent = `[${DRAFT_MARK}]{outline:2px solid ${color || 'Highlight'};outline-offset:6px;border-radius:6px}`;
    doc.head.append(style);
  }
  let placed = 0;
  for (const field of scan(form)) {
    const draft = answers[field.key];
    const [element] = field.elements;
    if (!draft || !(element instanceof HTMLTextAreaElement) || !isEmpty(field)) continue;
    if (!setText(element, draft)) continue;
    placed += 1;
    const wrapper = wrapperOf(element);
    wrapper.setAttribute(DRAFT_MARK, '');
    // The outline goes once the person makes the draft their own.
    element.addEventListener('input', () => wrapper.removeAttribute(DRAFT_MARK), { once: true });
  }
  return placed;
}

export type DraftsOutcome =
  | { ok: true; placed: number; none: number }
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
        | 'stopped';
      /** The API's own words for why, when it gave them. */
      message?: string;
    };

/**
 * One drafting run: asked for, followed until it ends, its drafts placed. `questions` are the
 * form's open ones when the person clicked.
 */
export async function runDrafts(
  form: ParentNode,
  doc: Document,
  companyKey: string,
  send: (request: ContentRequest) => Promise<unknown>,
  color: string,
  wait: (ms: number) => Promise<void> = (ms) => new Promise((done) => setTimeout(done, ms)),
): Promise<DraftsOutcome> {
  const questions = draftQuestions(form);
  if (questions.length === 0) return { ok: true, placed: 0, none: 0 };
  const asked = (await send({
    type: 'draft-answers',
    job: pageJob(doc, companyKey),
    questions,
  }).catch(() => null)) as DraftsAnswer | null;
  if (!asked) return { ok: false, reason: 'failed' };
  if (!asked.ok) return asked;
  if (asked.state !== 'started') return { ok: false, reason: 'failed' };
  for (let waited = 0; waited < POLL_LIMIT_MS; waited += POLL_MS) {
    await wait(POLL_MS);
    const now = (await send({ type: 'draft-status', documentId: asked.documentId }).catch(
      () => null,
    )) as DraftsAnswer | null;
    // A lost answer (the worker restarting, a blip): asked again on the next turn.
    if (!now || (!now.ok && now.reason === 'offline')) continue;
    if (!now.ok) return now;
    if (now.state === 'drafting' || now.state === 'started') continue;
    if (now.state === 'failed') {
      return { ok: false, reason: 'stopped', ...(now.message ? { message: now.message } : {}) };
    }
    const placed = placeDrafts(form, now.answers, color);
    const none = Object.values(now.answers).filter((answer) => answer === null).length;
    return { ok: true, placed, none };
  }
  return { ok: false, reason: 'stopped' };
}

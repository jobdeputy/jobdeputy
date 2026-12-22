import {
  ANSWER_DRAFT_QUESTIONS_MAX,
  ANSWER_FIELD_ID_CHARS,
  ANSWER_POSTING_CHARS,
  ANSWER_QUESTION_CHARS,
} from '@jobdeputy/shared/answer-drafts';
import type { AutoApplyAnswer, ExtensionHello } from '@jobdeputy/shared/extension';
import { FILL_IN_FIELDS, type FillInField } from '@jobdeputy/shared/fill-ins';
import { ANSWER_MAX, cleanQuestion, QUESTION_MAX } from '@jobdeputy/shared/questions';
import type { ApiResult } from './api.ts';
import type { AuthStatus, SignInOutcome } from './auth/session.ts';
import type { FillData } from './fill/data.ts';
import { confirmationOf, type Posting, postingOf } from './fill/posting.ts';
import { MAX_NEW_ANSWERS, type NewAnswer, type NewDetail } from './greenhouse/new-answers.ts';
import type { Readiness } from './readiness.ts';
import type { ReportBody, ReportOutcome } from './report.ts';

/**
 * #54 (decision 0020): what the extension's own pages ask its service worker, which alone holds
 * the tokens. Content scripts (PR C) get a separate, smaller set of their own.
 */
export type Request =
  | { type: 'status' }
  | { type: 'sign-in'; different?: boolean }
  /** Waits for the sign-in at work (null when none is); never opens a window. */
  | { type: 'sign-in-wait' }
  | { type: 'sign-out' }
  | { type: 'readiness' }
  /** #164: the last requests' IDs, which a report shows the person and attaches. */
  | { type: 'report-trace' }
  /** #164: the person's report of a problem. */
  | { type: 'report'; report: ReportBody };

/** `unconfigured`: a build without sign-in settings (CI, or a dev build without .env.local). */
export type Status = (AuthStatus & { signingIn: boolean }) | { state: 'unconfigured' };

/** What each request is answered with. Any answer may also be null: the worker failed. */
export interface Responses {
  status: Status;
  'sign-in': SignInOutcome;
  'sign-in-wait': SignInOutcome | null;
  'sign-out': null;
  readiness: ApiResult<Readiness>;
  'report-trace': string[];
  report: ReportOutcome;
}

/**
 * The sender is one of this extension's own pages (the popup, as a popup or opened in a tab), not
 * a content script or a site. Chrome sets `sender.url`: a content script's is the web page's.
 */
export function fromOwnPage(sender: { id?: string; url?: string }, extensionId: string): boolean {
  return (
    sender.id === extensionId &&
    typeof sender.url === 'string' &&
    sender.url.startsWith(`chrome-extension://${extensionId}/`)
  );
}

export function isRequest(value: unknown): value is Request {
  const type = (value as { type?: unknown } | null)?.type;
  return (
    type === 'status' ||
    type === 'sign-in' ||
    type === 'sign-in-wait' ||
    type === 'sign-out' ||
    type === 'readiness' ||
    type === 'report-trace' ||
    type === 'report'
  );
}

/**
 * #54 PR C: what a content script may ask, and only from a Greenhouse application form: the
 * answers to fill it with. The job is taken from the sender's own address (Chrome sets it, for
 * the frame that sent it), never from the message, so a page can't ask for another job's files.
 */
export type ContentRequest =
  | { type: 'fill-data' }
  /** #54 PR D: was this tab opened by Auto apply for this job? Asked once; the answer is used up. */
  | { type: 'auto-fill' }
  /** #54 PR D, on a confirmation page: is there an application to record? */
  | { type: 'application' }
  /** #54 PR D, on a confirmation page: record it (`new` → `applied`). */
  | { type: 'record-application' }
  /** #119, from a form as it is submitted: the questions the person answered themselves. */
  | { type: 'form-answers'; answers: NewAnswer[]; details: NewDetail[] }
  /** #119, on a confirmation page: which of those are new ("Save N new answers?"). */
  | { type: 'new-answers' }
  /** #119, on a confirmation page: save these (by question; their text is the form's). */
  | { type: 'save-answers'; questions: string[]; fields: FillInField[] }
  /** #119, on a confirmation page: Don't save (nothing waits any more). */
  | { type: 'forget-answers' }
  /** #160, from a form, on the person's click: AI drafts of its open questions (one AI run). */
  | { type: 'draft-answers'; job: DraftJob; questions: DraftQuestion[] }
  /** #160: how that run stands, and its drafts once ready. */
  | { type: 'draft-status'; documentId: string };

/** #160: the job as the page shows it (the API uses it when the job isn't in the list). */
export interface DraftJob {
  title: string;
  companyName: string;
  description: string;
}
/** #160: an open question, by its field's ID (the draft comes back by it). */
export interface DraftQuestion {
  id: string;
  question: string;
  maxChars?: number;
}
/** #160: the worker's answer to `draft-answers` and `draft-status`. */
export type DraftsAnswer =
  | { ok: true; state: 'started'; documentId: string }
  | { ok: true; state: 'drafting' }
  | {
      ok: true;
      state: 'ready';
      answers: Record<string, string | null>;
      /** partial: some questions ran out of tries (their null isn't a refusal). */
      result: 'ok' | 'partial';
    }
  | { ok: true; state: 'failed'; error?: string; message?: string }
  /** The run is gone (it ended long ago, or was never this person's). */
  | { ok: true; state: 'gone' }
  /** A run for this job is under way: the one to follow. */
  | { ok: true; state: 'busy'; documentId: string }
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
        | 'paused';
      message?: string;
    };
export type FillDataResponse = ApiResult<FillData> | null;

const CONTENT_TYPES = new Set([
  'fill-data',
  'auto-fill',
  'application',
  'record-application',
  'new-answers',
  'forget-answers',
]);

/** A string a save could keep (the API's limits; a question as kept, without its marks). */
const fits = (value: unknown, max: number, question = false) =>
  typeof value === 'string' &&
  value.length > 0 &&
  value.length <= max * 2 &&
  (question ? cleanQuestion(value) : value).length <= max;

/** #118: a profile detail a form gave (its field, a value the API checks again, as shown). */
function isDetail(value: unknown): value is NewDetail {
  if (typeof value !== 'object' || value === null) return false;
  const detail = value as Record<string, unknown>;
  return (
    Object.keys(detail).length === 3 &&
    (FILL_IN_FIELDS as readonly unknown[]).includes(detail.field) &&
    (typeof detail.value === 'boolean' || fits(detail.value, 500)) &&
    fits(detail.shown, 500)
  );
}

/** A string of 1 to `max` characters. */
const within = (value: unknown, max: number) =>
  typeof value === 'string' && value.trim().length > 0 && value.length <= max;

function isDraftJob(value: unknown): value is DraftJob {
  if (typeof value !== 'object' || value === null) return false;
  const job = value as Record<string, unknown>;
  return (
    Object.keys(job).length === 3 &&
    within(job.title, 300) &&
    within(job.companyName, 200) &&
    within(job.description, ANSWER_POSTING_CHARS)
  );
}

function isDraftQuestion(value: unknown): value is DraftQuestion {
  if (typeof value !== 'object' || value === null) return false;
  const question = value as Record<string, unknown>;
  const keys = Object.keys(question).length;
  return (
    (keys === 2 || (keys === 3 && 'maxChars' in question)) &&
    typeof question.id === 'string' &&
    question.id.length > 0 &&
    question.id.length <= ANSWER_FIELD_ID_CHARS &&
    within(question.question, ANSWER_QUESTION_CHARS) &&
    (question.maxChars === undefined ||
      (Number.isInteger(question.maxChars) &&
        (question.maxChars as number) >= 1 &&
        (question.maxChars as number) <= 100_000))
  );
}

const DOCUMENT_ID = /^[0-9A-HJKMNP-TV-Z]{26}$/;

export function isContentRequest(value: unknown): value is ContentRequest {
  if (typeof value !== 'object' || value === null) return false;
  const message = value as Record<string, unknown>;
  const keys = Object.keys(message).length;
  if (message.type === 'draft-answers') {
    return (
      keys === 3 &&
      isDraftJob(message.job) &&
      Array.isArray(message.questions) &&
      message.questions.length > 0 &&
      message.questions.length <= ANSWER_DRAFT_QUESTIONS_MAX &&
      message.questions.every(isDraftQuestion) &&
      new Set(message.questions.map((q: DraftQuestion) => q.id)).size === message.questions.length
    );
  }
  if (message.type === 'draft-status') {
    return (
      keys === 2 && typeof message.documentId === 'string' && DOCUMENT_ID.test(message.documentId)
    );
  }
  if (message.type === 'form-answers') {
    return (
      keys === 3 &&
      Array.isArray(message.details) &&
      message.details.length <= FILL_IN_FIELDS.length &&
      message.details.every(isDetail) &&
      Array.isArray(message.answers) &&
      message.answers.length <= MAX_NEW_ANSWERS &&
      message.answers.every(
        (answer) =>
          typeof answer === 'object' &&
          answer !== null &&
          Object.keys(answer).length === 2 &&
          fits((answer as NewAnswer).question, QUESTION_MAX, true) &&
          fits((answer as NewAnswer).answer, ANSWER_MAX),
      )
    );
  }
  if (message.type === 'save-answers') {
    return (
      keys === 3 &&
      Array.isArray(message.questions) &&
      Array.isArray(message.fields) &&
      message.questions.length + message.fields.length > 0 &&
      message.questions.length <= MAX_NEW_ANSWERS &&
      message.questions.every((question) => fits(question, QUESTION_MAX, true)) &&
      message.fields.length <= FILL_IN_FIELDS.length &&
      message.fields.every((field) => (FILL_IN_FIELDS as readonly unknown[]).includes(field))
    );
  }
  return typeof message.type === 'string' && CONTENT_TYPES.has(message.type) && keys === 1;
}

/** The requests a confirmation page makes; every other one comes from an application form. */
export const isConfirmationRequest = (request: ContentRequest) =>
  request.type === 'application' ||
  request.type === 'record-application' ||
  request.type === 'new-answers' ||
  request.type === 'save-answers' ||
  request.type === 'forget-answers';

/**
 * #54 PR D (decision 0020): what the web app may ask, from the origins in the manifest's
 * `externally_connectable` only: `hello` (installed? signed in?) and `auto-apply`, which opens the
 * job's Greenhouse form in a new tab and fills it there.
 */
export type ExternalRequest =
  | { type: 'hello' }
  | { type: 'auto-apply'; jobId: string; url: string }
  // #120: the person signed in or out on the site. Triggers only: never a token or a code.
  | { type: 'site-signed-in' }
  | { type: 'site-signed-out' };

/** Shared with the web app (`@jobdeputy/shared/extension`): one shape on both sides. */
export type HelloResponse = ExtensionHello;
export type AutoApplyResponse = AutoApplyAnswer;

const JOB_ID = /^[0-9a-f]{32}$/;

export function isExternalRequest(value: unknown): value is ExternalRequest {
  if (typeof value !== 'object' || value === null) return false;
  const message = value as Record<string, unknown>;
  if (
    message.type === 'hello' ||
    message.type === 'site-signed-in' ||
    message.type === 'site-signed-out'
  ) {
    return Object.keys(message).length === 1;
  }
  return (
    message.type === 'auto-apply' &&
    Object.keys(message).length === 3 &&
    typeof message.jobId === 'string' &&
    JOB_ID.test(message.jobId) &&
    typeof message.url === 'string' &&
    message.url.length <= 2048
  );
}

/**
 * The web app's page, from the origin Chrome sets for the sender (never from the message), in a
 * tab's top frame. Chrome already refuses origins outside `externally_connectable`; this checks
 * again, so a wider manifest by mistake still lets no other site in.
 */
export function fromSite(
  sender: { origin?: string | undefined; frameId?: number | undefined; tab?: unknown },
  origins: readonly string[],
): boolean {
  return (
    typeof sender.origin === 'string' &&
    origins.includes(sender.origin) &&
    sender.frameId === 0 &&
    Boolean(sender.tab)
  );
}

/**
 * The posting a content script runs on (a Greenhouse, Lever or Ashby form), or null: not ours,
 * not a tab, not a form.
 * Both addresses come from Chrome, never from the message. In the top frame it's the tab's
 * address, which follows the board's in-page navigation (`sender.url` stays the one the page
 * loaded at); the host permission for the forms lets the worker see it. In a frame (a company
 * site's embed), it's the frame's own address.
 */
export function contentPosting(
  sender: {
    id?: string | undefined;
    url?: string | undefined;
    frameId?: number | undefined;
    tab?: { url?: string | undefined } | undefined;
  },
  extensionId: string,
): Posting | null {
  if (sender.id !== extensionId || !sender.tab) return null;
  // The top frame's own sender.url may be a job it navigated away from: without the tab's
  // address, nothing.
  return postingOf(sender.frameId === 0 ? sender.tab.url : sender.url);
}

/**
 * #54 PR D: the posting a confirmation page confirms (Greenhouse's or Lever's), or null. The tab's own address
 * in its top frame only (Chrome sets it; the forms' host permission lets the worker see it).
 */
export function confirmationPosting(
  sender: {
    id?: string | undefined;
    frameId?: number | undefined;
    tab?: { url?: string | undefined } | undefined;
  },
  extensionId: string,
): Posting | null {
  if (sender.id !== extensionId || !sender.tab || sender.frameId !== 0) return null;
  return confirmationOf(sender.tab.url);
}

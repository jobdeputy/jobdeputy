/**
 * #54 (decision 0020): the browser extension's fixed identity, shared by the extension's manifest
 * and the infrastructure (the client's sign-in return addresses).
 *
 * The dev ID comes from a public key, `extension-dev-key.pub` (read by `extension-key.ts`, Node
 * only), set as the manifest's `key` in dev builds. Only the public half exists: unpacked loads
 * need no private key. As the key is public, anyone can load an unpacked extension with this ID,
 * so only dev stacks trust it. The Chrome Web Store gives the store item its own ID, which no one
 * else can take; prod trusts only that, once the item exists.
 */
/** The dev builds' ID, from the dev public key (`extension-key.ts`). Dev stacks only. */
export const EXTENSION_DEV_IDS: readonly string[] = ['pkdigeiognmabnigddaekkkmecnaiadf'];

/** Where `chrome.identity.launchWebAuthFlow` returns for an extension ID (Chrome intercepts it). */
export function extensionRedirectUrl(id: string): string {
  return `https://${id}.chromiumapp.org/`;
}

/** The store item's ID, added when the item exists (#54, before the listing). Every stack. */
export const EXTENSION_STORE_IDS: readonly string[] = [];

/** The `Origin` the extension's own pages and service worker send (managed login answers it). */
export function extensionOrigin(id: string): string {
  return `chrome-extension://${id}`;
}

/** OAuth scopes the extension asks for: who you are, and your email for the popup. */
export const EXTENSION_SCOPES: readonly string[] = ['openid', 'email'];

/**
 * The only API routes the extension's tokens may call (decision 0020, least privilege); each later
 * PR adds the ones it uses. Every other route asks for `WEB_SCOPE`, which the web app's sign-in
 * gives its tokens and managed login never gives the extension's.
 */
export const EXTENSION_API_ROUTES: readonly string[] = [
  // PR B: the popup's "ready to fill" lines.
  'GET /me/profile',
  'GET /me/documents',
  'GET /me/applicant',
  // PR C, the Greenhouse filler: the self-ID answers (decrypted for the user's own client, never
  // stored by it), the résumé file (the default's, or the company's tailored one) and the job's
  // cover letter. Reads only: every write stays the web app's.
  'GET /me/voluntary',
  'GET /me/documents/{documentId}',
  'GET /me/tailorings',
  'GET /me/tailorings/{documentId}',
  'GET /me/cover-letters',
  'GET /me/cover-letters/{documentId}',
  // PR D: on a Greenhouse confirmation page, the panel asks "Mark as applied?" only for a job in
  // the user's list with stage New, and records it. Its one write, and the API takes from an
  // extension token only `EXTENSION_STAGE_CHANGE` (the web app's tokens move a job anywhere).
  'GET /me/jobs/{jobId}',
  'PUT /me/jobs/{jobId}/stage',
  // #119: the person's own answers to other questions, to fill a form with, and "Save N new
  // answers" after it: an add only (never a change or delete; those stay the web app's).
  'GET /me/questions',
  'POST /me/questions/answers',
  // #159: a résumé's education only (school, degree, field, dates; the extension asks for the
  // default's), to fill a form's education rows: never the rest of the résumé.
  'GET /me/documents/{documentId}/education',
  // #118: the profile's details typed on a form, in the same "Save N new answers": add-only
  // (each only where the profile has none; changing one stays the web app's).
  'POST /me/profile/fill-ins',
  // #160: on the person's click, AI drafts of a form's open questions (one free AI run, or their
  // own key), and the run's drafts once ready. Its only write is the run itself.
  'POST /me/answer-drafts',
  'GET /me/answer-drafts/{documentId}',
  // #164: "Report a problem" in the popup: what the person wrote and sends (5 a day), never an
  // answer, a résumé or their email. It writes the report alone.
  'POST /me/reports',
];

/**
 * PR D (decision 0020): the only stage change the API accepts from an extension token, recording
 * an application to a job at stage New (also one hidden or closed: the user really applied).
 * Every other change (undo, later stages) stays the web app's.
 */
export const EXTENSION_STAGE_CHANGE = { stage: 'applied', from: 'new' } as const;

/**
 * The scope the web app's and the tests' tokens carry: Cognito gives it to the web client's managed
 * login sign-in, which asks for it (#111, `WEB_SCOPES`), and to a direct (admin) sign-in.
 */
export const WEB_SCOPE = 'aws.cognito.signin.user.admin';

/**
 * #54 PR D (decision 0020): what the web app and the extension say to each other, through the
 * extension's `externally_connectable` (the site's origin only). The web app asks `hello`, then
 * `auto-apply` with a job and its Greenhouse form; the extension checks both and opens the form.
 */
export interface ExtensionHello {
  /** The extension's version. */
  version: string;
  /** Signed in now (the extension may still sign in without a window when asked to apply). */
  signedIn: boolean;
  /**
   * #120: when the person last signed out in the extension itself (ms since the epoch), so the
   * site signs out too when that is newer than its own sign-in. Never a site sign-out's.
   */
  signedOutAt?: number;
  /**
   * #152: when the extension's sign-in began (ms since the epoch), while signed in, so the site
   * signs in too (without a page) when that is newer than its own last sign-out.
   */
  signedInAt?: number;
  /** #54: the job sites it fills on now: Greenhouse always, the others once turned on in it. */
  sites?: FormSite[];
}

/** The job sites whose forms Auto apply can open, by the start of a job's `companyKey`. */
export const FORM_SITES = ['greenhouse', 'lever', 'ashby'] as const;
export type FormSite = (typeof FORM_SITES)[number];

export type AutoApplyAnswer =
  | { ok: true }
  | { ok: false; reason: 'signed-out' | 'no-form' | 'site-off' | 'wrong-job' | 'failed' };

const GREENHOUSE_BOARD = /^greenhouse:([a-z0-9][a-z0-9._-]{0,99})$/;
const GREENHOUSE_POSTING = /^\d{1,20}$/;

/**
 * A Greenhouse job's own application form on the board's host, which Auto apply opens: built from
 * the job's board (`greenhouse:acme`) and its posting ID, never from its stored address, which is
 * often the company's careers page. Null for any other job.
 */
export function greenhouseFormUrl(
  companyKey: string,
  externalId: string | undefined,
): string | null {
  const board = GREENHOUSE_BOARD.exec(companyKey)?.[1];
  if (!board || externalId === undefined || !GREENHOUSE_POSTING.test(externalId)) return null;
  return `https://job-boards.greenhouse.io/${board}/jobs/${externalId}`;
}

/** The job site a job is on, when Auto apply knows its forms. */
export function formSiteOf(companyKey: string): FormSite | null {
  return FORM_SITES.find((site) => companyKey.startsWith(`${site}:`)) ?? null;
}

const LEVER_BOARD = /^lever:(eu:)?([a-z0-9][a-z0-9._-]{0,99})$/;
const ASHBY_BOARD = /^ashby:([a-z0-9][a-z0-9._-]{0,99})$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The company as its job site writes it: a board's key is lowercase, and the site may tell
 * "Acme" from "acme". Taken from the job's stored address when that is this board's, else the key.
 */
function asWritten(board: string, host: string, address: string | undefined): string {
  if (address === undefined || !URL.canParse(address)) return board;
  const url = new URL(address);
  const first = url.pathname.split('/')[1] ?? '';
  return url.hostname === host && first.toLowerCase() === board ? first : board;
}

/**
 * #54: a job's own application form on its job site, which Auto apply opens, or null when it has
 * none we know. Built from its board and posting ID, as for Greenhouse; the stored address gives
 * only the company's spelling. The extension checks the form is the job's again.
 */
export function applicationFormUrl(job: {
  companyKey: string;
  externalId?: string | undefined;
  jobUrl?: string | undefined;
}): string | null {
  const { companyKey, externalId, jobUrl } = job;
  if (formSiteOf(companyKey) === 'greenhouse') return greenhouseFormUrl(companyKey, externalId);
  if (externalId === undefined || !UUID.test(externalId)) return null;
  const lever = LEVER_BOARD.exec(companyKey);
  if (lever?.[2]) {
    const host = lever[1] ? 'jobs.eu.lever.co' : 'jobs.lever.co';
    return `https://${host}/${asWritten(lever[2], host, jobUrl)}/${externalId}/apply`;
  }
  const ashby = ASHBY_BOARD.exec(companyKey)?.[1];
  if (!ashby) return null;
  const host = 'jobs.ashbyhq.com';
  return `https://${host}/${asWritten(ashby, host, jobUrl)}/${externalId}/application`;
}

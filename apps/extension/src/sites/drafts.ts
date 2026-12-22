import { ANSWER_POSTING_CHARS } from '@jobdeputy/shared/answer-drafts';
import type { DraftField, DraftPage } from '../greenhouse/drafts.ts';
import type { DraftJob } from '../messages.ts';
import type { SiteForm } from './engine.ts';

/**
 * #54, #160: AI drafts on Lever's and Ashby's forms. The form's page may show no description
 * (Lever's shows the title alone), so the job is read from the posting's own page on the same
 * site, only on the person's click: both sites describe it there for search engines (a
 * schema.org `JobPosting`).
 */

/** How long the posting's page may take. */
const PAGE_MS = 10_000;

/** The parts on lines of their own, so words on either side never run together. */
const LINES =
  'p, div, section, article, ul, ol, li, dl, dt, dd, br, hr, h1, h2, h3, h4, h5, h6, table, tr, td, th, blockquote, pre';

/** A description's HTML as text. The parsed page is inert: no script runs, nothing loads. */
export function htmlText(html: string): string {
  const { body } = new DOMParser().parseFromString(html, 'text/html');
  for (const hidden of body.querySelectorAll('script, style')) hidden.remove();
  for (const line of body.querySelectorAll(LINES)) {
    line.before('\n');
    line.after('\n');
  }
  return (body.textContent ?? '')
    .replace(/[^\S\n]+/g, ' ')
    .replace(/ ?\n[ \n]*/g, '\n')
    .trim();
}

const words = (value: unknown) => (typeof value === 'string' ? value.trim() : '');

/** The job a posting's page describes, or null when it has no `JobPosting` we can read. */
export function postingJob(html: string, company: string): DraftJob | null {
  const page = new DOMParser().parseFromString(html, 'text/html');
  for (const script of page.querySelectorAll('script[type="application/ld+json"]')) {
    let data: Record<string, unknown> | null;
    try {
      data = JSON.parse(script.textContent ?? '');
    } catch {
      continue;
    }
    if (data?.['@type'] !== 'JobPosting') continue;
    const title = words(data.title);
    const description = htmlText(words(data.description));
    if (!title || !description) continue;
    const by = data.hiringOrganization as { name?: unknown } | null | undefined;
    return {
      title: title.slice(0, 300),
      companyName: (words(by?.name) || company).slice(0, 200),
      description: description.slice(0, ANSWER_POSTING_CHARS),
    };
  }
  return null;
}

/** The form's long answers but the site's own (Lever's note to the employer is no question). */
export function longAnswers(site: SiteForm, root: ParentNode): DraftField[] {
  return site.scan(root).flatMap((slot): DraftField[] =>
    slot.long && !slot.own
      ? [
          {
            key: slot.key,
            label: slot.label,
            element: slot.long,
            wrapper: slot.wrapper,
            empty: slot.empty(),
          },
        ]
      : [],
  );
}

/**
 * A Lever or Ashby form for the drafts. `address` is the form's: its first two parts are the
 * company and the posting, on both sites.
 */
export function sitePage(
  site: SiteForm,
  address: string,
  doc: Document,
  get: typeof fetch = (...args) => fetch(...args),
): DraftPage {
  return {
    fields: (root) => longAnswers(site, root),
    async job() {
      const { origin, pathname } = new URL(address);
      const [company = '', posting = ''] = pathname.split('/').filter(Boolean);
      const answer = await get(`${origin}/${company}/${posting}`, {
        credentials: 'omit',
        signal: AbortSignal.timeout(PAGE_MS),
      }).catch(() => null);
      // Not read: no run is asked for (it would spend one on a job without a description).
      if (!answer?.ok) return null;
      const html = await answer.text().catch(() => null);
      if (html === null) return null;
      // A posting without the block: its title, as Greenhouse's frames. For a job in the
      // person's list the API uses the description it holds anyway.
      const title = doc.title.trim() || `A role at ${company}`;
      return (
        postingJob(html, company) ?? {
          title: title.slice(0, 300),
          companyName: company.slice(0, 200),
          description: title,
        }
      );
    },
  };
}

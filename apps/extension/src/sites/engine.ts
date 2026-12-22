import type { FillData } from '../fill/data.ts';
import type { FileData } from '../fill/files.ts';
import { answerFor, type Question } from '../greenhouse/answers.ts';
import { LEFT_MARK, MAX_PASSES, type Progress, type Report } from '../greenhouse/fill.ts';

/**
 * #54 (decision 0020): the filler for the job sites after Greenhouse (Lever, Ashby, SmartRecruiters). Each site
 * reads its form into slots, one per question, each knowing how its own widget is read and
 * answered; this fills them with the same answers (`answerFor`) and the same rules as
 * Greenhouse's filler: it never submits (0013), never changes what the person already answered,
 * never guesses (0019: a choice is made only when exactly one option is the answer), and looks
 * again after each pass, at most three times (0002), as an answer can show new questions.
 */
export interface Slot {
  /**
   * The answers' ID for it: one the answers know by ID (`email`, `phone`, `full_name`, `resume`,
   * `gender`, …), else the site's own, unique on the page.
   */
  key: string;
  /** The answers' ID when the key can't be it: one answer asked twice (an email typed again). */
  answerAs?: string;
  label: string;
  /** What the filler answers, or `other`: only the person answers it (a date, a consent…). */
  kind: Question['kind'] | 'other';
  required: boolean;
  /** Where its outline goes, and where "go to" scrolls to: around the label too. */
  wrapper: HTMLElement;
  /**
   * The site's own field, not a question the company asked (Lever's current company, its note to
   * the employer): never saved for other forms, where it would go stale or reach another employer.
   */
  own?: boolean;
  /** Several answers ("select all that apply"): never filled. */
  multi?: boolean;
  empty(): boolean;
  /** What it holds now, as the person reads it ("" for nothing); none where it's never saved. */
  answer?(): string;
  /** Text: its box when the answer is a long one, which AI may draft (#160). */
  long?: HTMLTextAreaElement;
  /** Text: put the value in. Whether it took. */
  setText?(value: string): boolean;
  /** A file: attach it. Whether it took. */
  attach?(file: FileData): boolean | Promise<boolean>;
  /** A choice: its options as people read them, and choosing the one at an index. */
  options?(): string[] | Promise<string[]>;
  choose?(index: number): Promise<boolean>;
  /**
   * A search-as-you-type choice: `term` typed, then the result `pick` names chosen. Whether it
   * took, or `none` when the search listed nothing at all.
   */
  search?(term: string, pick: (options: string[]) => number | null): Promise<boolean | 'none'>;
  /** Moves the person to it (focus, without scrolling away). */
  focus?(): void;
}

/** A job site's form: its slots, in page order. */
export interface SiteForm {
  scan(root: ParentNode): Slot[];
  /** Parts drawn out of the page's own sight (open shadow roots) whose changes count too. */
  hidden?(root: ParentNode): Node[];
}

const asQuestion = (slot: Slot): Question | null =>
  slot.kind === 'other'
    ? null
    : { id: slot.answerAs ?? slot.key, label: slot.label, kind: slot.kind };

/** Answers a slot: null when there's no answer for it, else whether the page took it. */
async function answer(slot: Slot, data: FillData): Promise<boolean | null> {
  const question = asQuestion(slot);
  const want = question ? answerFor(question, data) : null;
  if (!want) return null;
  switch (want.kind) {
    case 'text':
      return slot.setText?.(want.value) ?? false;
    case 'file':
      return slot.attach?.(want.file) ?? false;
    case 'search': {
      if (!slot.search) return false;
      const found = await slot.search(want.term, want.pick);
      // Nothing listed for the city (a search of countries only): the person's country.
      if (found === 'none' && want.instead) {
        return (await slot.search(want.instead.term, want.instead.pick)) === true;
      }
      return found === true;
    }
    case 'choice': {
      if (!slot.options || !slot.choose) return false;
      const index = want.pick(await slot.options());
      return index === null ? false : slot.choose(index);
    }
  }
}

export async function fillSite(site: SiteForm, root: ParentNode, data: FillData): Promise<Report> {
  const done = new Set<string>();
  const filled: string[] = [];
  const files: Report['files'] = {};
  for (let pass = 0; pass < MAX_PASSES; pass++) {
    const fresh = site.scan(root).filter((slot) => !done.has(slot.key));
    if (fresh.length === 0) break;
    for (const slot of fresh) {
      done.add(slot.key);
      if (slot.kind === 'other' || slot.multi) continue;
      // The person's own answer stays.
      if (!slot.empty()) {
        if (slot.kind === 'file') files[slot.key] = 'kept';
        continue;
      }
      if (slot.kind === 'file') files[slot.key] = 'empty';
      const ok = await answer(slot, data).catch(() => false);
      if (ok !== true) {
        // An answer the page didn't take: a file says so (the panel tells the person).
        if (ok === false && slot.kind === 'file') files[slot.key] = 'failed';
        continue;
      }
      filled.push(slot.label || slot.key);
      if (slot.kind === 'file') files[slot.key] = 'attached';
    }
  }
  filledRoots.add(root);
  const { total, answered, open } = syncOutlines(site, root);
  return { filled, total, answered, left: open.map(leftOf), files };
}

/** Forms filled on this page: their outlines follow what's still open from then on. */
const filledRoots = new WeakSet<ParentNode>();

const leftOf = (slot: Slot) => ({ id: slot.key, label: slot.label, required: slot.required });

function questionsOf(site: SiteForm, root: ParentNode) {
  const all = site.scan(root);
  const open = all.filter((slot) => slot.empty());
  return { all, total: all.length, answered: all.length - open.length, open };
}

/** Outlines exactly the required questions still open, as the panel counts them. */
function syncOutlines(site: SiteForm, root: ParentNode) {
  const now = questionsOf(site, root);
  const wanted = new Set(now.open.filter((slot) => slot.required).map((slot) => slot.wrapper));
  for (const marked of root.querySelectorAll<HTMLElement>(`[${LEFT_MARK}]`)) {
    if (!wanted.has(marked)) marked.removeAttribute(LEFT_MARK);
  }
  for (const wrapper of wanted) wrapper.setAttribute(LEFT_MARK, '');
  return now;
}

export function siteProgress(site: SiteForm, root: ParentNode): Progress {
  const { total, answered, open } = questionsOf(site, root);
  return { total, answered, left: open.map(leftOf) };
}

/** Moves the person to a question by its key (the panel's "Left for you" list). */
export function goToSlot(site: SiteForm, root: ParentNode, key: string): void {
  const slot = site.scan(root).find((one) => one.key === key);
  if (!slot) return;
  slot.wrapper.scrollIntoView({ block: 'center', behavior: 'smooth' });
  slot.focus?.();
}

/**
 * Keeps the outlines and the panel's count true after the fill: on the person's events and the
 * page's changes, checked again once the page has drawn. Around the form only. Returns a
 * function that stops watching.
 */
export function watchSite(
  site: SiteForm,
  currentRoot: () => HTMLElement | null,
  onChange: (now: Progress) => void,
  color: string,
): () => void {
  const first = currentRoot();
  const doc = first?.ownerDocument ?? document;
  if (!doc.getElementById('jobdeputy-left-style')) {
    const style = doc.createElement('style');
    style.id = 'jobdeputy-left-style';
    style.textContent = `[${LEFT_MARK}]{outline:2px dashed ${color || 'Highlight'};outline-offset:6px;border-radius:6px}`;
    doc.head.append(style);
  }
  let frame: number | null = null;
  let stopped = false;
  const watched = new WeakSet<Node>();
  const update = () => {
    if (frame !== null || stopped) return;
    frame = requestAnimationFrame(() => {
      frame = null;
      const root = currentRoot();
      if (stopped || !root) return;
      for (const part of site.hidden?.(root) ?? []) {
        if (watched.has(part)) continue;
        watched.add(part);
        observer.observe(part, { childList: true, subtree: true });
      }
      if (filledRoots.has(root)) syncOutlines(site, root);
      onChange(siteProgress(site, root));
    });
  };
  const host = first?.parentElement ?? doc.body;
  const types = ['input', 'change', 'click', 'keyup'];
  for (const type of types) host.addEventListener(type, update, true);
  const observer = new MutationObserver(update);
  observer.observe(host, { childList: true, subtree: true });
  update();
  return () => {
    stopped = true;
    if (frame !== null) cancelAnimationFrame(frame);
    for (const type of types) host.removeEventListener(type, update, true);
    observer.disconnect();
  };
}

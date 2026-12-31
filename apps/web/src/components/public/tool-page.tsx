import {
  type ComponentType,
  type DragEvent,
  type ReactNode,
  type RefObject,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { DeputySpeech, DeputyStatus } from '@/components/deputy/deputy-speech.tsx';
import { Panda, type PandaPose } from '@/components/deputy/panda.tsx';
import type { AuthMode } from '@/components/landing/auth-button.tsx';
import { SectionHeading } from '@/components/landing/section-heading.tsx';
import {
  ATS_PATH,
  COVER_LETTER_PATH,
  RESUME_TEMPLATES_PATH,
} from '@/components/public/public-paths.ts';
import { Button } from '@/components/ui/button.tsx';
import { copy, fill } from '@/copy/index.ts';
import { withTemplates } from '@/lib/template-words.ts';
import { clearHandOvers } from '@/lib/tool-hand-over.ts';
import { cn } from '@/lib/utils.ts';

/**
 * #561, #773: the parts the free tool pages share (the ATS checker, the cover letter), so they
 * look and work the same: the tool card's step titles and résumé drop zone, the limit card, and
 * the sections under the tool (feature cards, how it works, the bridge to the app, questions).
 * Each page passes its own words.
 */

/**
 * A tool page's top: the eyebrow, the two-line title (the second in the brand's gradient), the
 * line under it and the trust chips; beside them the tool card (`children`), the deputy sitting
 * on its top edge and saying what is going on.
 */
export function ToolHero({
  id,
  text,
  moment,
  say,
  pose,
  testId,
  children,
}: {
  id: string;
  text: {
    eyebrow: string;
    titleLines: readonly [string, string] | readonly string[];
    subline: string;
    trust: readonly string[];
  };
  /** What the deputy is doing, for the tests (`data-moment`) and his bob. */
  moment: string;
  /** His words, then his status. */
  say: readonly [string, string] | readonly string[];
  pose: PandaPose;
  testId: string;
  children: ReactNode;
}) {
  return (
    <div className="grid items-center gap-x-14 gap-y-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.05fr)]">
      <div className="grid content-start gap-5">
        <p className="m-0 inline-flex items-center gap-2 justify-self-start rounded-full border border-line-soft bg-white/70 px-3.5 py-1.5 text-sm font-[650]">
          <span aria-hidden="true" className="size-2 rounded-full bg-green" />
          {text.eyebrow}
        </p>
        <h1
          id={id}
          tabIndex={-1}
          className="m-0 font-display text-[clamp(2.4rem,5vw,4rem)] leading-[1.04] font-normal tracking-[-0.02em] text-balance outline-none"
        >
          <span className="block">{text.titleLines[0]}</span>
          <span className="block bg-linear-to-r from-blue via-orange to-green-ink box-decoration-clone bg-clip-text text-transparent">
            {text.titleLines[1]}
          </span>
        </h1>
        <p className="m-0 max-w-[40ch] text-lg text-muted-foreground">{text.subline}</p>
        <ul className="m-0 flex list-none flex-wrap gap-2 p-0">
          {text.trust.map((chip, i) => (
            <li
              key={chip}
              className="inline-flex items-center gap-1.5 rounded-full border border-line-soft bg-white/70 px-3 py-1 text-sm font-[620]"
            >
              <span aria-hidden="true" className="text-green-ink">
                {i === 2 ? '🛡' : '✓'}
              </span>
              {chip}
            </li>
          ))}
        </ul>
      </div>
      <div className="relative pt-[118px]">
        <div
          aria-hidden="true"
          data-testid={testId}
          data-moment={moment}
          className="pointer-events-none absolute top-0 right-2 left-4 z-0 flex items-start gap-1"
        >
          <div className="order-2 mt-1 grid justify-items-start gap-1.5 motion-safe:animate-[fade-in_400ms_ease_1000ms_both]">
            <DeputyStatus>{say[1]}</DeputyStatus>
            <DeputySpeech
              key={moment}
              className="motion-safe:animate-fade-in max-w-[230px] px-3.5 py-2 text-sm"
            >
              {say[0]}
            </DeputySpeech>
          </div>
          <div className="order-1 w-[170px] shrink-0 motion-safe:animate-ats-pop">
            <div className={cn(moment !== 'reading' && 'motion-safe:animate-ats-bob')}>
              <Panda className="w-full" pose={pose} alive />
            </div>
          </div>
        </div>
        <p className="sr-only" aria-live="polite">
          {say[1]}: {say[0]}
        </p>
        {children}
      </div>
    </div>
  );
}

export function Choice<T extends string>({
  legend,
  options,
  value,
  onChange,
  name,
  quietLegend = false,
  compact = false,
}: {
  legend: string;
  /** Names only, in one row of small buttons (a result's picker, its words already seen). */
  compact?: boolean;
  /** The step's title already says it: the legend is for screen readers only. */
  quietLegend?: boolean;
  options: readonly { id: T; name: string; line: string }[];
  value: T;
  onChange: (next: T) => void;
  name: string;
}) {
  return (
    <fieldset className="m-0 grid gap-2 border-0 p-0">
      <legend className={cn('mb-2 text-sm font-semibold', quietLegend && 'sr-only')}>
        {legend}
      </legend>
      <div className={cn('grid gap-2', compact ? 'grid-cols-3' : 'sm:grid-cols-3')}>
        {options.map((option) => (
          <label
            key={option.id}
            className={cn(
              'grid cursor-pointer gap-0.5 rounded-2xl border transition-colors has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-ring',
              compact ? 'place-items-center px-2 py-1.5' : 'px-3.5 py-2.5',
              value === option.id
                ? 'border-green bg-green-wash'
                : 'border-line-soft bg-white hover:border-line-strong',
            )}
          >
            <input
              type="radio"
              name={name}
              value={option.id}
              checked={value === option.id}
              onChange={() => onChange(option.id)}
              className="sr-only"
            />
            <span className="text-sm font-semibold">{option.name}</span>
            {compact ? (
              <span className="sr-only">{option.line}</span>
            ) : (
              <span className="text-xs text-muted-foreground">{option.line}</span>
            )}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

/** A step's title, its number in a circle that turns into a green tick once the step is done. */
export function StepTitle({
  n,
  done,
  htmlFor,
  children,
}: {
  n: number;
  done: boolean;
  htmlFor?: string;
  children: ReactNode;
}) {
  const Tag = htmlFor ? 'label' : 'span';
  return (
    <Tag {...(htmlFor ? { htmlFor } : {})} className="flex items-center gap-2.5 text-sm font-[680]">
      <span
        aria-hidden="true"
        className={cn(
          'grid size-7 shrink-0 place-items-center rounded-full text-xs font-[750] transition-colors duration-300 motion-reduce:transition-none',
          done ? 'bg-green text-white' : 'bg-ink text-paper',
        )}
      >
        {done ? '✓' : n}
      </span>
      {children}
    </Tag>
  );
}

/** A small page with folded corner: the chosen file. */
export function FileGlyph() {
  return (
    <svg viewBox="0 0 24 30" aria-hidden="true" className="h-9 w-7 shrink-0">
      <path d="M2 2h13l7 7v19H2z" className="fill-white stroke-green-ink" strokeWidth="1.5" />
      <path d="M15 2v7h7" className="fill-none stroke-green-ink" strokeWidth="1.5" />
      <path d="M6 15h12M6 19h12M6 23h8" className="stroke-green/60" strokeWidth="1.5" />
    </svg>
  );
}

export const kb = (bytes: number) =>
  bytes < 1024 * 1024
    ? `${Math.max(1, Math.round(bytes / 1024))} KB`
    : `${(bytes / 1024 / 1024).toFixed(1)} MB`;

export interface DropText {
  stepResume: string;
  drop: string;
  browse: string;
  dropHint: string;
  reading: string;
  /** Slot: {file}. */
  remove: string;
  onDevice: string;
}

/**
 * Step 1 of a tool card: the résumé's drop zone (the file input's label, so the keyboard and
 * screen readers reach the input), or the chosen file with its remove button; then the note that
 * it stays on the device, and the step's error.
 */
export function ResumeDrop({
  id,
  text,
  resume,
  reading,
  scanning = false,
  error,
  inputRef,
  onChoose,
  onRemove,
  small = false,
}: {
  id: string;
  text: DropText;
  /** #602: a slim drop box, where the résumé is optional (the cover letter). */
  small?: boolean;
  resume: { name: string; size?: number } | null;
  reading: boolean;
  /** The scan line across the chosen file, while the deputy works on it. */
  scanning?: boolean;
  error: string | null;
  inputRef: RefObject<HTMLInputElement | null>;
  onChoose: (file: File | undefined) => void;
  onRemove: () => void;
}) {
  const [dragging, setDragging] = useState(false);
  const drop = (event: DragEvent<HTMLElement>) => {
    event.preventDefault();
    setDragging(false);
    onChoose(event.dataTransfer.files[0]);
  };
  return (
    <div className="grid gap-2">
      <StepTitle n={1} done={!!resume}>
        {text.stepResume}
      </StepTitle>
      {resume ? (
        <div className="relative flex min-h-16 items-center gap-3 overflow-hidden rounded-[18px] border border-green-line bg-green-wash px-4">
          {scanning && (
            <span
              aria-hidden="true"
              className="pointer-events-none absolute inset-y-0 left-0 w-1/4 bg-linear-to-r from-transparent via-green/35 to-transparent motion-safe:animate-ats-scan"
            />
          )}
          <FileGlyph />
          <span className="grid min-w-0 flex-1">
            <span className="truncate font-[650]">{resume.name}</span>
            {resume.size !== undefined && (
              <span className="text-xs text-muted-foreground">{kb(resume.size)}</span>
            )}
          </span>
          <Button
            type="button"
            variant="outline"
            size="icon"
            onClick={onRemove}
            aria-label={fill(text.remove, { file: resume.name })}
          >
            ✕
          </Button>
        </div>
      ) : (
        <label
          htmlFor={`${id}-file`}
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={drop}
          className={cn(
            'grid cursor-pointer place-content-center gap-1 rounded-[18px] border-2 border-dashed text-center focus-within:border-green focus-within:outline-2 focus-within:outline-ring hover:border-green',
            small ? 'min-h-16 px-4 py-2.5' : 'min-h-32 p-5',
            dragging ? 'border-green bg-green-wash' : 'border-line bg-ink/[0.02]',
          )}
        >
          <span className="font-[650]">
            {reading ? (
              text.reading
            ) : (
              <>
                {text.drop} <span className="text-green-ink underline">{text.browse}</span>
              </>
            )}
          </span>
          <span className={cn('text-muted-foreground', small ? 'text-xs' : 'text-sm')}>
            {text.dropHint}
          </span>
        </label>
      )}
      <input
        ref={inputRef}
        id={`${id}-file`}
        type="file"
        // Its own name too: once a file is chosen, the drop zone (its label) is gone.
        aria-label={text.stepResume}
        accept=".pdf,.docx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
        className="sr-only"
        onChange={(e) => onChoose(e.target.files?.[0])}
      />
      <p className="m-0 inline-flex items-center gap-2 text-xs font-[620] text-muted-foreground">
        <svg
          viewBox="0 0 24 24"
          aria-hidden="true"
          className="size-4 shrink-0 fill-none stroke-green stroke-2"
        >
          <path d="M12 3 5 6v6c0 4.5 3 7.5 7 9 4-1.5 7-4.5 7-9V6z" />
          <path d="m9 12 2 2 4-4" />
        </svg>
        {text.onDevice}
      </p>
      {error && (
        <p role="alert" className="m-0 text-sm font-[620] text-danger-ink">
          {error}
        </p>
      )}
    </div>
  );
}

/** One line of the deputy's log while he works (all at once under reduced motion). */
export const LOG_STEP_MS = 650;

/**
 * The deputy's live log while he works (#561; #773, #602 too): each line comes in with a
 * spinner, then ticks as the next starts. The lines carry this résumé's own numbers, so the
 * visitor sees what he really found, not a canned animation.
 */
export function AgentLog({
  label,
  lines,
  still,
  every = LOG_STEP_MS,
}: {
  label: string;
  lines: readonly string[];
  still: boolean;
  /** How long each line takes, in ms. */
  every?: number;
}) {
  const [shown, setShown] = useState(still ? lines.length : 1);
  useEffect(() => {
    if (still || shown >= lines.length) return;
    const t = window.setTimeout(() => setShown((n) => n + 1), every);
    return () => window.clearTimeout(t);
  }, [shown, lines.length, still, every]);
  return (
    <ol
      aria-label={label}
      className="m-0 grid list-none gap-2 rounded-[18px] bg-ink p-4 font-mono text-read-sm text-paper/90"
    >
      {lines.slice(0, shown).map((line, i) => {
        const doing = i === shown - 1 && !still;
        return (
          <li key={line} className="motion-safe:animate-fade-in flex items-center gap-2.5">
            {doing ? (
              <span
                aria-hidden="true"
                className="size-3.5 shrink-0 animate-spinner rounded-full border-2 border-paper/25 border-t-green"
              />
            ) : (
              <span aria-hidden="true" className="w-3.5 shrink-0 text-center text-green">
                ✓
              </span>
            )}
            {line}
          </li>
        );
      })}
    </ol>
  );
}

/**
 * The page's own "how the deputy thinks" (#773, #602): what he reads, what he picks out, and
 * what he makes of it, as three linked cards with a real example. Each tool fills it with its
 * own job, so the pages share a look but not their words.
 */
export function DeputyThinks({
  id,
  text,
}: {
  id: string;
  text: {
    thinkEyebrow: string;
    thinkTitle: string;
    thinkLine: string;
    think: readonly { label: string; title: string; items: readonly string[] }[];
    thinkNote: string;
  };
}) {
  return (
    <section aria-labelledby={id} className="grid gap-8">
      <SectionHead
        id={id}
        eyebrow={text.thinkEyebrow}
        title={text.thinkTitle}
        line={text.thinkLine}
      />
      <ol className="m-0 grid list-none gap-4 p-0 md:grid-cols-3">
        {text.think.map((column, index) => (
          <li
            key={column.title}
            className="relative grid content-start gap-3 rounded-3xl border border-line-soft bg-white p-5 shadow-[0_12px_40px_rgba(55,48,36,0.08)]"
          >
            <p className="m-0 flex items-center gap-2 text-xs font-bold">
              <span
                aria-hidden="true"
                className={cn(
                  'grid size-7 place-items-center rounded-full text-[1.1875rem] leading-none',
                  HOW_DOTS[index],
                )}
              >
                {index + 1}
              </span>
              <span className={cn('rounded-full px-2.5 py-1 text-ink', HOW_TINTS[index])}>
                {column.label}
              </span>
            </p>
            <h3 className="m-0 font-display text-[1.375rem] leading-tight font-normal tracking-[-0.02em]">
              {column.title}
            </h3>
            <ul className="m-0 grid list-none gap-1.5 rounded-2xl bg-paper p-3 font-mono text-[0.75rem] text-ink/80">
              {column.items.map((item) => (
                <li key={item} className="flex gap-2">
                  <span aria-hidden="true" className="text-green-ink">
                    {index === 2 ? '✎' : '›'}
                  </span>
                  {item}
                </li>
              ))}
            </ul>
            {index < 2 && (
              <span
                aria-hidden="true"
                className="absolute top-1/2 -right-4 z-10 hidden size-7 -translate-y-1/2 place-items-center rounded-full bg-ink text-sm text-paper md:grid"
              >
                →
              </span>
            )}
          </li>
        ))}
      </ol>
      <p className="m-0 text-center text-sm text-muted-foreground">{text.thinkNote}</p>
    </section>
  );
}

/** A US Letter page's width in CSS pixels (8.5in): what a card's preview is scaled from. */
const PAGE_PX = 8.5 * 96;

/**
 * #602: a template card's preview, the whole page scaled to exactly the card's width, so it shows
 * a real page and no blank band below it (a fixed scale per screen size left the card taller than
 * the page). The scale is a CSS variable set through the CSSOM, which the CSP allows (it refuses
 * only style="" attributes); until it is measured, document-designs.css's default applies.
 */
export function PageThumb({ children }: { children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const fit = () => {
      if (el.clientWidth > 0)
        el.style.setProperty('--thumb-zoom', String(el.clientWidth / PAGE_PX));
    };
    fit();
    if (typeof ResizeObserver === 'undefined') return;
    const watch = new ResizeObserver(fit);
    watch.observe(el);
    return () => watch.disconnect();
  }, []);
  return (
    <div
      ref={box}
      aria-hidden="true"
      inert
      className="grid aspect-[17/22] content-start overflow-hidden rounded-xl border border-line-soft bg-white shadow-[0_8px_24px_rgba(55,48,36,0.08)] [contain:size]"
    >
      {children}
    </div>
  );
}

/**
 * The six templates (#773, #602), each as a small live copy of its sample with its name, and
 * three ways to use it: Use (fills the tool above), or the stored sample as a Word or PDF file
 * (`/templates/<kind>-<id>.<ext>`, made by scripts/make-templates.ts from the same definitions).
 */
export function TemplateGallery<T extends string>({
  id,
  kind,
  ids,
  text,
  names,
  sheet,
  onUse,
  scores,
  roles,
}: {
  id: string;
  kind: 'resume' | 'letter';
  /** Each template's ATS checker score, read back from its stored PDF (résumés only). */
  scores?: Record<T, number>;
  /** The role each template's sample shows. */
  roles?: Record<T, string>;
  ids: readonly T[];
  text: {
    galleryLabel: string;
    galleryLine: string;
    galleryUse: string;
    /** The Use button's short word; its full name (galleryUse) names the template. */
    galleryUseShort: string;
    galleryFile: string;
    galleryWord: string;
    galleryPdf: string;
    galleryScore?: string;
  };
  names: Record<T, { name: string; line: string }>;
  /** The template's sample, as a sheet the card shrinks. */
  sheet: (template: T) => ReactNode;
  onUse: (template: T) => void;
}) {
  return (
    <section aria-labelledby={id} className="grid gap-4">
      <div className="grid justify-items-center gap-1 text-center">
        <h2 id={id} className="m-0 text-sm font-[680] tracking-[0.08em] uppercase">
          {text.galleryLabel}
        </h2>
        <p className="m-0 max-w-[60ch] text-sm text-muted-foreground">{text.galleryLine}</p>
      </div>
      <ul className="m-0 grid w-full list-none grid-cols-2 gap-x-4 gap-y-10 p-0 sm:gap-x-8 lg:gap-x-10">
        {ids.map((template) => {
          const name = names[template].name;
          const file = (format: 'docx' | 'pdf', label: string) => (
            <a
              href={`/templates/${kind}-${template}.${format}`}
              download
              aria-label={fill(text.galleryFile, { design: name, format: label })}
              className="text-xs font-semibold text-ink-soft underline underline-offset-2 hover:text-green-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            >
              {label}
            </a>
          );
          return (
            <li
              key={template}
              data-template={template}
              className="grid min-w-0 content-start gap-2"
            >
              <PageThumb>{sheet(template)}</PageThumb>
              <p className="m-0 flex flex-wrap items-baseline gap-x-2 text-sm font-[680] sm:text-base">
                {name}
                <span className="sr-only">: {names[template].line}</span>
                {scores && text.galleryScore && (
                  <span className="text-xs font-semibold whitespace-nowrap text-green-ink">
                    <span aria-hidden="true">✓ </span>
                    {fill(text.galleryScore, { score: String(scores[template]) })}
                  </span>
                )}
              </p>
              {roles && (
                <p className="-mt-1.5 m-0 text-xs text-muted-foreground sm:text-sm">
                  {roles[template]}
                </p>
              )}
              <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5 sm:gap-x-3">
                <Button
                  type="button"
                  variant="outline"
                  className="min-h-8 px-3 py-1 text-xs"
                  onClick={() => onUse(template)}
                  aria-label={fill(text.galleryUse, { design: name })}
                >
                  {text.galleryUseShort}
                </Button>
                {file('docx', text.galleryWord)}
                {file('pdf', text.galleryPdf)}
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/**
 * What the tool keeps, where and for how long, and Clear my data (agreed on #773): the page's
 * résumé, post and result are dropped, and every hand-over this tab holds (lib/tool-hand-over.ts).
 */
const TOOL_PATHS = { ats: ATS_PATH, letter: COVER_LETTER_PATH, resume: RESUME_TEMPLATES_PATH };

/** #602: under a tool's result, the other two free tools, so finishing one leads to the next. */
export function RelatedTools({ here }: { here: keyof typeof TOOL_PATHS }) {
  const t = withTemplates(copy.toolLinks);
  const others = (['ats', 'letter', 'resume'] as const).filter((id) => id !== here);
  return (
    <nav aria-label={t.label} className="mt-8 grid gap-3">
      <p className="m-0 text-xs font-bold tracking-[0.08em] text-green-ink uppercase">{t.title}</p>
      <ul className="m-0 grid list-none gap-3 p-0 sm:grid-cols-2">
        {others.map((id) => (
          <li key={id}>
            <a
              href={TOOL_PATHS[id]}
              className="group grid h-full gap-1 rounded-2xl border border-line-soft bg-white p-4 text-ink no-underline shadow-[0_6px_18px_rgba(55,48,36,0.06)] transition-[translate,border-color] duration-180 hover:-translate-y-px hover:border-green-line focus-visible:outline-2 focus-visible:outline-offset-3 focus-visible:outline-ring focus-visible:outline-solid"
            >
              <span className="flex items-center justify-between gap-2 font-semibold">
                {t[id].name}
                <span
                  aria-hidden="true"
                  className="text-green-ink transition-transform duration-180 group-hover:translate-x-0.5"
                >
                  →
                </span>
              </span>
              <span className="text-sm text-muted-foreground">{t[id].line}</span>
            </a>
          </li>
        ))}
      </ul>
    </nav>
  );
}

export function PrivacyNote({ line, onClear }: { line: string; onClear: () => void }) {
  const text = copy.toolPrivacy;
  const [cleared, setCleared] = useState(false);
  return (
    <aside
      aria-label={text.label}
      className="flex flex-wrap items-start gap-x-3 gap-y-2 rounded-2xl border border-line-soft bg-white/70 px-4 py-3 text-xs text-muted-foreground"
    >
      <svg
        viewBox="0 0 24 24"
        aria-hidden="true"
        className="mt-0.5 size-4 shrink-0 fill-none stroke-green stroke-2"
      >
        <path d="M12 3 5 6v6c0 4.5 3 7.5 7 9 4-1.5 7-4.5 7-9V6z" />
        <path d="m9 12 2 2 4-4" />
      </svg>
      <p className="m-0 min-w-0 flex-1 basis-60">
        <span className="font-[680] text-ink">{text.label}: </span>
        {line}
      </p>
      <button
        type="button"
        onClick={() => {
          clearHandOvers();
          onClear();
          setCleared(true);
          window.setTimeout(() => setCleared(false), 4000);
        }}
        className="cursor-pointer font-[680] text-ink underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
      >
        {text.clear}
      </button>
      <span role="status" className="basis-full empty:hidden">
        {cleared ? text.cleared : ''}
      </span>
    </aside>
  );
}

/** The card a tool shows when its free uses are spent: the existing sign-up, on the ink. */
export function LimitCard({
  id,
  text,
  onSignUp,
}: {
  id: string;
  text: {
    limitTitle: string;
    limitLine: string;
    getStarted: string;
    haveAccount: string;
    signIn: string;
  };
  onSignUp: (mode: AuthMode) => void;
}) {
  return (
    <section
      aria-labelledby={id}
      className="motion-safe:animate-fade-in grid gap-4 rounded-[28px] bg-ink p-6 text-paper sm:p-10"
    >
      <h2
        id={id}
        tabIndex={-1}
        className="m-0 scroll-mt-36 font-display text-3xl font-normal outline-none"
      >
        {text.limitTitle}
      </h2>
      <p className="m-0 max-w-[60ch] text-paper/80">{text.limitLine}</p>
      <div className="flex flex-wrap items-center gap-x-5 gap-y-3">
        <Button
          type="button"
          size="lg"
          className="bg-paper text-ink"
          onClick={() => onSignUp('sign-up')}
        >
          {text.getStarted}
        </Button>
        <span className="text-sm text-paper/80">
          {text.haveAccount}{' '}
          <button
            type="button"
            onClick={() => onSignUp('sign-in')}
            className="cursor-pointer font-[650] text-paper underline"
          >
            {text.signIn}
          </button>
        </span>
      </div>
    </section>
  );
}

/** A section's eyebrow, title and line, centred. */
function SectionHead({
  id,
  eyebrow,
  title,
  line,
}: {
  id: string;
  eyebrow: string;
  title: string;
  line: string;
}) {
  return <SectionHeading id={id} eyebrow={eyebrow} title={title} body={line} />;
}

/** Each card's tint and glyph, in order (the ATS checker's five checks set the pattern). */
const CARD_LOOK = [
  ['bg-green-soft', '#'],
  ['bg-blue-soft', '▦'],
  ['bg-orange-soft', '§'],
  ['bg-green-soft', '@'],
  ['bg-blue-soft', '◷'],
] as const;

/** A row of small cards: what the tool checks or does. */
export function FeatureCards({
  id,
  eyebrow,
  title,
  line,
  items,
  glyphs,
}: {
  id: string;
  eyebrow: string;
  title: string;
  line: string;
  items: readonly { title: string; line: string }[];
  /** The cards' glyphs, when not the ATS checker's. */
  glyphs?: readonly string[];
}) {
  return (
    <section aria-labelledby={id} className="grid gap-8">
      <SectionHead id={id} eyebrow={eyebrow} title={title} line={line} />
      <ul
        className={cn(
          'm-0 grid list-none gap-4 p-0 sm:grid-cols-2',
          items.length >= 5 ? 'lg:grid-cols-5' : 'lg:grid-cols-4',
        )}
      >
        {items.map((item, i) => (
          <li
            key={item.title}
            className="grid content-start gap-2.5 rounded-3xl border border-line-soft bg-white p-5 shadow-[0_12px_40px_rgba(55,48,36,0.08)]"
          >
            <span
              aria-hidden="true"
              className={cn(
                'grid size-11 place-items-center rounded-2xl text-lg font-bold text-ink',
                CARD_LOOK[i % CARD_LOOK.length]?.[0],
              )}
            >
              {glyphs?.[i] ?? CARD_LOOK[i % CARD_LOOK.length]?.[1]}
            </span>
            <h3 className="m-0 text-lg font-[680]">{item.title}</h3>
            <p className="m-0 text-sm text-ink/70">{item.line}</p>
          </li>
        ))}
      </ul>
    </section>
  );
}

export const HOW_DOTS = ['bg-green text-ink', 'bg-blue text-white', 'bg-orange text-ink'] as const;
export const HOW_TINTS = ['bg-green-soft', 'bg-blue-soft', 'bg-orange-soft'] as const;
const HOW_PANELS = ['bg-green-soft/50', 'bg-blue-soft/60', 'bg-orange-soft/50'] as const;
const HOW_PANELS_DARK = ['bg-green-soft', 'bg-blue-soft', 'bg-orange-soft'] as const;

/** How the tool works in three cards, each with a little scene (decorative) above its words. */
export function HowSteps({
  id,
  text,
  scenes,
}: {
  id: string;
  text: {
    howEyebrow: string;
    howTitle: string;
    howLine: string;
    how3: readonly { label: string; title: string; line: string; chips: readonly string[] }[];
  };
  scenes: readonly ComponentType[];
}) {
  return (
    <section
      id="how-it-works"
      aria-labelledby={id}
      className="scroll-mt-28 grid gap-10 rounded-[36px] bg-paper-deep px-5 py-12 sm:px-10"
    >
      <SectionHeading id={id} eyebrow={text.howEyebrow} title={text.howTitle} body={text.howLine} />
      <ol className="m-0 grid list-none gap-6 p-0 md:grid-cols-3">
        {text.how3.map((step, index) => {
          const Scene = scenes[index];
          return (
            <li
              key={step.title}
              className="flex flex-col overflow-hidden rounded-3xl border border-line-soft bg-white shadow-[0_12px_40px_rgba(55,48,36,0.08)]"
            >
              <div
                aria-hidden="true"
                className={cn('grid h-[180px] place-items-center', HOW_PANELS[index])}
              >
                {Scene && <Scene />}
              </div>
              <div className="flex flex-1 flex-col gap-2.5 p-5 sm:p-6">
                <p className="m-0 flex items-center gap-2 text-xs font-bold">
                  <span
                    aria-hidden="true"
                    className={cn(
                      'grid size-7 place-items-center rounded-full text-[1.1875rem] leading-none',
                      HOW_DOTS[index],
                    )}
                  >
                    {index + 1}
                  </span>
                  <span className={cn('rounded-full px-2.5 py-1 text-ink', HOW_TINTS[index])}>
                    {step.label}
                  </span>
                </p>
                <h3 className="m-0 font-display text-[1.375rem] leading-tight font-normal tracking-[-0.02em]">
                  {step.title}
                </h3>
                <p className="m-0 text-read text-ink/70">{step.line}</p>
                <ul className="m-0 mt-auto flex list-none flex-wrap gap-1.5 p-0 pt-1">
                  {step.chips.map((chip) => (
                    <li
                      key={chip}
                      className="flex items-center gap-1 rounded-full bg-paper px-2.5 py-1 text-xs font-semibold"
                    >
                      <span aria-hidden="true" className="text-green-ink">
                        ✓
                      </span>
                      {chip}
                    </li>
                  ))}
                </ul>
              </div>
            </li>
          );
        })}
      </ol>
    </section>
  );
}

type MoreText = {
  moreEyebrow: string;
  moreTitle: string;
  moreLine: string;
  moreLink: string;
  getStarted: string;
  more: readonly { title: string; line: string }[];
  moreScenes: { top: string; tailored: string; submit: string };
};

/** Each of the deputy's other jobs, as a little scene (decorative). */
function MoreScene({ index, scenes }: { index: number; scenes: MoreText['moreScenes'] }) {
  if (index === 0) {
    return (
      <div className="grid w-full gap-1.5">
        {['AI Engineer', 'Platform Engineer', 'Data Engineer'].map((role, i) => (
          <span
            key={role}
            className={cn(
              'flex items-center justify-between rounded-lg bg-white px-2.5 py-1.5 text-read-xs font-semibold text-ink shadow-sm',
              i > 0 && 'opacity-80',
            )}
          >
            {role}
            {i === 0 && (
              <span className="rounded-full bg-green-wash px-1.5 whitespace-nowrap text-green-ink">
                {scenes.top}
              </span>
            )}
          </span>
        ))}
      </div>
    );
  }
  if (index === 1) {
    return (
      <div className="flex w-full items-center gap-2.5 rounded-lg bg-white p-2.5 shadow-sm">
        <div className="grid size-11 shrink-0 place-content-center rounded-full border-[5px] border-green text-xs font-bold text-green-ink">
          91
        </div>
        <div className="grid flex-1 gap-1">
          <span className="text-read-xs font-bold text-ink">{scenes.tailored}</span>
          <span className="h-1.5 rounded-full bg-ink/10" />
          <span className="h-1.5 w-3/4 rounded-full bg-green/40" />
        </div>
      </div>
    );
  }
  return (
    <div className="grid w-full gap-1.5 rounded-lg bg-white p-2.5 shadow-sm">
      <span className="h-2 rounded bg-ink/10" />
      <span className="h-2 w-4/5 rounded bg-ink/10" />
      <span className="mt-1 justify-self-end rounded-full bg-ink px-3 py-1 text-read-xs font-bold text-paper">
        {scenes.submit}
      </span>
    </div>
  );
}

/** The bridge to the app: the deputy and the rest of what he does, on the landing's ink. */
export function DeputyMore({
  id,
  text,
  signedIn,
  onSignUp,
  scenes,
}: {
  id: string;
  text: MoreText;
  signedIn: boolean;
  onSignUp: (mode: AuthMode) => void;
  /** Each card's scene: a page's own, or a shared one by its number (jobs, score, submit). */
  scenes?: readonly (ComponentType | 0 | 1 | 2)[];
}) {
  // The three cards pop up one by one, the first time the section scrolls into view.
  const list = useRef<HTMLOListElement>(null);
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const el = list.current;
    if (!el || typeof IntersectionObserver === 'undefined') {
      setShown(true);
      return;
    }
    const seen = new IntersectionObserver(
      ([entry]) => {
        if (entry?.isIntersecting) {
          setShown(true);
          seen.disconnect();
        }
      },
      { threshold: 0.3 },
    );
    seen.observe(el);
    return () => seen.disconnect();
  }, []);
  return (
    <section
      aria-labelledby={id}
      // Dark by night too: the band keeps its day colours, so its light words stay readable.
      data-keep-day=""
      className="relative isolate grid gap-8 overflow-hidden rounded-[36px] bg-ink px-6 py-10 text-paper sm:px-10 sm:py-12 lg:grid-cols-[minmax(0,0.9fr)_minmax(0,1.6fr)] lg:items-center"
    >
      <div
        aria-hidden="true"
        className="absolute -top-24 -right-16 -z-10 size-72 rounded-full bg-green/25 blur-3xl"
      />
      <div
        aria-hidden="true"
        className="absolute -bottom-28 -left-20 -z-10 size-72 rounded-full bg-blue/25 blur-3xl"
      />
      <div className="grid content-start gap-4">
        {/* The landing's heading sizes, left-aligned on the dark band. */}
        <p className="m-0 text-xs font-bold tracking-[0.08em] text-orange uppercase sm:text-read-sm">
          {text.moreEyebrow}
        </p>
        <h2
          id={id}
          className="m-0 font-display text-[clamp(1.875rem,5vw,2.5rem)] leading-[1.1] font-normal tracking-[-0.03em] text-balance"
        >
          {text.moreTitle}
        </h2>
        <p className="m-0 text-base leading-normal text-on-ink-muted sm:text-lg">{text.moreLine}</p>
        <div aria-hidden="true" className="w-[150px] motion-safe:animate-ats-bob">
          <Panda className="w-full" pose="magic" alive />
        </div>
        <div className="flex flex-wrap items-center gap-x-5 gap-y-3">
          {!signedIn && (
            <Button
              type="button"
              size="lg"
              className="bg-paper text-ink"
              onClick={() => onSignUp('sign-up')}
            >
              {text.getStarted}
            </Button>
          )}
          <a href="/#features" className="text-sm font-[650] text-paper underline">
            {text.moreLink}
          </a>
        </div>
      </div>
      <ol ref={list} className="m-0 grid list-none gap-4 p-0 sm:grid-cols-3">
        {text.more.map((item, index) => (
          <li
            key={item.title}
            className={cn(
              'grid content-start gap-3 rounded-3xl border border-white/10 bg-white/6 p-4 backdrop-blur-[13px]',
              'motion-safe:transition-[opacity,translate,scale] motion-safe:duration-600 motion-safe:ease-[cubic-bezier(0.34,1.56,0.64,1)]',
              ['delay-0', 'delay-300', 'delay-600'][index],
              shown
                ? 'translate-y-0 scale-100 opacity-100'
                : 'motion-safe:translate-y-8 motion-safe:scale-90 motion-safe:opacity-0',
            )}
          >
            <div
              aria-hidden="true"
              className={cn(
                'grid min-h-[104px] place-items-center rounded-2xl p-3',
                HOW_PANELS_DARK[index],
              )}
            >
              {(() => {
                const scene = scenes?.[index] ?? index;
                if (typeof scene === 'number') {
                  return <MoreScene index={scene} scenes={text.moreScenes} />;
                }
                const Scene = scene;
                return <Scene />;
              })()}
            </div>
            <span
              aria-hidden="true"
              className={cn(
                'grid size-7 place-items-center rounded-full text-[1.1875rem] leading-none font-bold',
                HOW_DOTS[index],
              )}
            >
              {index + 1}
            </span>
            <h3 className="m-0 font-display text-xl font-normal">{item.title}</h3>
            <p className="m-0 text-sm text-paper/75">{item.line}</p>
          </li>
        ))}
      </ol>
    </section>
  );
}

/** The tool's questions, each opening its answer. */
export function ToolFaq({
  id,
  title,
  faq,
}: {
  id: string;
  title: string;
  faq: readonly (readonly [string, string])[];
}) {
  return (
    <section
      id="faq"
      aria-labelledby={id}
      className="scroll-mt-28 mx-auto grid w-full max-w-[860px] gap-3"
    >
      <SectionHeading id={id} title={title} className="mb-3" />
      {faq.map(([question, answer]) => (
        <details
          key={question}
          className="group rounded-2xl border border-line-soft bg-white px-6 py-5 open:border-l-4 open:border-l-green open:bg-green-soft/30"
        >
          <summary className="flex cursor-pointer list-none items-center justify-between gap-4 text-lg font-semibold focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ring focus-visible:outline-solid [&::-webkit-details-marker]:hidden">
            {question}
            <span
              aria-hidden="true"
              className="text-2xl leading-none text-green group-open:rotate-45 motion-safe:transition-transform"
            >
              +
            </span>
          </summary>
          <p className="mt-3 mb-0 text-read leading-normal text-ink/65">{answer}</p>
        </details>
      ))}
    </section>
  );
}

import type { JobKeyword } from '@jobdeputy/shared/match-score';
import { fill } from '@jobdeputy/shared/text';
import {
  type DragEvent,
  type FormEvent,
  type ReactNode,
  useEffect,
  useId,
  useRef,
  useState,
} from 'react';
import { Panda } from '@/components/deputy/panda.tsx';
import type { AuthControl, AuthMode } from '@/components/landing/auth-button.tsx';
import { AtsDeputy, type AtsMoment, ScoreRing } from '@/components/public/ats-deputy.tsx';
import { Button } from '@/components/ui/button.tsx';
import { copy } from '@/copy/index.ts';
import {
  type AtsReport,
  atsReport,
  countAtsCheck,
  FREE_ATS_CHECKS,
  MAX_ATS_TEXT,
  usedAtsChecks,
} from '@/lib/ats-check.ts';
import {
  ATS_FILE_MAX_BYTES,
  type AtsFileProblem,
  drawFirstPage,
  type ReadResume,
  readResumeFile,
} from '@/lib/ats-file.ts';
import {
  type Field,
  type FieldState,
  type Fix,
  type FormatRow,
  type FormatState,
  fieldsOf,
  fixesOf,
  formattingOf,
  hasKeywords,
  lineMarks,
  pageScore,
  type Section,
  type SectionState,
  sectionsOf,
} from '@/lib/ats-view.ts';
import { rememberReturnTo } from '@/lib/auth/return-to.ts';
import { useReducedMotion } from '@/lib/use-reduced-motion.ts';
import { cn } from '@/lib/utils.ts';

const text = copy.atsPage;

/** How long the deputy reads before the result shows (at once under reduced motion). */
/** One line of the deputy's log while he checks (all at once under reduced motion). */
const LOG_STEP_MS = 650;
/** The check waiting for a sign-up: kept in this tab only, then run once back, signed in. */
const PENDING = 'jobdeputy.ats-pending';
export const ATS_PAGE_PATH = '/ats-checker';

type Resume = ReadResume & { name: string; size: number; pdf: boolean; bytes?: Uint8Array };
type Pending = { resume: Omit<Resume, 'bytes'>; job: string };

const kb = (bytes: number) =>
  bytes < 1024 * 1024
    ? `${Math.max(1, Math.round(bytes / 1024))} KB`
    : `${(bytes / 1024 / 1024).toFixed(1)} MB`;

function keepPending(pending: Pending) {
  try {
    sessionStorage.setItem(PENDING, JSON.stringify(pending));
  } catch {
    // Storage unavailable: the check isn't run by itself after the sign-up.
  }
}
function takePending(): Pending | null {
  try {
    const raw = sessionStorage.getItem(PENDING);
    sessionStorage.removeItem(PENDING);
    return raw ? (JSON.parse(raw) as Pending) : null;
  } catch {
    return null;
  }
}

/** ✓ / ✗ / ⚠ with words: never colour alone. */
function Mark({
  state,
  children,
}: {
  state: 'yes' | 'no' | 'warn' | 'unknown';
  children: ReactNode;
}) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-[680] whitespace-nowrap',
        state === 'yes' && 'bg-green-wash text-green-ink',
        state === 'no' && 'bg-orange-soft/60 text-danger-ink',
        state === 'warn' && 'bg-sun-soft text-ink',
        state === 'unknown' && 'bg-ink/6 text-muted-foreground',
      )}
    >
      <span aria-hidden="true">
        {state === 'yes' ? '✓' : state === 'no' ? '✗' : state === 'warn' ? '⚠' : '–'}
      </span>
      {children}
    </span>
  );
}

function Row({ name, state, fix }: { name: string; state: FormatState; fix: string }) {
  return (
    <li className="grid gap-1 border-b border-line-soft py-3 text-sm last:border-b-0 sm:grid-cols-[1fr_auto] sm:gap-4">
      <span className="font-[620]">
        {name}
        {state !== true && (
          <span className="mt-0.5 block font-normal text-muted-foreground">{fix}</span>
        )}
      </span>
      <span className="sm:justify-self-end">
        <Mark state={state === null ? 'unknown' : state ? 'yes' : 'no'}>
          {state === null ? text.unknown : state ? text.pass : text.fail}
        </Mark>
      </span>
    </li>
  );
}

type Three = [string, string, string];

function fixWords(fix: Fix): Three {
  if (fix.kind === 'keyword') {
    const where =
      fix.keyword.kind === 'hard_skill' || fix.keyword.kind === 'soft_skill'
        ? text.addWhere.skill
        : text.addWhere.other;
    return text.fix.keyword.map((t) => fill(t, { term: fix.keyword.term, where })) as Three;
  }
  if (fix.kind === 'layout') {
    const [name, how] = text.formatting[fix.row];
    return text.fix.layout.map((t) => fill(t, { name, fix: how })) as Three;
  }
  if (fix.kind === 'contact') {
    return text.fix.contact.map((t) => fill(t, { what: text[fix.what] })) as Three;
  }
  const name = text.sections[fix.section].replace(/ \(.*\)$/, '');
  return text.fix[fix.kind].map((t) => fill(t, { name })) as Three;
}

/** The résumé as an ATS reads it: lost parts first, then the text with risky lines marked. */
function Sees({ resume }: { resume: Resume }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [preview, setPreview] = useState<'drawing' | 'drawn' | 'failed'>('drawing');
  useEffect(() => {
    if (!resume.pdf || !resume.bytes || !canvas.current) return;
    let live = true;
    void drawFirstPage(resume.bytes, canvas.current, 900).then((ok) => {
      if (live) setPreview(ok ? 'drawn' : 'failed');
    });
    return () => {
      live = false;
    };
  }, [resume]);
  const lost = (['headerContact', 'images', 'textBoxes', 'columns', 'tables'] as const).filter(
    (i) => resume.layout.includes(i),
  );
  const lines = lineMarks(resume.text);
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <figure className="m-0 grid content-start gap-2">
        <figcaption className="text-sm font-[680]">{text.original}</figcaption>
        {resume.pdf && resume.bytes ? (
          <div className="overflow-hidden rounded-[16px] border border-line-soft bg-white">
            <canvas
              ref={canvas}
              aria-label={text.original}
              className={cn('block h-auto w-full', preview !== 'drawn' && 'hidden')}
            />
            {preview === 'failed' && (
              <p className="m-0 p-4 text-sm text-muted-foreground">{text.previewFailed}</p>
            )}
            {preview === 'drawing' && <div className="aspect-[1/1.3] animate-pulse bg-ink/4" />}
          </div>
        ) : (
          <p className="m-0 rounded-[16px] bg-ink/4 p-4 text-sm text-muted-foreground">
            {text.previewDocx}
          </p>
        )}
      </figure>
      <div className="grid content-start gap-2">
        <span className="text-sm font-[680]">{text.parsed}</span>
        {lost.length > 0 && (
          <ul className="m-0 grid list-none gap-1.5 p-0">
            {lost.map((issue) => (
              <li
                key={issue}
                className="rounded-[12px] border-l-4 border-danger-ink bg-orange-soft/40 px-3 py-2 text-sm"
              >
                <span className="font-[680]">
                  <span aria-hidden="true">✗ </span>
                  {text.legendLost}:{' '}
                </span>
                {text.lost[issue]}
              </li>
            ))}
          </ul>
        )}
        {/* Focusable, so the keyboard can scroll a long résumé too. */}
        <pre
          // biome-ignore lint/a11y/noNoninteractiveTabindex: a scrolling region must take focus.
          tabIndex={0}
          className="m-0 max-h-[34rem] overflow-auto rounded-[16px] bg-ink/4 p-4 font-sans text-sm whitespace-pre-wrap outline-none focus-visible:outline-2 focus-visible:outline-ring"
        >
          {lines.map(({ line, mark }, i) =>
            mark ? (
              // biome-ignore lint/suspicious/noArrayIndexKey: the text's lines, in order, never move.
              <mark key={i} className="block rounded bg-sun-soft text-ink">
                {line}
                <span className="ms-2 text-xs font-[680]">
                  <span aria-hidden="true">⚠ </span>
                  {mark === 'heading' ? text.riskyHeading : text.riskyDate}
                </span>
              </mark>
            ) : (
              // biome-ignore lint/suspicious/noArrayIndexKey: the text's lines, in order, never move.
              <span key={i} className="block">
                {line || ' '}
              </span>
            ),
          )}
        </pre>
      </div>
    </div>
  );
}

function Toggle({
  pressed,
  onClick,
  children,
}: {
  pressed: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-pressed={pressed}
      onClick={onClick}
      className={cn(
        'min-h-9 cursor-pointer rounded-full border px-3 text-xs font-[680] outline-none focus-visible:outline-2 focus-visible:outline-ring',
        pressed ? 'border-ink bg-ink text-paper' : 'border-line bg-white text-ink hover:border-ink',
      )}
    >
      {children}
    </button>
  );
}

function Found({ keywords }: { keywords: JobKeyword[] }) {
  return (
    <section className="grid gap-2">
      <h4 className="m-0 text-sm font-[680]">
        {text.inResume} ({keywords.length})
      </h4>
      <ul className="m-0 flex list-none flex-wrap gap-2 p-0">
        {keywords.map((k) => (
          <li
            key={k.term}
            className="inline-flex min-h-8 items-center gap-1.5 rounded-full border border-green-line bg-green-wash px-3 text-sm text-green-ink"
          >
            <span aria-hidden="true">✓</span>
            {k.term}
          </li>
        ))}
      </ul>
    </section>
  );
}

function SignUpCard({
  signedIn,
  onSignUp,
  onAgain,
}: {
  signedIn: boolean;
  onSignUp: (mode: AuthMode) => void;
  onAgain: () => void;
}) {
  return (
    <div className="grid gap-4 rounded-[24px] bg-ink p-6 text-paper sm:p-8">
      <h3 className="m-0 font-display text-3xl font-normal">{text.signupTitle}</h3>
      <p className="m-0 max-w-[60ch] text-paper/80">{text.signupLine}</p>
      <div className="flex flex-wrap items-center gap-3">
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
        <Button
          type="button"
          size="lg"
          variant="outline"
          className="border-paper/60 bg-transparent text-paper"
          onClick={onAgain}
        >
          {text.again}
        </Button>
      </div>
      {!signedIn && <p className="m-0 text-sm text-paper/70">{text.signupSmall}</p>}
    </div>
  );
}

type Tab = keyof typeof text.tabs;
const TABS = Object.keys(text.tabs) as Tab[];

function Report({
  report,
  resume,
  signedIn,
  onAgain,
  onSignUp,
}: {
  report: AtsReport;
  resume: Resume;
  signedIn: boolean;
  onAgain: () => void;
  onSignUp: (mode: AuthMode) => void;
}) {
  const [tab, setTab] = useState<Tab>('keywords');
  const [have, setHave] = useState<ReadonlySet<string>>(new Set());
  const [declined, setDeclined] = useState<ReadonlySet<string>>(new Set());
  const tabsId = useId();
  const sections = sectionsOf(resume.text);
  const formatting = formattingOf(
    resume.layout,
    resume.pdf,
    resume.size <= ATS_FILE_MAX_BYTES,
    sections,
  );
  const fields = fieldsOf(resume.text, resume.layout, sections);
  const score = pageScore(report, formatting, sections);
  const fixes = fixesOf(report, formatting, sections, resume.text, declined);
  const allFixes = fixesOf(report, formatting, sections, resume.text, declined, 99).length;
  const withJob = hasKeywords(report);
  const band = score >= 75 ? 'good' : score >= 50 ? 'mid' : 'low';
  // A keyword is one of: open, "I have this" or "I don't"; pressing a pressed toggle reopens it.
  const toggle = (term: string, to: 'have' | 'dont') => {
    const on = to === 'have' ? !have.has(term) : !declined.has(term);
    const edit = (set: ReadonlySet<string>, add: boolean) => {
      const next = new Set(set);
      if (add) next.add(term);
      else next.delete(term);
      return next;
    };
    setHave(edit(have, to === 'have' && on));
    setDeclined(edit(declined, to === 'dont' && on));
  };
  const focusTab = (index: number) => {
    const next = TABS[(index + TABS.length) % TABS.length] ?? 'keywords';
    setTab(next);
    document.getElementById(`${tabsId}-${next}`)?.focus();
  };
  const open = report.missing.filter((k) => !have.has(k.term) && !declined.has(k.term));
  const toAdd = report.missing.filter((k) => have.has(k.term));
  const gaps = report.missing.filter((k) => declined.has(k.term));
  return (
    <section
      aria-labelledby="ats-result"
      className="motion-safe:animate-fade-in grid gap-8 rounded-[28px] border border-line-soft bg-white/95 p-5 shadow-panel sm:p-8"
    >
      <h2
        id="ats-result"
        tabIndex={-1}
        className="m-0 scroll-mt-36 text-2xl font-[680] outline-none"
      >
        {text.resultTitle}
      </h2>
      <div className="grid items-center gap-6 md:grid-cols-[auto_1fr]">
        <ScoreRing score={score} label={text.score} />
        <div className="grid gap-2">
          <p className="m-0 text-lg font-[620]">
            {text.meaning[band]}{' '}
            {allFixes > 0 && fill(text.fixesCount, { count: String(Math.min(allFixes, 3)) })}
          </p>
          <details className="text-sm">
            <summary className="min-h-10 cursor-pointer content-center font-[650]">
              {text.howScore}
            </summary>
            <p className="m-0 mt-1">{withJob ? text.weightsJob : text.weightsNoJob}</p>
            <p className="m-0 mt-1 text-muted-foreground">{text.weightsNote}</p>
          </details>
        </div>
      </div>

      <section
        aria-labelledby="ats-fixes"
        className="grid gap-3 rounded-[22px] bg-orange-soft/30 p-5 sm:p-6"
      >
        <h3 id="ats-fixes" className="m-0 text-lg font-[680]">
          {text.fixFirst}
        </h3>
        {fixes.length ? (
          <ol className="m-0 grid list-none gap-4 p-0">
            {fixes.map((fix, index) => {
              const [issue, why, how] = fixWords(fix);
              return (
                <li key={issue} className="grid grid-cols-[auto_1fr_auto] items-start gap-3">
                  <span className="grid size-7 place-items-center rounded-full bg-ink text-xs font-bold text-paper">
                    {index + 1}
                  </span>
                  <div className="grid gap-0.5 text-sm">
                    <span className="text-[0.9375rem] font-[680]">{issue}</span>
                    <span>
                      <span className="text-muted-foreground">{text.why}: </span>
                      {why}
                    </span>
                    <span>
                      <span className="text-muted-foreground">{text.how}: </span>
                      {how}
                    </span>
                  </div>
                  <span className="rounded-full border border-green-line bg-white px-2.5 py-1 text-sm font-[700] text-green-ink">
                    {fill(text.points, { points: String(fix.points) })}
                  </span>
                </li>
              );
            })}
          </ol>
        ) : (
          <p className="m-0">{text.fixNone}</p>
        )}
      </section>

      <section aria-labelledby="ats-sees" className="grid gap-4">
        <h3 id="ats-sees" className="m-0 font-display text-2xl font-normal">
          {text.sees}
        </h3>
        <div className="grid gap-2">
          <span className="text-sm font-[680]">{text.fieldsTitle}</span>
          <ul className="m-0 flex list-none flex-wrap gap-2 p-0">
            {(Object.entries(fields) as [Field, FieldState][]).map(([field, state]) => (
              <li key={field}>
                <Mark state={state.ok}>
                  {text.fields[field]}
                  {state.reason && (
                    <span className="font-normal">({text.fieldReason[state.reason]})</span>
                  )}
                </Mark>
              </li>
            ))}
          </ul>
        </div>
        <Sees resume={resume} />
      </section>

      <div className="grid gap-4">
        <div
          role="tablist"
          aria-label={text.tabsLabel}
          className="flex gap-1 overflow-x-auto rounded-full bg-ink/6 p-1 [scrollbar-width:none]"
        >
          {TABS.map((name, index) => (
            <button
              key={name}
              type="button"
              role="tab"
              id={`${tabsId}-${name}`}
              aria-selected={tab === name}
              aria-controls={`${tabsId}-panel`}
              tabIndex={tab === name ? 0 : -1}
              onClick={() => setTab(name)}
              onKeyDown={(e) => {
                if (e.key === 'ArrowRight') focusTab(index + 1);
                if (e.key === 'ArrowLeft') focusTab(index - 1);
              }}
              className={cn(
                'min-h-10 flex-1 cursor-pointer rounded-full px-4 text-sm font-[650] whitespace-nowrap outline-none focus-visible:outline-2 focus-visible:outline-ring',
                tab === name ? 'bg-white text-ink shadow-control' : 'text-muted-foreground',
              )}
            >
              {text.tabs[name]}
            </button>
          ))}
        </div>
        <div
          role="tabpanel"
          id={`${tabsId}-panel`}
          aria-labelledby={`${tabsId}-${tab}`}
          className="grid gap-5"
        >
          {tab === 'keywords' &&
            (report.resumeOnly ? (
              <p className="m-0 text-sm text-muted-foreground">{text.keywordsNoJob}</p>
            ) : report.score === null ? (
              <p className="m-0 text-sm text-muted-foreground">{text.noKeywords}</p>
            ) : (
              <>
                <p className="m-0 text-sm font-[650]">{text.honest}</p>
                <Found keywords={report.matched} />
                <section className="grid gap-2">
                  <h4 className="m-0 text-sm font-[680]">
                    {text.missing} ({open.length})
                  </h4>
                  <ul className="m-0 grid list-none gap-2 p-0">
                    {open.map((k) => (
                      <li
                        key={k.term}
                        className="flex flex-wrap items-center gap-2 rounded-[14px] border border-danger-ink/40 px-3 py-2 text-sm"
                      >
                        <span className="me-auto font-[650] text-danger-ink">
                          <span aria-hidden="true">✗ </span>
                          {k.term}{' '}
                          <span className="text-xs font-normal text-muted-foreground">
                            {k.required ? text.required : text.preferred}
                          </span>
                        </span>
                        <Toggle pressed={false} onClick={() => toggle(k.term, 'have')}>
                          {text.have}
                        </Toggle>
                        <Toggle pressed={false} onClick={() => toggle(k.term, 'dont')}>
                          {text.dont}
                        </Toggle>
                      </li>
                    ))}
                  </ul>
                </section>
                {toAdd.length > 0 && (
                  <section className="grid gap-2">
                    <h4 className="m-0 text-sm font-[680]">{text.addList}</h4>
                    <ul className="m-0 grid list-none gap-2 p-0">
                      {toAdd.map((k) => (
                        <li
                          key={k.term}
                          className="flex flex-wrap items-center gap-2 rounded-[14px] bg-green-wash px-3 py-2 text-sm"
                        >
                          <span className="me-auto">
                            <span className="font-[650] text-green-ink">{k.term}</span>
                            {' · '}
                            {k.kind === 'hard_skill' || k.kind === 'soft_skill'
                              ? text.addWhere.skill
                              : text.addWhere.other}
                          </span>
                          <Toggle pressed onClick={() => toggle(k.term, 'have')}>
                            {text.have}
                          </Toggle>
                        </li>
                      ))}
                    </ul>
                  </section>
                )}
                {gaps.length > 0 && (
                  <section className="grid gap-2">
                    <h4 className="m-0 text-sm font-[680]">{text.gaps}</h4>
                    <p className="m-0 text-xs text-muted-foreground">{text.gapsLine}</p>
                    <ul className="m-0 flex list-none flex-wrap gap-2 p-0">
                      {gaps.map((k) => (
                        <li
                          key={k.term}
                          className="flex items-center gap-2 rounded-full bg-ink/6 py-1 ps-3 pe-1 text-sm text-muted-foreground"
                        >
                          {k.term}
                          <Toggle pressed onClick={() => toggle(k.term, 'dont')}>
                            {text.dont}
                          </Toggle>
                        </li>
                      ))}
                    </ul>
                  </section>
                )}
              </>
            ))}
          {tab === 'formatting' && (
            <>
              {resume.pdf && <p className="m-0 text-sm text-muted-foreground">{text.pdfLayout}</p>}
              <ul className="m-0 list-none p-0">
                {(Object.entries(formatting) as [FormatRow, FormatState][]).map(([row, state]) => (
                  <Row
                    key={row}
                    name={text.formatting[row][0]}
                    state={state}
                    fix={text.formatting[row][1]}
                  />
                ))}
              </ul>
            </>
          )}
          {tab === 'sections' && (
            <ul className="m-0 list-none p-0">
              {(Object.entries(sections) as [Section, SectionState][]).map(([section, state]) => (
                <li
                  key={section}
                  className="flex items-center justify-between gap-4 border-b border-line-soft py-3 text-sm font-[620] last:border-b-0"
                >
                  {text.sections[section]}
                  <Mark
                    state={
                      state === 'found'
                        ? 'yes'
                        : state === 'unusual'
                          ? 'warn'
                          : section === 'summary'
                            ? 'unknown'
                            : 'no'
                    }
                  >
                    {text.sectionState[state]}
                  </Mark>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>

      <SignUpCard signedIn={signedIn} onSignUp={onSignUp} onAgain={onAgain} />
    </section>
  );
}

/** A made-up report, blurred, under the card before the first check: what a check gives. */
function Sample() {
  return (
    <section aria-labelledby="ats-sample" className="grid gap-3">
      <h2
        id="ats-sample"
        className="m-0 text-center text-sm font-[680] tracking-[0.08em] uppercase"
      >
        {text.sampleLabel}
      </h2>
      <div className="relative overflow-hidden rounded-[28px]">
        <div
          aria-hidden="true"
          inert
          className="grid gap-5 border border-line-soft bg-white/90 p-6 blur-[2px] select-none sm:p-8"
        >
          <div className="flex items-center gap-6">
            <div className="grid size-24 shrink-0 place-content-center rounded-full border-[9px] border-sun font-display text-3xl text-danger-ink">
              68
            </div>
            <div className="grid gap-2">
              <div className="h-4 w-56 max-w-full rounded-full bg-ink/10" />
              <div className="h-3 w-40 max-w-full rounded-full bg-ink/10" />
            </div>
          </div>
          <div className="grid gap-2 rounded-[18px] bg-orange-soft/40 p-4">
            {[
              'Add “Kubernetes”, if you have it',
              'Move your contact details into the body',
              'Add a “Skills” section',
            ].map((t, i) => (
              <div key={t} className="flex items-center gap-3 text-sm">
                <span className="grid size-6 place-items-center rounded-full bg-ink text-xs text-paper">
                  {i + 1}
                </span>
                {t}
              </div>
            ))}
          </div>
          <div className="flex flex-wrap gap-2">
            {['TypeScript', 'React', 'AWS', 'Kubernetes', 'Terraform'].map((term, i) => (
              <span
                key={term}
                className={cn(
                  'rounded-full border px-3 py-1 text-sm',
                  i < 3
                    ? 'border-green-line bg-green-wash text-green-ink'
                    : 'border-danger-ink/50 text-danger-ink',
                )}
              >
                {term}
              </span>
            ))}
          </div>
        </div>
        <div aria-hidden="true" className="absolute inset-0 bg-paper/25" />
      </div>
    </section>
  );
}

/** The steps' colours, as the landing's journey: number dots (large text, 3:1) and scene panels. */
const HOW_DOTS = ['bg-green text-ink', 'bg-blue text-white', 'bg-orange text-ink'] as const;
const HOW_TINTS = ['bg-green-soft', 'bg-blue-soft', 'bg-orange-soft'] as const;
const HOW_PANELS = ['bg-green-soft/50', 'bg-blue-soft/60', 'bg-orange-soft/50'] as const;

/** Step 1's scene: a résumé dropping into the zone, read on the device. */
function DropScene() {
  return (
    <div className="grid w-[80%] max-w-[260px] justify-items-center gap-3">
      <div className="flex items-center gap-3 rounded-xl border border-line-soft bg-white px-3 py-2.5 shadow-sm motion-safe:animate-ats-bob">
        <FileGlyph />
        <span className="grid text-xs font-semibold">
          {text.howScenes.file}
          <span className="font-normal text-muted-foreground">54 KB</span>
        </span>
      </div>
      <div className="grid w-full place-items-center rounded-xl border-2 border-dashed border-green/50 bg-white/60 py-3 text-xs font-semibold text-green-ink">
        <span className="inline-flex items-center gap-1.5">
          <span aria-hidden="true">🛡</span>
          {text.howScenes.read}
        </span>
      </div>
    </div>
  );
}

/** Step 2's scene: a job post, its keywords picked out. */
function JobScene() {
  return (
    <div className="grid w-[82%] max-w-[270px] gap-2 rounded-xl border border-line-soft bg-white p-3.5 shadow-sm">
      <span className="text-xs font-bold">{text.howScenes.job}</span>
      <span className="h-1.5 w-full rounded-full bg-ink/10" />
      <span className="h-1.5 w-4/5 rounded-full bg-ink/10" />
      <span className="mt-1 flex flex-wrap gap-1.5">
        {['TypeScript', 'React', 'AWS'].map((k) => (
          <span
            key={k}
            className="rounded-full bg-green-wash px-2 py-0.5 text-[0.6875rem] font-semibold text-green-ink"
          >
            ✓ {k}
          </span>
        ))}
        <span className="rounded-full border border-danger-ink/40 px-2 py-0.5 text-[0.6875rem] font-semibold text-danger-ink">
          ✗ Kubernetes
        </span>
      </span>
    </div>
  );
}

/** Step 3's scene: the score ring and the first fix, with what it adds. */
function SeesScene() {
  const scenes = text.howScenes;
  return (
    <div className="grid w-[84%] max-w-[280px] gap-1 rounded-xl border border-line-soft bg-white p-3 font-mono text-[0.6875rem] shadow-sm">
      <span className="mb-1 font-sans text-xs font-bold">{scenes.sees}</span>
      {scenes.lines.map((line) =>
        line === 'Expertise' ? (
          <span key={line} className="flex items-center justify-between rounded bg-sun-soft px-1.5">
            {line}
            <span className="font-sans font-bold">⚠ {scenes.unusual}</span>
          </span>
        ) : (
          <span key={line} className="px-1.5">
            {line}
          </span>
        ),
      )}
    </div>
  );
}

const HOW_SCENES = [DropScene, JobScene, SeesScene];

/** How it works: three blocks in the landing journey's look, each a little scene above its words. */
function HowItWorks() {
  return (
    <section
      id="how-it-works"
      aria-labelledby="ats-how"
      className="scroll-mt-28 grid gap-10 rounded-[36px] bg-paper-deep px-5 py-12 sm:px-10"
    >
      <div className="grid justify-items-center gap-3 text-center">
        <p className="m-0 text-sm font-[680] tracking-[0.08em] text-green-ink uppercase">
          {text.howEyebrow}
        </p>
        <h2 id="ats-how" className="m-0 font-display text-4xl font-normal tracking-[-0.02em]">
          {text.howTitle}
        </h2>
        <p className="m-0 text-lg text-ink/70">{text.howLine}</p>
      </div>
      <ol className="m-0 grid list-none gap-6 p-0 md:grid-cols-3">
        {text.how3.map((step, index) => {
          const Scene = HOW_SCENES[index] ?? DropScene;
          return (
            <li
              key={step.title}
              className="flex flex-col overflow-hidden rounded-3xl border border-line-soft bg-white shadow-[0_12px_40px_rgba(55,48,36,0.08)]"
            >
              <div
                aria-hidden="true"
                className={cn('grid h-[180px] place-items-center', HOW_PANELS[index])}
              >
                <Scene />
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
                <p className="m-0 text-[0.9375rem] text-ink/70">{step.line}</p>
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

/** Each of the deputy's other jobs, as a little scene (decorative). */
function MoreScene({ index }: { index: number }) {
  const scenes = text.moreScenes;
  if (index === 0) {
    return (
      <div className="grid w-full gap-1.5">
        {['Backend Engineer', 'Platform Engineer', 'Data Engineer'].map((role, i) => (
          <span
            key={role}
            className={cn(
              'flex items-center justify-between rounded-lg bg-white px-2.5 py-1.5 text-[0.6875rem] font-semibold text-ink shadow-sm',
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
          <span className="text-[0.6875rem] font-bold text-ink">{scenes.tailored}</span>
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
      <span className="mt-1 justify-self-end rounded-full bg-ink px-3 py-1 text-[0.6875rem] font-bold text-paper">
        {scenes.submit}
      </span>
    </div>
  );
}

/** The bridge to the app: the deputy and the rest of what he does, on the landing's ink. */
function DeputyMore({
  signedIn,
  onSignUp,
}: {
  signedIn: boolean;
  onSignUp: (mode: AuthMode) => void;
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
      aria-labelledby="ats-more"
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
        <p className="m-0 text-sm font-[680] tracking-[0.08em] text-green-soft uppercase">
          {text.moreEyebrow}
        </p>
        <h2 id="ats-more" className="m-0 font-display text-4xl font-normal tracking-[-0.02em]">
          {text.moreTitle}
        </h2>
        <p className="m-0 text-paper/75">{text.moreLine}</p>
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
              <MoreScene index={index} />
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

const HOW_PANELS_DARK = ['bg-green-soft', 'bg-blue-soft', 'bg-orange-soft'] as const;

/** The checks' glyphs and tints, in order: keywords, layout, sections, contact, dates. */
const CHECK_LOOK = [
  ['bg-green-soft', '#'],
  ['bg-blue-soft', '▦'],
  ['bg-orange-soft', '§'],
  ['bg-green-soft', '@'],
  ['bg-blue-soft', '◷'],
] as const;

function Below({ onSignUp, signedIn }: { onSignUp: (mode: AuthMode) => void; signedIn: boolean }) {
  return (
    <>
      <section aria-labelledby="ats-checks" className="grid gap-8">
        <div className="grid justify-items-center gap-3 text-center">
          <p className="m-0 text-sm font-[680] tracking-[0.08em] text-green-ink uppercase">
            {text.checksEyebrow}
          </p>
          <h2 id="ats-checks" className="m-0 font-display text-4xl font-normal tracking-[-0.02em]">
            {text.checksTitle}
          </h2>
          <p className="m-0 max-w-[60ch] text-lg text-ink/70">{text.checksLine}</p>
        </div>
        <ul className="m-0 grid list-none gap-4 p-0 sm:grid-cols-2 lg:grid-cols-5">
          {text.checks.map((check, i) => (
            <li
              key={check.title}
              className="grid content-start gap-2.5 rounded-3xl border border-line-soft bg-white p-5 shadow-[0_12px_40px_rgba(55,48,36,0.08)]"
            >
              <span
                aria-hidden="true"
                className={cn(
                  'grid size-11 place-items-center rounded-2xl text-lg font-bold text-ink',
                  CHECK_LOOK[i]?.[0],
                )}
              >
                {CHECK_LOOK[i]?.[1]}
              </span>
              <h3 className="m-0 text-lg font-[680]">{check.title}</h3>
              <p className="m-0 text-sm text-ink/70">{check.line}</p>
            </li>
          ))}
        </ul>
      </section>
      <HowItWorks />
      <DeputyMore signedIn={signedIn} onSignUp={onSignUp} />
      <section
        id="faq"
        aria-labelledby="ats-faq"
        className="scroll-mt-28 mx-auto grid w-full max-w-[860px] gap-3"
      >
        <h2 id="ats-faq" className="m-0 mb-3 text-center font-display text-4xl font-normal">
          {text.faqTitle}
        </h2>
        {text.faq.map(([question, answer]) => (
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
            <p className="mt-3 mb-0 text-[0.9375rem] leading-normal text-ink/65">{answer}</p>
          </details>
        ))}
      </section>
    </>
  );
}

/** The page's description and its FAQ as schema.org data, in the head while the page is open. */
function useSeo() {
  useEffect(() => {
    const before = document.querySelector('meta[name="description"]');
    before?.remove();
    const meta = document.createElement('meta');
    meta.name = 'description';
    meta.content = text.metaDescription;
    const ld = document.createElement('script');
    ld.type = 'application/ld+json';
    ld.textContent = JSON.stringify({
      '@context': 'https://schema.org',
      '@type': 'FAQPage',
      mainEntity: text.faq.map(([name, answer]) => ({
        '@type': 'Question',
        name,
        acceptedAnswer: { '@type': 'Answer', text: answer },
      })),
    });
    document.head.append(meta, ld);
    return () => {
      meta.remove();
      ld.remove();
      if (before) document.head.append(before);
    };
  }, []);
}

/** A step's title, its number in a circle that turns into a green tick once the step is done. */
function StepTitle({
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
function FileGlyph() {
  return (
    <svg viewBox="0 0 24 30" aria-hidden="true" className="h-9 w-7 shrink-0">
      <path d="M2 2h13l7 7v19H2z" className="fill-white stroke-green-ink" strokeWidth="1.5" />
      <path d="M15 2v7h7" className="fill-none stroke-green-ink" strokeWidth="1.5" />
      <path d="M6 15h12M6 19h12M6 23h8" className="stroke-green/60" strokeWidth="1.5" />
    </svg>
  );
}

/** The deputy's log for this check: what he reads, with this résumé's own numbers. */
function logOf(resume: Resume, report: AtsReport): string[] {
  const words = resume.text.split(/\s+/).filter(Boolean).length;
  const sections = sectionsOf(resume.text);
  const found = Object.values(sections).filter((s) => s !== 'missing').length;
  const lines = [
    fill(text.log.read, { words: String(words) }),
    fill(text.log.sections, { found: String(found), total: String(Object.keys(sections).length) }),
    resume.pdf
      ? text.log.layoutPdf
      : fill(text.log.layout, { issues: String(resume.layout.length) }),
  ];
  if (hasKeywords(report)) {
    const all = report.matched.length + report.missing.length;
    lines.push(
      fill(text.log.keywords, { matched: String(report.matched.length), total: String(all) }),
    );
  }
  lines.push(text.log.score);
  return lines;
}

/** The log as it runs: each line comes in with a spinner, then ticks as the next starts. */
function AgentLog({ lines, still }: { lines: string[]; still: boolean }) {
  const [shown, setShown] = useState(still ? lines.length : 1);
  useEffect(() => {
    if (still || shown >= lines.length) return;
    const t = window.setTimeout(() => setShown((n) => n + 1), LOG_STEP_MS);
    return () => window.clearTimeout(t);
  }, [shown, lines.length, still]);
  return (
    <ol
      aria-label={text.log.label}
      className="m-0 grid list-none gap-2 rounded-[18px] bg-ink p-4 font-mono text-[0.8125rem] text-paper/90"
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
 * #561: the free ATS checker (`/ats-checker`), tool first. The résumé is read on the device
 * (lib/ats-file.ts) and checked there (lib/ats-check.ts, lib/ats-view.ts): nothing in it is sent.
 * 3 checks signed out, then the existing sign-up; a check stopped by the limit runs by itself on
 * coming back signed in (kept in this tab's sessionStorage until then).
 */
export function AtsCheckerPage({
  signedIn,
  control,
}: {
  signedIn: boolean;
  /** Signed out: the landing's sign-up (App's useSignInButtons). */
  control?: AuthControl;
}) {
  useSeo();
  const [used, setUsed] = useState(() => usedAtsChecks());
  const [resume, setResume] = useState<Resume | null>(null);
  const [job, setJob] = useState('');
  const [reading, setReading] = useState(false);
  const [checking, setChecking] = useState(false);
  const [report, setReport] = useState<AtsReport | null>(null);
  const [limit, setLimit] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const still = useReducedMotion();
  const form = useId();
  const fileInput = useRef<HTMLInputElement>(null);
  const result = useRef<HTMLDivElement>(null);
  const timer = useRef<number | undefined>(undefined);
  const [log, setLog] = useState<string[]>([]);

  const run = (r: Resume, post: string) => {
    setLimit(false);
    setReport(null);
    const next = atsReport(r.text, post, r.layout);
    const lines = logOf(r, next);
    setLog(lines);
    setChecking(true);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(
      () => {
        setChecking(false);
        setReport(next);
      },
      still ? 0 : LOG_STEP_MS * (lines.length + 0.6),
    );
  };
  useEffect(() => () => window.clearTimeout(timer.current), []);

  // Back from a sign-up the limit asked for: the same résumé and post, checked at once.
  // biome-ignore lint/correctness/useExhaustiveDependencies: once, on being signed in.
  useEffect(() => {
    if (!signedIn) return;
    const pending = takePending();
    if (!pending) return;
    setResume(pending.resume);
    setJob(pending.job);
    run(pending.resume, pending.job);
  }, [signedIn]);

  const choose = async (file: File | undefined) => {
    setResume(null);
    setReport(null);
    setLimit(false);
    if (!file) return;
    setReading(true);
    setError(null);
    const read = await readResumeFile(file);
    setReading(false);
    if (typeof read === 'string') {
      setError(text.fileProblems[read as AtsFileProblem]);
      return;
    }
    const pdf = /\.pdf$/i.test(file.name);
    setResume({
      ...read,
      name: file.name,
      size: file.size,
      pdf,
      ...(pdf ? { bytes: new Uint8Array(await file.arrayBuffer()) } : {}),
    });
  };
  const remove = () => {
    setResume(null);
    setReport(null);
    setLimit(false);
    setError(null);
    if (fileInput.current) fileInput.current.value = '';
  };
  const drop = (event: DragEvent<HTMLElement>) => {
    event.preventDefault();
    setDragging(false);
    void choose(event.dataTransfer.files[0]);
  };
  const check = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!resume) return;
    setError(null);
    if (!signedIn) {
      if (used >= FREE_ATS_CHECKS) {
        // The 4th: not run. The résumé and the post stay in the card.
        setReport(null);
        setLimit(true);
        return;
      }
      setUsed(countAtsCheck());
    }
    run(resume, job);
  };
  // To the existing sign-up (or sign-in). From the limit, the check waits in this tab and runs
  // once back on this page, signed in.
  const signUp = (mode: AuthMode) => {
    if (!control) return;
    if (limit && resume) {
      const { bytes: _bytes, ...kept } = resume;
      keepPending({ resume: kept, job });
      rememberReturnTo(ATS_PAGE_PATH);
    }
    control.openAuth(mode);
  };
  // Check another version: a new résumé, the same job post.
  const again = () => {
    remove();
    requestAnimationFrame(() =>
      fileInput.current
        ?.closest('form')
        ?.scrollIntoView?.({ behavior: still ? 'auto' : 'smooth', block: 'center' }),
    );
  };
  // Once shown, the report (or the limit) comes into view and takes the focus.
  useEffect(() => {
    if (!report && !limit) return;
    const heading = result.current?.querySelector<HTMLElement>('h2');
    heading?.scrollIntoView?.({ behavior: still ? 'auto' : 'smooth', block: 'start' });
    heading?.focus({ preventScroll: true });
  }, [report, limit, still]);

  const score =
    report && resume
      ? (() => {
          const sections = sectionsOf(resume.text);
          return pageScore(
            report,
            formattingOf(resume.layout, resume.pdf, true, sections),
            sections,
          );
        })()
      : 0;
  const moment: AtsMoment = reading
    ? 'reading'
    : checking
      ? 'checking'
      : limit
        ? 'limit'
        : report
          ? score >= 75
            ? 'good'
            : score >= 50
              ? 'mid'
              : 'low'
          : error && !resume
            ? 'problem'
            : resume
              ? 'ready'
              : 'idle';
  const left = Math.max(0, FREE_ATS_CHECKS - used);

  return (
    <>
      <div className="grid items-center gap-x-14 gap-y-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.05fr)]">
        <div className="grid content-start gap-5">
          <p className="m-0 inline-flex items-center gap-2 justify-self-start rounded-full border border-line-soft bg-white/70 px-3.5 py-1.5 text-sm font-[650] backdrop-blur-[13px]">
            <span aria-hidden="true" className="size-2 rounded-full bg-green" />
            {text.eyebrow}
          </p>
          <h1
            id="ats-title"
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
          <AtsDeputy moment={moment} className="absolute top-0 right-2 left-4 z-0" />
          <p className="sr-only" aria-live="polite">
            {text.deputy[moment][1]}: {text.deputy[moment][0]}
          </p>
          <form
            id={form}
            onSubmit={check}
            noValidate
            className="relative z-10 grid gap-5 rounded-[28px] border border-line-soft bg-white p-5 shadow-panel sm:p-7"
          >
            <div className="grid gap-2">
              <StepTitle n={1} done={!!resume}>
                {text.stepResume}
              </StepTitle>
              {resume ? (
                <div className="relative flex min-h-16 items-center gap-3 overflow-hidden rounded-[18px] border border-green-line bg-green-wash px-4">
                  {checking && (
                    <span
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-y-0 left-0 w-1/4 bg-linear-to-r from-transparent via-green/35 to-transparent motion-safe:animate-ats-scan"
                    />
                  )}
                  <FileGlyph />
                  <span className="grid min-w-0 flex-1">
                    <span className="truncate font-[650]">{resume.name}</span>
                    <span className="text-xs text-muted-foreground">{kb(resume.size)}</span>
                  </span>
                  <Button
                    type="button"
                    variant="outline"
                    size="icon"
                    onClick={remove}
                    aria-label={fill(text.remove, { file: resume.name })}
                  >
                    ✕
                  </Button>
                </div>
              ) : (
                // The input is the control (the keyboard and screen readers reach it); the zone is
                // its label, and takes a dropped file.
                <label
                  htmlFor={`${form}-file`}
                  onDragOver={(e) => {
                    e.preventDefault();
                    setDragging(true);
                  }}
                  onDragLeave={() => setDragging(false)}
                  onDrop={drop}
                  className={cn(
                    'grid min-h-32 cursor-pointer place-content-center gap-1 rounded-[18px] border-2 border-dashed p-5 text-center focus-within:border-green focus-within:outline-2 focus-within:outline-ring hover:border-green',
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
                  <span className="text-sm text-muted-foreground">{text.dropHint}</span>
                </label>
              )}
              <input
                ref={fileInput}
                id={`${form}-file`}
                type="file"
                // Its own name too: once a file is chosen, the drop zone (its label) is gone.
                aria-label={text.stepResume}
                accept=".pdf,.docx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
                className="sr-only"
                onChange={(e) => void choose(e.target.files?.[0])}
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
            <div className="grid gap-1.5">
              <StepTitle n={2} done={job.trim().length > 0} htmlFor={`${form}-job`}>
                {text.stepJob}
              </StepTitle>
              <textarea
                id={`${form}-job`}
                name="job"
                rows={4}
                maxLength={MAX_ATS_TEXT}
                value={job}
                onChange={(e) => setJob(e.target.value)}
                placeholder={text.jobPlaceholder}
                className="min-h-24 w-full rounded-[14px] border border-line bg-surface px-[15px] py-3 text-[0.9375rem] outline-none placeholder:text-muted-foreground focus:border-green focus:bg-white focus:shadow-[0_0_0_4px_var(--color-green-wash)]"
              />
            </div>
            {checking && <AgentLog lines={log} still={still} />}
            <div className="grid gap-2">
              <Button
                type="submit"
                size="lg"
                className="w-full"
                disabled={!resume}
                pending={checking}
              >
                {text.check}
              </Button>
              {!signedIn && (
                <span className="text-center text-sm text-muted-foreground">
                  {used === 0
                    ? text.freeNote
                    : left === 1
                      ? text.leftOne
                      : fill(text.left, { count: String(left) })}
                </span>
              )}
            </div>
          </form>
        </div>
      </div>
      <div ref={result} aria-live="polite">
        {limit ? (
          <section
            aria-labelledby="ats-limit"
            className="motion-safe:animate-fade-in grid gap-4 rounded-[28px] bg-ink p-6 text-paper sm:p-10"
          >
            <h2
              id="ats-limit"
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
                onClick={() => signUp('sign-up')}
              >
                {text.getStarted}
              </Button>
              <span className="text-sm text-paper/80">
                {text.haveAccount}{' '}
                <button
                  type="button"
                  onClick={() => signUp('sign-in')}
                  className="cursor-pointer font-[650] text-paper underline"
                >
                  {text.signIn}
                </button>
              </span>
            </div>
          </section>
        ) : report && resume ? (
          <Report
            report={report}
            resume={resume}
            signedIn={signedIn}
            onAgain={again}
            onSignUp={signUp}
          />
        ) : (
          !checking && <Sample />
        )}
      </div>
      <Below onSignUp={signUp} signedIn={signedIn} />
    </>
  );
}

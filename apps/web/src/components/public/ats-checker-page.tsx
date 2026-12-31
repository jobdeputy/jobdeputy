import type { JobKeyword } from '@jobdeputy/shared/match-score';
import { fill } from '@jobdeputy/shared/text';
import { type FormEvent, type ReactNode, useEffect, useId, useRef, useState } from 'react';
import type { AuthControl, AuthMode } from '@/components/landing/auth-button.tsx';
import { AtsDeputy, type AtsMoment, ScoreRing } from '@/components/public/ats-deputy.tsx';
import {
  AgentLog,
  DeputyMore,
  FeatureCards,
  FileGlyph,
  HowSteps,
  LimitCard,
  LOG_STEP_MS,
  PrivacyNote,
  RelatedTools,
  ResumeDrop,
  StepTitle,
  ToolFaq,
} from '@/components/public/tool-page.tsx';
import { useFaqData } from '@/components/public/use-faq-data.ts';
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
  looksLikeResume,
  pageScore,
  type Section,
  type SectionState,
  scoreParts,
  sectionsOf,
} from '@/lib/ats-view.ts';
import { rememberReturnTo } from '@/lib/auth/return-to.ts';
import { keepHandOver, takeHandOver } from '@/lib/tool-hand-over.ts';
import { useReducedMotion } from '@/lib/use-reduced-motion.ts';
import { cn } from '@/lib/utils.ts';

const text = copy.atsPage;

/** How long the deputy reads before the result shows (at once under reduced motion). */

/** The check waiting for a sign-up: kept in this tab only, then run once back, signed in. */
export const ATS_PAGE_PATH = '/ats-checker';

type Resume = ReadResume & { name: string; size: number; pdf: boolean; bytes?: Uint8Array };
type Pending = { resume: Omit<Resume, 'bytes'>; job: string };

/** Keeps a résumé and post for this tab, for 30 minutes at most (lib/tool-hand-over.ts). */
function keepPending(pending: Pending) {
  keepHandOver('ats', pending);
}
function takePending(): Pending | null {
  return takeHandOver<Pending>('ats');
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

function Row({
  name,
  state,
  fix,
  lines = [],
}: {
  name: string;
  state: FormatState;
  fix: string;
  /** The person's own lines the fix is about. */
  lines?: string[];
}) {
  return (
    <li className="grid gap-1 border-b border-line-soft py-3 text-sm last:border-b-0 sm:grid-cols-[1fr_auto] sm:gap-4">
      <span className="font-[620]">
        {name}
        {state !== true && (
          <span className="mt-0.5 block font-normal text-muted-foreground">{fix}</span>
        )}
        {state === false &&
          lines.map((line) => (
            <span key={line} className="mt-1 block font-normal break-words">
              “{line}”
            </span>
          ))}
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

/** The file has text but reads as no résumé: said plainly, with no score. */
function NotResume({ resume, onAgain }: { resume: Resume; onAgain: () => void }) {
  const words = String(resume.text.split(/\s+/).filter(Boolean).length);
  return (
    <section
      aria-labelledby="ats-not-resume"
      className="grid justify-items-start gap-3 rounded-[28px] border border-line-soft bg-white/95 p-5 shadow-panel sm:p-8"
    >
      <h2
        id="ats-not-resume"
        tabIndex={-1}
        className="m-0 scroll-mt-36 text-2xl font-[680] outline-none"
      >
        {text.notResume.title}
      </h2>
      <p className="m-0 max-w-[60ch]">{fill(text.notResume.line, { words })}</p>
      <p className="m-0 max-w-[60ch] text-muted-foreground">{text.notResume.hint}</p>
      <Button type="button" size="lg" onClick={onAgain}>
        {text.notResume.again}
      </Button>
    </section>
  );
}

/** Each part of the score as a bar with its points: where the points were lost. */
function ScoreParts({ parts }: { parts: ReturnType<typeof scoreParts> }) {
  return (
    <ul className="m-0 grid max-w-[34rem] list-none gap-2 p-0 text-sm">
      {parts.map(({ part, points, of }) => (
        <li key={part} className="grid grid-cols-[6.5rem_1fr_auto] items-center gap-3">
          <span className="font-[620]">{text.parts[part]}</span>
          <span aria-hidden="true" className="h-2 overflow-hidden rounded-full bg-ink/10">
            <span
              className={cn(
                'block h-full rounded-full',
                points / of >= 0.75 ? 'bg-green' : points / of >= 0.5 ? 'bg-sun' : 'bg-danger-ink',
              )}
              style={{ width: `${(100 * points) / of}%` }}
            />
          </span>
          <span className="text-muted-foreground tabular-nums">
            {fill(text.partPoints, { points: String(Math.round(points)), of: String(of) })}
          </span>
        </li>
      ))}
    </ul>
  );
}

/** The Writing tab: each check, with the lines to change. */
function Writing({ report, words }: { report: AtsReport; words: number }) {
  const length = report.checks.find((c) => c.id === 'length');
  const rows: { id: keyof typeof text.writing; state: FormatState; lines: string[] }[] = [
    {
      id: 'dates',
      state: report.roles.total === 0 ? null : report.roles.undated.length === 0,
      lines: report.roles.undated,
    },
    ...report.writing.map((c) => ({
      id: c.id,
      // Failed with nothing to show: no points were found to check.
      state: c.ok ? true : c.examples.length > 0 ? false : null,
      lines: c.examples,
    })),
    { id: 'length', state: length?.ok ?? null, lines: [] },
    { id: 'stuffed', state: report.stuffed.length === 0, lines: report.stuffed },
  ];
  return (
    <>
      <p className="m-0 text-sm text-muted-foreground">{text.writingNote}</p>
      <ul className="m-0 list-none p-0">
        {rows.map(({ id, state, lines }) => (
          <Row
            key={id}
            name={text.writing[id][0]}
            state={state}
            fix={
              state === null
                ? id === 'dates'
                  ? text.writingUnknown.dates
                  : text.writingUnknown.points
                : fill(text.writing[id][1], { words: words.toLocaleString('en-US') })
            }
            lines={lines}
          />
        ))}
      </ul>
    </>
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
  const words = resume.text.split(/\s+/).filter(Boolean).length;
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
            {(withJob ? text.meaningJob : text.meaning)[band]}{' '}
            {allFixes > 0 && fill(text.fixesCount, { count: String(Math.min(allFixes, 3)) })}
          </p>
          <ScoreParts parts={scoreParts(report, formatting, sections)} />
          <details className="text-sm">
            <summary className="min-h-10 cursor-pointer content-center font-[650]">
              {text.howScore}
            </summary>
            <p className="m-0 mt-1">{withJob ? text.weightsJob : text.weightsNoJob}</p>
            {withJob && <p className="m-0 mt-1">{text.weightsLow}</p>}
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
                    <span className="text-read font-[680]">{issue}</span>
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
                'min-h-10 flex-1 cursor-pointer rounded-full px-1.5 text-xs sm:px-4 sm:text-sm font-[650] whitespace-nowrap outline-none focus-visible:outline-2 focus-visible:outline-ring',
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
                <p className="m-0 text-sm">
                  <span className="font-[650]">{text.honest}</span> {text.keywordsNote}
                </p>
                <Found keywords={report.matched} />
                {open.length > 0 && (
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
                          <span className="me-auto font-[650] text-danger-ink max-sm:basis-full">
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
                )}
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
            <ul className="m-0 list-none p-0">
              {(Object.entries(formatting) as [FormatRow, FormatState][])
                .filter(([, state]) => state !== null)
                .map(([row, state]) => (
                  <Row
                    key={row}
                    name={text.formatting[row][0]}
                    state={state}
                    fix={text.formatting[row][1]}
                  />
                ))}
            </ul>
          )}
          {tab === 'writing' && <Writing report={report} words={words} />}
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

      <section aria-labelledby="ats-unchecked" className="grid gap-2 rounded-[22px] bg-ink/4 p-5">
        <h3 id="ats-unchecked" className="m-0 text-sm font-[680]">
          {text.uncheckedTitle}
        </h3>
        <ul className="m-0 grid list-disc gap-1 ps-5 text-sm">
          <li>{text.unchecked.employer}</li>
          <li>{text.unchecked.fonts}</li>
          {resume.pdf && <li>{text.unchecked.headerPdf}</li>}
        </ul>
      </section>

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
            className="rounded-full bg-green-wash px-2 py-0.5 text-read-xs font-semibold text-green-ink"
          >
            ✓ {k}
          </span>
        ))}
        <span className="rounded-full border border-danger-ink/40 px-2 py-0.5 text-read-xs font-semibold text-danger-ink">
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
    <div className="grid w-[84%] max-w-[280px] gap-1 rounded-xl border border-line-soft bg-white p-3 font-mono text-read-xs shadow-sm">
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
function Below({ onSignUp, signedIn }: { onSignUp: (mode: AuthMode) => void; signedIn: boolean }) {
  return (
    <>
      <FeatureCards
        id="ats-checks"
        eyebrow={text.checksEyebrow}
        title={text.checksTitle}
        line={text.checksLine}
        items={text.checks}
      />
      <HowSteps id="ats-how" text={text} scenes={HOW_SCENES} />
      <DeputyMore id="ats-more" text={text} signedIn={signedIn} onSignUp={onSignUp} />
      <ToolFaq id="ats-faq" title={text.faqTitle} faq={text.faq} />
    </>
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
    fill(text.log.layout, { issues: String(resume.layout.length) }),
  ];
  if (hasKeywords(report)) {
    const all = report.matched.length + report.missing.length;
    lines.push(
      fill(text.log.keywords, { matched: String(report.matched.length), total: String(all) }),
    );
  }
  if (report.isResume) lines.push(text.log.score);
  return lines;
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
  useFaqData(copy.atsPage.faq);
  const [used, setUsed] = useState(() => usedAtsChecks());
  const [resume, setResume] = useState<Resume | null>(null);
  const [job, setJob] = useState('');
  const [reading, setReading] = useState(false);
  const [checking, setChecking] = useState(false);
  const [report, setReport] = useState<AtsReport | null>(null);
  const [limit, setLimit] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const still = useReducedMotion();
  const form = useId();
  const fileInput = useRef<HTMLInputElement>(null);
  const result = useRef<HTMLDivElement>(null);
  const timer = useRef<number | undefined>(undefined);
  const [log, setLog] = useState<string[]>([]);

  const run = (r: Resume, post: string) => {
    setLimit(false);
    setReport(null);
    const next = atsReport(r.text, post, r.layout, r.inOrder);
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
  const check = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!resume) return;
    setError(null);
    // A file that is no résumé gets no score, so it uses no free check.
    if (!signedIn && looksLikeResume(resume.text, sectionsOf(resume.text))) {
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
        : report && !report.isResume
          ? 'problem'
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
            <ResumeDrop
              id={form}
              text={text}
              resume={resume}
              reading={reading}
              scanning={checking}
              error={error}
              inputRef={fileInput}
              onChoose={(file) => void choose(file)}
              onRemove={remove}
            />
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
                className="min-h-24 w-full rounded-[14px] border border-line bg-surface px-[15px] py-3 text-read outline-none placeholder:text-muted-foreground focus:border-green focus:bg-white focus:shadow-[0_0_0_4px_var(--color-green-wash)]"
              />
            </div>
            {checking && <AgentLog label={text.log.label} lines={log} still={still} />}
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
      <PrivacyNote
        line={copy.toolPrivacy.ats}
        onClear={() => {
          window.clearTimeout(timer.current);
          setChecking(false);
          remove();
          setJob('');
        }}
      />
      <div ref={result} aria-live="polite">
        {limit ? (
          <LimitCard id="ats-limit" text={text} onSignUp={signUp} />
        ) : report && resume && !report.isResume ? (
          <NotResume resume={resume} onAgain={again} />
        ) : report && resume ? (
          <>
            <Report
              report={report}
              resume={resume}
              signedIn={signedIn}
              onAgain={again}
              onSignUp={signUp}
            />
            <RelatedTools here="ats" />
          </>
        ) : (
          !checking && <Sample />
        )}
      </div>
      <Below onSignUp={signUp} signedIn={signedIn} />
    </>
  );
}

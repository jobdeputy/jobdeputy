import type { JobKeyword } from '@jobdeputy/shared/match-score';
import { fill } from '@jobdeputy/shared/text';
import { type FormEvent, type ReactNode, useEffect, useId, useRef, useState } from 'react';
import type { AuthControl, AuthMode } from '@/components/landing/auth-button.tsx';
import { AtsDeputy, type AtsMoment } from '@/components/public/ats-deputy.tsx';
import {
  ATS_STEP_MS,
  AtsDesk,
  AtsPlan,
  findingWords,
  type PlanStep,
} from '@/components/public/ats-desk.tsx';
import {
  DeputyMore,
  FeatureCards,
  FileGlyph,
  HowSteps,
  LimitCard,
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
import { type Finding, findingsOf, planScore } from '@/lib/ats-desk.ts';
import {
  ATS_FILE_MAX_BYTES,
  type AtsFileProblem,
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

/** Nothing answered yet. */
const NONE: ReadonlySet<string> = new Set();

type Tab = keyof typeof text.tabs;
const TABS = Object.keys(text.tabs) as Tab[];

/** More than this at once is a wall; the notes below have the rest. */

function Report({
  report,
  resume,
  signedIn,
  onAgain,
  onSignUp,
  steps,
  preview = false,
}: {
  report: AtsReport;
  resume: Resume;
  signedIn: boolean;
  onAgain: () => void;
  onSignUp: (mode: AuthMode) => void;
  steps: readonly string[];
  /** Only the desk, drawn as a picture of it (the sample). */
  preview?: boolean;
}) {
  const [tab, setTab] = useState<Tab>('keywords');
  const [have, setHave] = useState<ReadonlySet<string>>(new Set());
  const [declined, setDeclined] = useState<ReadonlySet<string>>(new Set());
  const tabsId = useId();
  const still = useReducedMotion();
  const sections = sectionsOf(resume.text);
  const formatting = formattingOf(
    resume.layout,
    resume.pdf,
    resume.size <= ATS_FILE_MAX_BYTES,
    sections,
  );
  const fields = fieldsOf(resume.text, resume.layout, sections);
  const score = pageScore(report, formatting, sections);
  const fixes = fixesOf(report, formatting, sections, resume.text, declined, 99);
  const findings = findingsOf(report, fixes, resume.text);
  const wordsOf = (finding: Finding) => findingWords(finding, fixWords);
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
  const added = report.missing.filter((k) => have.has(k.term));
  const pointsOf = (term: string) =>
    fixes.find((f) => f.kind === 'keyword' && f.keyword.term === term)?.points;
  const plan: PlanStep[] = [
    ...findings.map((finding) => {
      const [what, how] = wordsOf(finding);
      const points = finding.kind === 'fix' ? finding.fix.points : undefined;
      return { id: finding.id, what, how, ...(points ? { points } : {}) };
    }),
    ...added.map((k) => {
      const [what, how] = k.kind === 'hard_skill' ? text.desk.addKeyword : text.desk.addOther;
      const points = pointsOf(k.term);
      return { id: k.term, what: fill(what, { term: k.term }), how, ...(points ? { points } : {}) };
    }),
  ].sort((a, b) => (b.points ?? 0) - (a.points ?? 0));
  const asked = withJob ? report.missing.filter((k) => k.kind !== 'title') : [];
  const empty = asked.some((k) => open.includes(k))
    ? text.desk.planAsk
    : gaps.length > 0
      ? text.desk.planGaps
      : text.desk.planEmpty;
  const answer = (term: string, to: 'have' | 'dont' | 'undo') =>
    toggle(term, to === 'undo' ? (have.has(term) ? 'have' : 'dont') : to);
  const desk = (
    <AtsDesk
      resume={resume}
      report={report}
      steps={steps}
      still={still}
      moment={band}
      score={score}
      withJob={withJob}
      details={
        <>
          <ScoreParts parts={scoreParts(report, formatting, sections)} />
          <details className="mt-2 text-sm">
            <summary className="min-h-10 cursor-pointer content-center font-[650]">
              {text.howScore}
            </summary>
            <p className="m-0 mt-1">{withJob ? text.weightsJob : text.weightsNoJob}</p>
            {withJob && <p className="m-0 mt-1">{text.weightsLow}</p>}
            <p className="m-0 mt-1 text-muted-foreground">{text.weightsNote}</p>
          </details>
        </>
      }
      findings={findings}
      words={wordsOf}
      asked={asked}
      have={have}
      declined={declined}
      onAnswer={answer}
      preview={preview}
    />
  );
  if (preview) return desk;
  return (
    <section aria-labelledby="ats-result" className="grid gap-6">
      {desk}
      <AtsPlan
        score={score}
        after={planScore(report, formatting, sections, have)}
        steps={plan}
        empty={empty}
        actions={
          <>
            {!signedIn && (
              <Button type="button" size="lg" onClick={() => onSignUp('sign-up')}>
                {text.desk.tailor}
              </Button>
            )}
            <Button type="button" size="lg" variant="outline" onClick={onAgain}>
              {text.again}
            </Button>
          </>
        }
      />

      <details className="group rounded-[28px] border border-line-soft bg-white/95 shadow-panel">
        <summary className="min-h-16 cursor-pointer content-center rounded-[28px] px-5 text-base font-[680] outline-none focus-visible:outline-2 focus-visible:outline-ring sm:px-8">
          {text.desk.notes}
        </summary>
        <div className="grid gap-6 p-5 pt-2 sm:p-8 sm:pt-2">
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
                  {(Object.entries(sections) as [Section, SectionState][]).map(
                    ([section, state]) => (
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
                    ),
                  )}
                </ul>
              )}
            </div>
          </div>

          <section
            aria-labelledby="ats-unchecked"
            className="grid gap-2 rounded-[22px] bg-ink/4 p-5"
          >
            <h3 id="ats-unchecked" className="m-0 text-sm font-[680]">
              {text.uncheckedTitle}
            </h3>
            <ul className="m-0 grid list-disc gap-1 ps-5 text-sm">
              <li>{text.unchecked.employer}</li>
              <li>{text.unchecked.fonts}</li>
              {resume.pdf && <li>{text.unchecked.headerPdf}</li>}
            </ul>
          </section>
        </div>
      </details>
    </section>
  );
}

/** The made-up check anyone can watch: read by the same rules as a real one. */
const SAMPLE: Resume = {
  name: 'sample.docx',
  size: 0,
  pdf: false,
  layout: ['columns'],
  text: [
    'Alex Example',
    'Marketing Executive',
    'alex@example.com | +1 555 010 0142',
    'EXPERIENCE',
    'Marketing Executive, Example Coffee',
    'Mar 2021 - Present',
    '• Grew email sales by 38% in a year with HubSpot',
    '• Responsible for the social media calendar',
    '• Ran 14 Google Ads campaigns across three countries',
    'Marketing Assistant, Sample Books',
    '• Wrote weekly newsletters for 20,000 readers',
    'EDUCATION',
    'BA in Communications, State University, 2018',
    'SKILLS',
    'HubSpot, Google Ads, copywriting, Canva, social media',
  ].join('\n'),
};
const SAMPLE_JOB = `Marketing Manager
Requirements
- SEO, Google Ads and Google Analytics
- Email marketing in HubSpot, copywriting
- Budgeting and campaign management
- Bachelor's degree
Nice to have
- Canva`;
const SAMPLE_REPORT = atsReport(SAMPLE.text, SAMPLE_JOB, SAMPLE.layout);

/** Under the card before the first check: the deputy's desk at work, and a sample to watch. */
function Sample({ onWatch }: { onWatch: () => void }) {
  return (
    <section aria-labelledby="ats-sample" className="grid gap-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="grid gap-0.5">
          <h2 id="ats-sample" className="m-0 font-display text-3xl font-normal">
            {text.sampleLabel}
          </h2>
          <p className="m-0 text-sm text-muted-foreground">{text.desk.sampleNote}</p>
        </div>
        <Button type="button" size="lg" onClick={onWatch}>
          {text.desk.sampleButton}
        </Button>
      </div>
      <div
        aria-hidden="true"
        inert
        className="relative max-h-[34rem] overflow-hidden rounded-[28px] mask-b-from-60% select-none"
      >
        <Report
          report={SAMPLE_REPORT}
          resume={SAMPLE}
          signedIn
          onAgain={() => {}}
          onSignUp={() => {}}
          steps={logOf(SAMPLE, SAMPLE_REPORT)}
          preview
        />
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

/** How many keywords of each kind his log names. */
const LOOKED_FOR = 3;

/** The deputy's log for this check: what he reads, with this résumé's own numbers. */
function logOf(resume: Resume, report: AtsReport): string[] {
  const words = resume.text.split(/\s+/).filter(Boolean).length;
  const sections = sectionsOf(resume.text);
  const found = (Object.entries(sections) as [Section, SectionState][])
    .filter(([s, state]) => state !== 'missing' && s !== 'contact')
    .map(([s]) => text.sections[s].replace(/ \(.*\)$/, ''));
  const lines = [
    fill(text.log.read, { words: String(words) }),
    found.length > 0 ? fill(text.log.sections, { found: found.join(', ') }) : text.log.noSections,
    sections.contact === 'found' ? text.log.contact : text.log.noContact,
    resume.layout.length > 0 ? text.log.riskyLayout : text.log.layout,
  ];
  if (report.roles.total > 0) {
    lines.push(fill(text.log.dates, { count: String(report.roles.total) }));
  }
  if (hasKeywords(report)) {
    const all = report.matched.length + report.missing.length;
    lines.push(fill(text.log.job, { total: String(all) }));
    // A few of each, taken in turn, so he is seen looking for this job's own words.
    for (let i = 0; i < LOOKED_FOR; i++) {
      const has = report.matched[i];
      const hasNot = report.missing[i];
      if (has) lines.push(fill(text.log.has, { term: has.term }));
      if (hasNot) lines.push(fill(text.log.hasNot, { term: hasNot.term }));
    }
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
      still ? 0 : ATS_STEP_MS * (lines.length + 1),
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
    if (resume === SAMPLE) setJob(own.current.job);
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
    // The sample goes, and what the person had put in comes back.
    const back = resume === SAMPLE ? own.current : null;
    if (back) setJob(back.job);
    setResume(back?.resume ?? null);
    setReport(null);
    setLimit(false);
    setError(null);
    if (fileInput.current && !back?.resume) fileInput.current.value = '';
  };
  // The made-up check: never counted, and it only borrows the form.
  const own = useRef<{ resume: Resume | null; job: string }>({ resume: null, job: '' });
  const watchSample = () => {
    setError(null);
    if (resume !== SAMPLE) own.current = { resume, job };
    setResume(SAMPLE);
    setJob(SAMPLE_JOB);
    run(SAMPLE, SAMPLE_JOB);
  };
  const check = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!resume) return;
    setError(null);
    // A file that is no résumé gets no score, so it uses no free check.
    if (!signedIn && resume !== SAMPLE && looksLikeResume(resume.text, sectionsOf(resume.text))) {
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
    if (!report && !limit && !checking) return;
    const heading = result.current?.querySelector<HTMLElement>('h2');
    heading?.scrollIntoView?.({ behavior: still ? 'auto' : 'smooth', block: 'start' });
    heading?.focus({ preventScroll: true });
  }, [report, limit, checking, still]);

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
          own.current = { resume: null, job: '' };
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
              steps={log}
            />
            <RelatedTools here="ats" />
          </>
        ) : checking && resume ? (
          <AtsDesk
            resume={resume}
            report={null}
            steps={log}
            still={still}
            moment="checking"
            score={0}
            withJob={false}
            details={null}
            findings={[]}
            words={() => ['', '']}
            asked={[]}
            have={NONE}
            declined={NONE}
            onAnswer={() => {}}
          />
        ) : (
          <Sample onWatch={watchSample} />
        )}
      </div>
      <Below onSignUp={signUp} signedIn={signedIn} />
    </>
  );
}

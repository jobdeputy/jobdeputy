import type { JobKeyword } from '@jobdeputy/shared/match-score';
import { fill } from '@jobdeputy/shared/text';
import { type ReactNode, type RefObject, useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { Panda, type PandaPose } from '@/components/deputy/panda.tsx';
import { type AtsMoment, ScoreRing } from '@/components/public/ats-deputy.tsx';
import { AgentLog } from '@/components/public/tool-page.tsx';
import { Button } from '@/components/ui/button.tsx';
import { copy } from '@/copy/index.ts';
import type { AtsReport } from '@/lib/ats-check.ts';
import type { Finding } from '@/lib/ats-desk.ts';
import { drawFirstPage, type ReadResume } from '@/lib/ats-file.ts';
import { markKeywords } from '@/lib/ats-keywords.ts';
import { sectionsOf } from '@/lib/ats-view.ts';
import { cn } from '@/lib/utils.ts';

const page = copy.atsPage;
const text = page.desk;

export type DeskResume = ReadResume & { name: string; pdf: boolean; bytes?: Uint8Array };

/** How fast he works through his steps: a check is a dozen of them. */
export const ATS_STEP_MS = 380;

const PIN =
  'grid size-6 shrink-0 place-items-center rounded-full bg-orange text-read-xs font-bold text-night';

/** The résumé on his desk: the text an ATS gets, his marks on it, and the file itself beside it. */
function Sheet({
  resume,
  scanning,
  matched,
  findings,
  chosen,
  sheet,
  view,
  setView,
}: {
  resume: DeskResume;
  scanning: boolean;
  matched: readonly JobKeyword[];
  findings: readonly Finding[];
  chosen: string | null;
  sheet: RefObject<HTMLElement | null>;
  view: 'text' | 'file';
  setView: (view: 'text' | 'file') => void;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [failed, setFailed] = useState(false);
  const canDraw = resume.pdf && resume.bytes !== undefined;
  useEffect(() => {
    if (view !== 'file' || !resume.bytes || !canvas.current) return;
    let live = true;
    void drawFirstPage(resume.bytes, canvas.current, 900).then((ok) => {
      if (live) setFailed(!ok);
    });
    return () => {
      live = false;
    };
  }, [view, resume]);
  const terms = matched.map((k) => k.term);
  const lines = resume.text.split('\n');
  const isHeading = (line: string) => {
    const { contact: _contact, ...sections } = sectionsOf(line);
    return Object.values(sections).some((s) => s !== 'missing');
  };
  return (
    <div className="grid min-w-0 content-start gap-3">
      <div className="flex min-h-10 flex-wrap items-center justify-between gap-2">
        <span className="text-sm font-[680]">{text.sheet}</span>
        {canDraw && !scanning && (
          <div className="flex rounded-full bg-ink/6 p-1">
            {(['text', 'file'] as const).map((name) => (
              <button
                key={name}
                type="button"
                aria-pressed={view === name}
                onClick={() => setView(name)}
                className={cn(
                  'min-h-9 cursor-pointer rounded-full px-3 text-xs font-[650] outline-none focus-visible:outline-2 focus-visible:outline-ring',
                  view === name ? 'bg-white text-ink shadow-control' : 'text-muted-foreground',
                )}
              >
                {text.views[name]}
              </button>
            ))}
          </div>
        )}
      </div>
      <div className="relative overflow-hidden rounded-[18px] border border-line-soft bg-white shadow-panel">
        {scanning && (
          <span
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 z-10 border-b-2 border-green bg-linear-to-b from-transparent from-75% to-green-wash motion-safe:animate-ats-beam motion-reduce:hidden"
          />
        )}
        {view === 'file' && canDraw ? (
          failed ? (
            <p className="m-0 p-6 text-sm text-muted-foreground">{page.previewFailed}</p>
          ) : (
            <canvas ref={canvas} aria-label={page.original} className="block h-auto w-full" />
          )
        ) : (
          <section
            ref={sheet}
            aria-label={page.parsed}
            // biome-ignore lint/a11y/noNoninteractiveTabindex: a scrolling region must take focus.
            tabIndex={0}
            className="relative max-h-[22rem] overflow-auto px-5 py-6 text-sm leading-relaxed outline-none focus-visible:outline-2 focus-visible:outline-ring sm:px-7 lg:max-h-[42rem]"
          >
            {lines.map((line, i) => {
              const pins = findings.flatMap((f, n) => (f.line === i ? [{ f, n }] : []));
              const heading = i > 0 && isHeading(line);
              return (
                <div
                  // biome-ignore lint/suspicious/noArrayIndexKey: the text's lines, in order, never move.
                  key={i}
                  data-line={i}
                  className={cn(
                    'flex items-start gap-2 rounded-md break-words transition-colors duration-300',
                    i === 0 && 'font-display text-2xl',
                    heading &&
                      'mt-4 mb-1 border-b border-line-soft text-xs font-bold tracking-wide',
                    pins.length > 0 && '-mx-2 my-0.5 bg-orange-soft/45 px-2 py-0.5',
                    pins.some(({ f }) => f.id === chosen) &&
                      'bg-orange-soft outline-2 outline-orange',
                  )}
                >
                  <span className="min-w-0 flex-1">
                    {markKeywords(line, terms).map((part) =>
                      part.hit ? (
                        <mark
                          key={part.at}
                          className="rounded bg-green-soft px-0.5 font-[620] text-ink"
                        >
                          {part.text}
                        </mark>
                      ) : (
                        part.text
                      ),
                    )}
                    {!line && ' '}
                  </span>
                  {pins.map(({ f, n }) => (
                    <span key={f.id} className={PIN}>
                      <span className="sr-only">{text.finding} </span>
                      {n + 1}
                    </span>
                  ))}
                </div>
              );
            })}
          </section>
        )}
      </div>
      {!scanning && view === 'text' && (
        <ul className="m-0 flex list-none flex-wrap gap-x-4 gap-y-1 p-0 text-xs text-muted-foreground">
          {terms.length > 0 && (
            <li className="flex items-center gap-1.5">
              <span aria-hidden="true" className="h-3 w-5 rounded bg-green-soft" />
              {text.legendMatch}
            </li>
          )}
          <li className="flex items-center gap-1.5">
            <span aria-hidden="true" className="size-3 rounded-full bg-orange" />
            {text.legendFix}
          </li>
        </ul>
      )}
    </div>
  );
}

/** Something the deputy says: beside his column, one after the other. */
function Says({ delay = 0, children }: { delay?: number; children: ReactNode }) {
  return (
    <div
      className="motion-safe:animate-[fade-in_400ms_ease_both] rounded-[20px] rounded-tl-[6px] border border-line-soft bg-white p-4 shadow-[0_8px_24px_rgba(55,48,36,0.06)] sm:p-5"
      style={{ animationDelay: `${delay}ms` }}
    >
      {children}
    </div>
  );
}

/** What each finding says: what is wrong, and what to do. */
export function findingWords(
  finding: Finding,
  fixWords: (fix: Extract<Finding, { kind: 'fix' }>['fix']) => [string, string, string],
): [string, string] {
  if (finding.kind === 'fix') {
    const [what, , how] = fixWords(finding.fix);
    return finding.fix.kind === 'layout' && finding.fix.row in text.layout
      ? [text.layout[finding.fix.row as keyof typeof text.layout], how]
      : [what, how];
  }
  if (finding.kind === 'oddDate')
    return [fill(text.oddDate[0], { line: finding.example }), text.oddDate[1]];
  if (finding.kind === 'dates')
    return [fill(text.dates[0], { role: finding.example }), text.dates[1]];
  const [what, how] = text.writing[finding.check];
  return [fill(what, { example: finding.example }), how];
}

export interface PlanStep {
  id: string;
  what: string;
  how: string;
  points?: number;
}

/**
 * #1290: the check as the deputy's own work. The résumé lies on his desk; beside it he says what
 * he does, what he found (each shown on the résumé), and asks about each keyword he couldn't find.
 * Every answer changes the plan under it. Fixed rules in the browser: no AI, nothing sent.
 */
export function AtsDesk({
  resume,
  report,
  steps,
  still,
  moment,
  score,
  withJob,
  details,
  findings,
  words,
  asked,
  have,
  declined,
  onAnswer,
  preview = false,
}: {
  resume: DeskResume;
  /** Null while he reads. */
  report: AtsReport | null;
  steps: readonly string[];
  still: boolean;
  moment: AtsMoment;
  score: number;
  withJob: boolean;
  /** The score's parts and how it works. */
  details: ReactNode;
  findings: readonly Finding[];
  words: (finding: Finding) => [string, string];
  /** The keywords he asks about, in order. */
  asked: readonly JobKeyword[];
  have: ReadonlySet<string>;
  declined: ReadonlySet<string>;
  onAnswer: (term: string, answer: 'have' | 'dont' | 'undo') => void;
  /** A picture of the desk: no heading of its own on the page. */
  preview?: boolean;
}) {
  const [chosen, setChosen] = useState<string | null>(null);
  const [skipped, setSkipped] = useState(false);
  const [view, setView] = useState<'text' | 'file'>('text');
  const sheet = useRef<HTMLElement>(null);
  const question = useRef<HTMLParagraphElement>(null);
  const answered = asked.filter((k) => have.has(k.term) || declined.has(k.term));
  const open = asked.find((k) => !answered.includes(k));
  const next = skipped ? undefined : open;
  const band = moment === 'good' ? 'good' : moment === 'mid' ? 'mid' : 'low';
  const pose: PandaPose = !report ? 'search' : band === 'good' ? 'magic' : 'pending';
  const show = (finding: Finding) => {
    // The marks are on the text: from "Your file", back to it first.
    flushSync(() => {
      setView('text');
      setChosen(finding.id);
    });
    const box = sheet.current;
    const line = box?.querySelector<HTMLElement>(`[data-line="${finding.line}"]`);
    if (!box || !line) return;
    box.scrollTo?.({ top: line.offsetTop - 90, behavior: still ? 'auto' : 'smooth' });
    box.scrollIntoView?.({ block: 'nearest', behavior: still ? 'auto' : 'smooth' });
  };
  const answer = (term: string, to: 'have' | 'dont') => {
    onAnswer(term, to);
    // The button is gone with its question: the focus goes to the next one.
    requestAnimationFrame(() => question.current?.focus({ preventScroll: true }));
  };
  const total = report ? report.matched.length + report.missing.length : 0;
  return (
    <div className="grid gap-6 rounded-[28px] border border-line-soft bg-linear-to-br from-green-wash via-paper-deep to-blue-soft/50 p-4 shadow-panel sm:p-7 lg:grid-cols-[minmax(0,0.92fr)_minmax(0,1fr)] lg:gap-8">
      <div
        className={cn('min-w-0 max-lg:order-2', !preview && 'lg:sticky lg:top-28 lg:self-start')}
      >
        <Sheet
          resume={resume}
          scanning={!report}
          matched={withJob && report ? report.matched : []}
          findings={findings}
          chosen={chosen}
          sheet={sheet}
          view={view}
          setView={setView}
        />
      </div>
      <div className="grid min-w-0 content-start gap-3">
        <div className="flex items-center gap-3">
          <div className="grid size-20 shrink-0 place-items-end overflow-hidden rounded-full bg-white shadow-control">
            <Panda className="w-full" pose={pose} alive />
          </div>
          <div className="grid gap-0.5">
            <h2
              id={preview ? undefined : 'ats-result'}
              tabIndex={-1}
              className="m-0 scroll-mt-36 text-xl font-[680] outline-none"
            >
              {report ? text.title : text.working}
            </h2>
            <p className="m-0 flex items-center gap-2 text-sm text-muted-foreground">
              <span
                aria-hidden="true"
                className={cn(
                  'size-2 rounded-full bg-green',
                  !report && 'motion-safe:animate-pulse',
                )}
              />
              {report ? text.done : text.busy}
            </p>
          </div>
        </div>

        {report ? (
          <details className="rounded-[18px] border border-line-soft bg-white/70 px-4">
            <summary className="min-h-11 cursor-pointer content-center text-sm font-[620]">
              {fill(text.stepsDone, { count: String(steps.length) })}
            </summary>
            <ol className="m-0 grid list-none gap-1.5 p-0 pb-4 font-mono text-read-sm">
              {steps.map((step) => (
                <li key={step}>
                  <span aria-hidden="true" className="me-2 text-green-ink">
                    ✓
                  </span>
                  {step}
                </li>
              ))}
            </ol>
          </details>
        ) : (
          <AgentLog label={page.log.label} lines={steps} still={still} every={ATS_STEP_MS} />
        )}

        {report && (
          <>
            <Says>
              <div className="grid items-center gap-4 sm:grid-cols-[auto_1fr]">
                <ScoreRing score={score} label={page.score} />
                <div className="grid gap-2">
                  <p className="m-0 text-xl leading-snug font-[650]">
                    {(withJob ? text.verdictJob : text.verdict)[band]}
                  </p>
                  <p className="m-0 text-sm text-muted-foreground">
                    {withJob
                      ? fill(text.matched, {
                          matched: String(report.matched.length),
                          total: String(total),
                        })
                      : report.resumeOnly
                        ? text.noJob
                        : page.noKeywords}
                  </p>
                </div>
              </div>
              <div className="mt-4 border-t border-line-soft pt-4">{details}</div>
            </Says>

            {findings.length > 0 && (
              <Says delay={still ? 0 : 500}>
                <h3 className="m-0 text-base font-[680]">{text.found}</h3>
                <ol className="m-0 mt-3 grid list-none gap-3 p-0">
                  {findings.map((finding, i) => {
                    const [what, how] = words(finding);
                    return (
                      <li key={finding.id} className="flex items-start gap-3 text-sm">
                        <span aria-hidden="true" className={PIN}>
                          {i + 1}
                        </span>
                        <span className="grid min-w-0 flex-1 gap-0.5">
                          <span className="font-[650] break-words">{what}</span>
                          <span className="text-muted-foreground">{how}</span>
                        </span>
                        {finding.line !== null && (
                          <button
                            type="button"
                            aria-label={fill(text.showLabel, { number: String(i + 1) })}
                            onClick={() => show(finding)}
                            className="min-h-11 shrink-0 cursor-pointer rounded-full px-2 text-xs font-[680] text-green-ink underline underline-offset-4 outline-none focus-visible:outline-2 focus-visible:outline-ring"
                          >
                            {text.show}
                          </button>
                        )}
                      </li>
                    );
                  })}
                </ol>
              </Says>
            )}

            {asked.length > 0 && (
              <Says delay={still ? 0 : 1000}>
                {answered.length > 0 && (
                  <ul className="m-0 mb-4 flex list-none flex-wrap gap-2 p-0">
                    {answered.map((k) => {
                      const yes = have.has(k.term);
                      return (
                        <li key={k.term}>
                          <button
                            type="button"
                            aria-label={fill(text.undoLabel, {
                              term: k.term,
                              answer: yes ? text.yes : text.no,
                            })}
                            onClick={() => {
                              onAnswer(k.term, 'undo');
                              setSkipped(false);
                            }}
                            className={cn(
                              'inline-flex min-h-9 cursor-pointer items-center gap-1.5 rounded-full border px-3 text-xs font-[650] outline-none focus-visible:outline-2 focus-visible:outline-ring',
                              yes
                                ? 'border-green-line bg-green-wash text-green-ink'
                                : 'border-line-soft bg-ink/5 text-muted-foreground',
                            )}
                          >
                            <span aria-hidden="true">{yes ? '✓' : '–'}</span>
                            {k.term}
                            <span aria-hidden="true">↺</span>
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                )}
                {next ? (
                  <div className="grid gap-3">
                    <p ref={question} tabIndex={-1} className="m-0 text-lg font-[620] outline-none">
                      {fill(text.ask, { term: next.term })}
                    </p>
                    <div className="flex flex-wrap items-center gap-2">
                      <Button type="button" onClick={() => answer(next.term, 'have')}>
                        {text.yes}
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        onClick={() => answer(next.term, 'dont')}
                      >
                        {text.no}
                      </Button>
                      <button
                        type="button"
                        onClick={() => setSkipped(true)}
                        className="min-h-11 cursor-pointer px-2 text-sm text-muted-foreground underline underline-offset-4 outline-none focus-visible:outline-2 focus-visible:outline-ring"
                      >
                        {text.skip}
                      </button>
                      <span className="ms-auto text-xs text-muted-foreground tabular-nums">
                        {fill(text.progress, {
                          n: String(answered.length + 1),
                          total: String(asked.length),
                        })}
                      </span>
                    </div>
                  </div>
                ) : (
                  <p ref={question} tabIndex={-1} className="m-0 font-[620] outline-none">
                    {text.allAsked}
                  </p>
                )}
              </Says>
            )}
          </>
        )}
      </div>
    </div>
  );
}

/** The plan he builds as they answer: each step to tick off, and the score it would give. */
export function AtsPlan({
  score,
  after,
  steps,
  empty,
  actions,
}: {
  score: number;
  after: number;
  steps: readonly PlanStep[];
  /** What it says with no step in it. */
  empty: string;
  actions: ReactNode;
}) {
  const [done, setDone] = useState<ReadonlySet<string>>(new Set());
  const [copied, setCopied] = useState(false);
  const tick = (id: string) => {
    const next = new Set(done);
    if (!next.delete(id)) next.add(id);
    setDone(next);
  };
  const copyPlan = async () => {
    const plan = steps.map((s) => `- ${s.what} ${s.how}`).join('\n');
    try {
      await navigator.clipboard.writeText(`${text.planTitle}\n${plan}`);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };
  return (
    <section
      aria-labelledby="ats-plan"
      className="grid gap-6 rounded-[28px] border border-line-soft bg-white/95 p-5 shadow-panel sm:p-8"
    >
      <div className="flex flex-wrap items-end justify-between gap-5">
        <div className="grid gap-1">
          <h3 id="ats-plan" className="m-0 font-display text-3xl font-normal">
            {text.planTitle}
          </h3>
          <p className="m-0 text-muted-foreground">{steps.length > 0 ? text.planLine : empty}</p>
        </div>
        {after > score && (
          <p className="m-0 flex items-center gap-4" aria-live="polite">
            <span className="grid text-center">
              <span className="text-xs text-muted-foreground">{text.now}</span>
              <span className="font-display text-3xl text-muted-foreground">{score}</span>
            </span>
            <span aria-hidden="true" className="text-2xl">
              →
            </span>
            <span className="grid text-center">
              <span className="text-xs text-muted-foreground">{text.after}</span>
              <span
                key={after}
                className="motion-safe:animate-fade-in font-display text-5xl leading-none text-green-ink"
              >
                {after}
              </span>
            </span>
          </p>
        )}
      </div>
      {steps.length > 0 && (
        <ul className="m-0 grid list-none gap-2 p-0 md:grid-cols-2">
          {steps.map((step) => (
            <li key={step.id} className="motion-safe:animate-fade-in">
              <label className="flex h-full min-h-14 cursor-pointer items-start gap-3 rounded-[16px] border border-line-soft bg-green-wash p-4 text-sm has-focus-visible:outline-2 has-focus-visible:outline-ring">
                <input
                  type="checkbox"
                  checked={done.has(step.id)}
                  onChange={() => tick(step.id)}
                  className="mt-0.5 size-5 shrink-0 cursor-pointer accent-green outline-none"
                />
                <span
                  className={cn(
                    'grid min-w-0 flex-1 gap-0.5',
                    done.has(step.id) && 'line-through decoration-ink/50',
                  )}
                >
                  <span className="font-[650] break-words">{step.what}</span>
                  <span className="text-muted-foreground">{step.how}</span>
                </span>
                {step.points !== undefined && step.points > 0 && (
                  <span className="shrink-0 rounded-full border border-green-line bg-white px-2 py-0.5 text-xs font-bold text-green-ink">
                    {fill(page.points, { points: String(step.points) })}
                  </span>
                )}
              </label>
            </li>
          ))}
        </ul>
      )}
      <div className="flex flex-wrap items-center gap-3">
        {actions}
        {steps.length > 0 && (
          <button
            type="button"
            onClick={() => void copyPlan()}
            className="min-h-11 cursor-pointer px-2 text-sm font-[650] underline underline-offset-4 outline-none focus-visible:outline-2 focus-visible:outline-ring"
          >
            {copied ? text.copied : text.copyPlan}
          </button>
        )}
      </div>
    </section>
  );
}

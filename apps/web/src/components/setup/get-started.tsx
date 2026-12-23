import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { Panda, type PandaPose } from '@/components/deputy/panda.tsx';
import type { GivenRoles } from '@/components/profile/roles-form.tsx';
import { HELP_PATH } from '@/components/public/public-paths.ts';
import { Button } from '@/components/ui/button.tsx';
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet.tsx';
import { copy, fill } from '@/copy/index.ts';
import { isUnusable, startingDocument, useDocuments } from '@/lib/api/documents.ts';
import type { Profile } from '@/lib/api/profile.ts';
import { type ResumeSuggestions, useResumeSuggestions } from '@/lib/api/resume-suggestions.ts';
import type { Country } from '@/lib/home-country.ts';
import { forgetAnswers } from '@/lib/set-up-answers.ts';
import { SET_UP_HELP_EVENT } from '@/lib/set-up-help.ts';
import { cn } from '@/lib/utils.ts';
import { keepAnswers, NO_ANSWERS, type SetUpAnswers, storedAnswers } from './answers.ts';
import { TermsTick } from './flow-fields.tsx';
import { type Started, StepRead, StepReading } from './step-read.tsx';
import { type ResumeMood, StepResume } from './step-resume.tsx';
import { useSaveSetUp } from './use-save-set-up.ts';

/** The set-up's two screens (#852): the résumé with the terms, then what was read in it. */
const STEPS = ['resume', 'read'] as const;
type Step = (typeof STEPS)[number];

/**
 * A new account's set-up (#408, #852), right after creating it on managed login: two screens in
 * one card beside the deputy. The résumé (`StepResume`; it can be added later) with the terms;
 * then the job titles, the level and the country read in it, to confirm or change (`StepRead`).
 * Show me jobs saves everything (`useSaveSetUp`) and `onDone` opens the app.
 *
 * The answers are kept in this tab until then. A set-up opened again (a reload, or one begun when
 * it had six screens) goes on from the second screen once the terms are agreed and the résumé is
 * read, else from the first; what was answered before is shown or saved, never lost.
 */
export function GetStarted({
  profile,
  account,
  onDone,
}: {
  profile: Profile;
  /** Whose set-up it is (their sign-in email): the answers kept in this tab are theirs alone. */
  account: string;
  onDone: () => void;
}) {
  // While the set-up is on screen, the page doesn't bounce or pull to refresh (base.css).
  useEffect(() => {
    document.documentElement.dataset.settingUp = '';
    return () => {
      delete document.documentElement.dataset.settingUp;
    };
  }, []);
  const text = copy.getStarted;
  const [answers, setAnswers] = useState<SetUpAnswers>(() => storedAnswers(account) ?? NO_ANSWERS);
  const documents = useDocuments();
  const resume = documents.data && startingDocument(documents.data);
  const hasResume = documents.data === undefined || Boolean(resume && !isUnusable(resume));
  // Null while it isn't known yet: only for terms agreed before, until the résumés are read.
  const [opened, setOpened] = useState<Step | null>(() =>
    answers.agreedAt === undefined ? 'resume' : null,
  );
  if (opened === null && !(documents.isPending && !documents.isPaused)) {
    setOpened(resume?.status === 'ready' ? 'read' : 'resume');
  }
  const step = opened ?? 'resume';
  const at = STEPS.indexOf(step);
  const [mood, setMood] = useState<ResumeMood>('idle');
  const [termsMissing, setTermsMissing] = useState(false);
  // The deputy looks straight ahead, and towards the card while the person picks; back after 2.5s.
  const [watching, setWatching] = useState(false);
  const lookAway = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(lookAway.current), []);
  // With a mouse or pen, his eyes follow the pointer, up, down and sideways (eased by the panda).
  const deputy = useRef<HTMLDivElement>(null);
  const [gaze, setGaze] = useState<[number, number] | undefined>(undefined);
  useEffect(() => {
    let frame = 0;
    const onMove = (event: PointerEvent) => {
      if (event.pointerType === 'touch') return;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const box = deputy.current?.getBoundingClientRect();
        if (!box || box.width === 0) return;
        // From his eyes, about a third of the way down the art.
        const dx = event.clientX - (box.left + box.width / 2);
        const dy = event.clientY - (box.top + box.height * 0.32);
        const reach = Math.max(1, Math.hypot(dx, dy));
        const pull = Math.min(1, reach / 240);
        // Mirrored art: a pointer on the screen's left is +x for him.
        setGaze([(-dx / reach) * 12 * pull, (dy / reach) * 7 * pull]);
      });
    };
    const onLeave = () => setGaze(undefined);
    window.addEventListener('pointermove', onMove);
    document.documentElement.addEventListener('pointerleave', onLeave);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('pointermove', onMove);
      document.documentElement.removeEventListener('pointerleave', onLeave);
    };
  }, []);
  const update = (change: Partial<SetUpAnswers>) => {
    setWatching(true);
    window.clearTimeout(lookAway.current);
    lookAway.current = window.setTimeout(() => setWatching(false), 2500);
    const next = { ...answers, ...change };
    setAnswers(next);
    keepAnswers(account, next);
  };

  // What the résumé says, asked for once the terms are agreed; the second screen starts from it.
  const read = useResumeSuggestions({ enabled: step === 'read' && hasResume });
  const [started, setStarted] = useState<Started | undefined>(undefined);
  if (step === 'read' && !started) {
    if (!hasResume) setStarted({ kind: 'skipped' });
    else if (read.data?.status === 'ready') setStarted({ kind: 'read', found: read.data });
    else if (read.data?.status === 'none' || read.isError) setStarted({ kind: 'unread' });
  }
  // The job titles changed on the second screen, for coming Back to it: only what was done here,
  // never the kept answers, which can be older than what is saved (#694).
  const [given, setGiven] = useState<GivenRoles | undefined>(undefined);

  // Each new screen starts at the top, with the focus on its title for screen readers.
  const title = useRef<HTMLHeadingElement>(null);
  const screen = opened === null ? 'opening' : step === 'read' && !started ? 'reading' : step;
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs again for each new screen.
  useEffect(() => {
    window.scrollTo({ top: 0 });
    title.current?.focus();
  }, [screen]);

  const queries = useQueryClient();
  const resumeGiven = useRef<string | undefined>(undefined);
  const next = () => {
    // The terms are agreed on the first screen, with a résumé or without.
    if (answers.agreedAt === undefined) {
      setTermsMissing(true);
      document.getElementById('get-started-terms')?.focus();
      return;
    }
    // #547: with another résumé, what the one before it said is dropped; and what couldn't be
    // read before is asked for again.
    if (resume?.documentId !== resumeGiven.current || read.data?.status !== 'ready') {
      void queries.resetQueries({ queryKey: ['resume-suggestions'] });
    }
    resumeGiven.current = resume?.documentId;
    setStarted(undefined);
    setFailed(false);
    setOpened('read');
  };

  const save = useSaveSetUp();
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const finish = async (all: SetUpAnswers & { country: Country }) => {
    setFailed(false);
    setSaving(true);
    try {
      // What is read by now, also when they didn't wait for it.
      await save(all, queries.getQueryData<ResumeSuggestions>(['resume-suggestions']));
    } catch {
      setSaving(false);
      setFailed(true);
      return;
    }
    forgetAnswers();
    onDone();
  };

  const [helping, setHelping] = useState(false);
  useEffect(() => {
    const open = () => setHelping(true);
    window.addEventListener(SET_UP_HELP_EVENT, open);
    return () => window.removeEventListener(SET_UP_HELP_EVENT, open);
  }, []);

  const deputySays = text.deputy;
  const speech =
    screen === 'reading'
      ? deputySays.reading
      : screen === 'read'
        ? started?.kind === 'read'
          ? deputySays.read
          : deputySays.ask
        : mood === 'working'
          ? deputySays.resumeWorking
          : mood === 'ready'
            ? deputySays.resumeReady
            : deputySays.resume;
  const pose: PandaPose =
    screen === 'reading' || (step === 'resume' && mood === 'working')
      ? 'pending'
      : step === 'read'
        ? 'search'
        : 'apply';

  if (opened === null) {
    return (
      <p role="status" className="m-0 text-sm font-semibold text-muted-foreground">
        {copy.setUp.resume.loading}
      </p>
    );
  }
  return (
    <section
      aria-labelledby="get-started-title"
      className="grid grid-cols-[minmax(0,1fr)] gap-3 lg:grid-cols-[minmax(0,40rem)_minmax(0,1fr)] lg:items-start lg:gap-16"
    >
      {/* On phones and tablets the deputy sits small beside his words, above the card. */}
      <div
        aria-hidden="true"
        className="flex items-center gap-3 lg:hidden [@media(max-height:780px)]:hidden"
      >
        <Panda pose={pose} className="w-14 shrink-0 -scale-x-100 sm:w-[84px]" />
        <p className="relative rounded-2xl border border-line-soft bg-white px-3.5 py-2 font-display text-base leading-snug text-pretty text-ink shadow-panel sm:px-4 sm:py-3 sm:text-lg">
          {speech}
        </p>
      </div>

      <div className="flex min-w-0 flex-col">
        <div className="grid gap-2 pt-3 sm:pt-7">
          <div className="flex items-center gap-3">
            {step === 'read' && (
              <button
                type="button"
                disabled={saving}
                onClick={() => setOpened('resume')}
                className="-ms-1 inline-flex min-h-11 items-center gap-1 rounded-md px-1 text-sm font-semibold text-ink hover:underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
              >
                <span aria-hidden="true">←</span>
                {text.back}
              </button>
            )}
            {/* Said as it changes: the one line that stays from screen to screen. */}
            <p role="status" className="m-0 text-sm font-semibold text-muted-foreground">
              {fill(text.step, { n: String(at + 1), total: String(STEPS.length) })}
            </p>
          </div>
          <div aria-hidden="true" className="flex gap-1.5">
            {STEPS.map((name, each) => (
              <span
                key={name}
                className={cn(
                  'h-1.5 flex-1 rounded-full transition-colors duration-500 motion-reduce:transition-none',
                  each <= at ? 'bg-green' : 'bg-line',
                )}
              />
            ))}
          </div>
        </div>

        <div
          key={screen}
          className="grid grid-cols-[minmax(0,1fr)] gap-4 pt-4 pb-4 motion-safe:animate-fade-in sm:gap-5 sm:pt-6 sm:pb-7 [@media(min-width:1024px)_and_(max-height:780px)]:gap-3 [@media(min-width:1024px)_and_(max-height:780px)]:pt-3 [@media(min-width:1024px)_and_(max-height:780px)]:pb-3"
        >
          {screen === 'resume' && (
            <StepResume
              flow={{ titleRef: title, onLater: next }}
              onDone={next}
              beforeFooter={
                <TermsTick
                  agreed={answers.agreedAt !== undefined}
                  invalid={termsMissing}
                  onChange={(on) => {
                    update({ agreedAt: on ? new Date().toISOString() : undefined });
                    setTermsMissing(false);
                  }}
                />
              }
              onBack={() => {}}
              onMood={setMood}
            />
          )}
          {screen === 'reading' && (
            <StepReading titleRef={title} onDontWait={() => setStarted({ kind: 'waiting' })} />
          )}
          {screen === 'read' && started && (
            <StepRead
              titleRef={title}
              profile={profile}
              answers={answers}
              started={started}
              given={given}
              saving={saving}
              failed={failed}
              onAnswer={update}
              onTitles={(titles, seen) => {
                setGiven({ titles, seen });
                update({ roles: titles });
              }}
              onDone={(all) => void finish(all)}
              onBack={() => setOpened('resume')}
            />
          )}
        </div>
      </div>

      {/* Beside the card from laptops up: the deputy, saying why he asks. */}
      <div
        aria-hidden="true"
        className={cn(
          'hidden flex-col items-center gap-2 lg:flex',
          // The second screen may scroll; the deputy stays in view beside it.
          step === 'read' && 'lg:sticky lg:top-[calc(var(--header-height)+2.5rem)] lg:self-start',
        )}
      >
        {/* A fixed-height slot above him, so a longer line never moves the panda. */}
        <div className="flex min-h-[8.5rem] max-w-full items-end">
          <p
            key={speech}
            className="relative w-[18rem] max-w-full rounded-3xl border border-line-soft bg-white px-5 py-4 text-start font-display text-lg leading-snug text-balance text-ink shadow-panel motion-safe:animate-fade-in"
          >
            {speech}
            <span className="absolute -bottom-2 left-1/2 size-4 -translate-x-1/2 rotate-45 border-r border-b border-line-soft bg-white" />
          </p>
        </div>
        {/* Smaller on short screens, so the page never scrolls (a laptop window). */}
        <div ref={deputy} className="w-[min(100%,20rem,calc(100dvh-26rem))]">
          <Panda
            pose={pose}
            alive
            className="w-full -scale-x-100"
            // The pointer when there is one; else at the card (+x is the screen's left) while
            // the person picks, and straight ahead otherwise.
            look={gaze ?? (watching ? [12, 2] : [0, 0])}
          />
        </div>
      </div>
      <StepHelp step={step} open={helping} onOpenChange={setHelping} />
    </section>
  );
}

/** The footer's Help during the set-up: what the question on screen is for. */
function StepHelp({
  step,
  open,
  onOpenChange,
}: {
  step: Step;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const text = copy.getStarted.help;
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent className="grid content-start gap-5 px-[18px] pt-[60px] pb-8 md:px-10 md:pt-16 md:pb-10">
        <SheetTitle className="m-0 font-display text-[clamp(1.75rem,7vw,2.25rem)] leading-none font-medium tracking-[-0.04em] text-balance">
          {text.title}
        </SheetTitle>
        <SheetDescription className="sr-only">{text.title}</SheetDescription>
        <dl className="m-0 grid gap-4">
          {text.steps[step].map((item) => (
            <div key={item.q} className="grid gap-1">
              <dt className="text-[0.9375rem] font-[650] text-ink">{item.q}</dt>
              <dd className="m-0 text-[0.9375rem] leading-normal text-muted-foreground">
                {item.a}
              </dd>
            </div>
          ))}
        </dl>
        <div className="flex flex-wrap items-center gap-3">
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            {text.close}
          </Button>
          <a
            href={HELP_PATH}
            target="_blank"
            rel="noopener"
            className="rounded-sm text-sm font-[650] text-ink underline underline-offset-4"
          >
            {text.more}
            <span className="sr-only"> {copy.footer.newTabHint}</span>
          </a>
        </div>
      </SheetContent>
    </Sheet>
  );
}

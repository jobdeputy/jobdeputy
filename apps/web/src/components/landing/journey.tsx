import { type CSSProperties, type ReactNode, useEffect, useRef, useState } from 'react';
import { Panda, type PandaPose } from '@/components/deputy/panda.tsx';
import { copy } from '@/copy/index.ts';
import { cn } from '@/lib/utils.ts';
import { AI_PROVIDER_LOGOS } from './brand-logos.ts';
import { LogoMark } from './logo-marquee.tsx';
import { SectionHeading } from './section-heading.tsx';

/** The brand tints the steps' labels take in turn. */
const TINTS = ['bg-green-soft', 'bg-blue-soft', 'bg-orange-soft'] as const;

/**
 * The numbered dots, solid in turn. Their numbers are large text (19px bold), so 3:1 is enough:
 * ink on green and orange, white on blue.
 */
const DOTS = ['bg-green text-ink', 'bg-blue text-white', 'bg-orange text-ink'] as const;

/** What the deputy holds at each step: magnifier, pencil, pencil, approval, hourglass, wand. */
const STEP_POSES: readonly PandaPose[] = ['search', 'setup', 'setup', 'apply', 'pending', 'magic'];

/** Each scene's soft panel, matching its step's colour. */
const SCENE_TINTS = ['bg-green-soft/50', 'bg-blue-soft/60', 'bg-orange-soft/50'] as const;

/**
 * The whole job, from search to interview: six steps on a timeline (down the centre, steps
 * alternating sides; on phones down the left). A green dot travels down the line as the page
 * scrolls, and each step slides in, its little scene playing, once the dot reaches it. Under
 * reduced motion every step shows at once, each scene in its finished state. The scenes are
 * decorative; each step's words are real text.
 */
export function Journey() {
  const { journey } = copy.landing;
  const line = useRef<HTMLOListElement>(null);
  const [progress, setProgress] = useState(0);
  const [reached, setReached] = useState(0);
  const [still, setStill] = useState(false);
  /** Whether he is walking (the page scrolled a moment ago), and which way he faces. */
  const [walking, setWalking] = useState(false);
  const [up, setUp] = useState(false);
  const lastFraction = useRef(0);
  const stopWalking = useRef<ReturnType<typeof setTimeout>>(undefined);

  useEffect(() => {
    const list = line.current;
    if (!list) return;
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) {
      setStill(true);
      setProgress(1);
      setReached(journey.steps.length);
      return;
    }
    let frame = 0;
    const measure = () => {
      frame = 0;
      const box = list.getBoundingClientRect();
      const middle = innerHeight * 0.55;
      const fraction = Math.min(1, Math.max(0, (middle - box.top) / box.height));
      setProgress(fraction);
      // Walking while the page moves; facing up when it scrolls back; settling once it stops.
      if (Math.abs(fraction - lastFraction.current) > 0.0005) {
        setUp(fraction < lastFraction.current);
        setWalking(true);
        clearTimeout(stopWalking.current);
        stopWalking.current = setTimeout(() => setWalking(false), 260);
      }
      lastFraction.current = fraction;
      // A step is reached once the middle of the screen passes its top; it stays reached.
      const steps = [...list.children].filter((child) => child.tagName === 'LI');
      const passed = steps.filter((step) => step.getBoundingClientRect().top < middle).length;
      setReached((current) => Math.max(current, passed));
    };
    const onScroll = () => {
      if (!frame) frame = requestAnimationFrame(measure);
    };
    measure();
    addEventListener('scroll', onScroll, { passive: true });
    addEventListener('resize', onScroll);
    return () => {
      clearTimeout(stopWalking.current);
      removeEventListener('scroll', onScroll);
      removeEventListener('resize', onScroll);
      cancelAnimationFrame(frame);
    };
  }, [journey.steps.length]);

  return (
    <section
      id="features"
      aria-labelledby="journey-title"
      className="isolate bg-paper-deep px-[21px] py-12 sm:py-16 sm:px-6"
    >
      {/* The footer's "How it works" link lands here too. */}
      <span id="how-it-works" className="block scroll-mt-24" />
      <SectionHeading
        id="journey-title"
        eyebrow={journey.eyebrow}
        title={journey.title}
        body={journey.body}
      />

      <ol
        ref={line}
        className="relative mx-auto mt-12 grid max-w-[1200px] gap-10 sm:mt-16 lg:gap-12"
      >
        {/* The line (centre from lg, left on smaller screens), and the dot travelling down it. */}
        <span
          aria-hidden="true"
          className="absolute top-0 bottom-0 left-[15px] w-0.5 rounded-full bg-line lg:left-1/2 lg:-translate-x-1/2"
        />
        <span
          aria-hidden="true"
          className="absolute top-0 left-[15px] w-0.5 rounded-full bg-green lg:left-1/2 lg:-translate-x-1/2"
          style={{ height: `${progress * 100}%` }}
        />
        {/* The deputy rides down the line as the page scrolls, holding the tool for his step. */}
        <span
          aria-hidden="true"
          className={cn(
            'pointer-events-none absolute left-[16px] z-10 -translate-x-1/2 -translate-y-1/2 lg:left-1/2',
            // He catches up with a short, soft delay rather than sticking to the scrollbar.
            !still && 'transition-[top] duration-500 ease-(--ease-settle)',
          )}
          style={{ top: `${progress * 100}%` }}
        >
          <span className="relative grid place-items-center rounded-full bg-paper-deep p-0.5">
            <span className={cn('block', walking && 'journey-walk', up && '-scale-x-100')}>
              <Panda
                pose={STEP_POSES[Math.max(0, reached - 1)] ?? 'search'}
                alive={!still && !walking}
                className="size-8 lg:size-12"
              />
            </span>
            {/* His shadow, squashing as he steps. */}
            <span
              className={cn(
                'absolute -bottom-0.5 h-1 w-3/5 rounded-full bg-ink/15 blur-[1px]',
                walking && 'journey-step-shadow',
              )}
            />
          </span>
        </span>

        {journey.steps.map((step, index) => {
          const on = index < reached;
          const left = index % 2 === 0;
          return (
            <li
              key={step.name}
              data-on={on || undefined}
              className="relative grid grid-cols-[32px_minmax(0,1fr)] gap-x-4 gap-y-3 lg:grid-cols-[minmax(0,1fr)_56px_minmax(0,1fr)] lg:gap-x-6"
            >
              {/* The numbered dot on the line. */}
              <span
                aria-hidden="true"
                className={cn(
                  'relative z-[5] row-span-2 grid size-8 place-items-center self-start rounded-full border-2 border-white text-[1.1875rem] leading-none font-bold shadow-sm lg:col-start-2 lg:row-span-1 lg:mx-auto lg:self-center',
                  DOTS[index % 3],
                )}
              >
                {index + 1}
              </span>

              <Scene
                index={index}
                on={on}
                still={still}
                className={cn(
                  'col-start-2 lg:row-start-1',
                  left ? 'lg:col-start-3' : 'lg:col-start-1',
                )}
              />

              <div
                className={cn(
                  'col-start-2 flex flex-col gap-2.5 rounded-3xl border border-line-soft bg-white p-5 shadow-[0_12px_40px_rgba(55,48,36,0.08)] sm:p-6 lg:row-start-1',
                  left ? 'lg:col-start-1' : 'lg:col-start-3',
                  !still && 'transition-[opacity,translate] duration-700 ease-(--ease-settle)',
                  on ? 'translate-y-0 opacity-100' : 'translate-y-6 opacity-0',
                )}
              >
                <p className="flex flex-wrap items-center gap-2 text-xs font-bold">
                  <span className={cn('rounded-full px-2.5 py-1 text-ink', TINTS[index % 3])}>
                    {step.label}
                  </span>
                  <span className="text-sm text-green-ink">{step.name}</span>
                  {'soon' in step && (
                    <span className="rounded-full bg-orange-soft px-2.5 py-1 text-danger-ink">
                      {step.soon}
                    </span>
                  )}
                </p>
                <h3 className="font-display text-[1.375rem] leading-tight tracking-[-0.02em] text-ink">
                  {step.title}
                </h3>
                <p className="text-[0.9375rem] leading-normal text-ink/70">{step.line}</p>
                <ul className="flex flex-wrap gap-1.5">
                  {step.chips.map((chip) => (
                    <li
                      key={chip}
                      className="flex items-center gap-1 rounded-full bg-paper px-2.5 py-1 text-xs font-semibold text-ink"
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

      <div className="mx-auto mt-14 flex max-w-[1100px] flex-wrap items-center justify-center gap-3.5">
        <p className="text-[0.9375rem] font-bold text-ink/70">{journey.ownKey}</p>
        <ul className="flex flex-wrap justify-center gap-3">
          {AI_PROVIDER_LOGOS.map((logo) => (
            <li
              key={logo.name}
              className="flex items-center gap-2 rounded-full border border-line-soft bg-white py-2 ps-3 pe-4 text-[0.9375rem] font-semibold"
            >
              <LogoMark logo={logo} className="size-[18px]" />
              {logo.name}
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

/** A step's little scene, in a soft panel; it plays (looping) once its step is reached. */
function Scene({
  index,
  on,
  still,
  className,
}: {
  index: number;
  on: boolean;
  still: boolean;
  className: string;
}) {
  const scenes = [FindScene, ResumeScene, LetterScene, FillScene, InboxScene, TrackScene];
  const Body = scenes[index] ?? FindScene;
  return (
    <div
      aria-hidden="true"
      data-play={(on && !still) || undefined}
      className={cn(
        'journey-scene relative grid h-[180px] place-items-center overflow-hidden rounded-3xl lg:h-auto lg:min-h-[220px]',
        SCENE_TINTS[index % 3],
        !still && 'transition-opacity duration-700',
        on ? 'opacity-100' : 'opacity-0',
        className,
      )}
    >
      <Body />
    </div>
  );
}

function Card({
  className,
  style,
  children,
}: {
  className?: string;
  style?: CSSProperties;
  children: ReactNode;
}) {
  return (
    <span
      style={style}
      className={cn(
        'rounded-xl border border-line-soft bg-white px-3 py-2 text-xs font-semibold text-ink shadow-sm',
        className,
      )}
    >
      {children}
    </span>
  );
}

/** 1. Three stacked job cards, the top one stamped "Top 3", and how many were read and kept. */
function FindScene() {
  const { scenes } = copy.landing.journey;
  return (
    <div className="grid w-[86%] max-w-[300px] gap-3">
      <span className="grid gap-2">
        {scenes.jobs.map((job, index) => (
          <Card
            key={job}
            className={cn(
              'flex items-center justify-between',
              index === 0 ? 'j-rise border-green-line' : 'text-ink/80',
            )}
          >
            {job}
            {index === 0 && (
              <span
                className="j-pop rounded-full bg-green-soft px-2 py-0.5 text-[0.6875rem] font-bold text-ink"
                style={{ animationDelay: '0.8s' }}
              >
                {scenes.top3}
              </span>
            )}
          </Card>
        ))}
      </span>
      <span className="justify-self-center rounded-full bg-white px-3 py-1 text-xs font-semibold text-ink shadow-sm tabular-nums">
        {scenes.counter}
      </span>
    </div>
  );
}

/** 2. A mini résumé with two highlighted lines, the keywords added, and the match ring at 87%. */
function ResumeScene() {
  const { scenes } = copy.landing.journey;
  return (
    <div className="flex items-center gap-5">
      <span className="grid w-32 gap-1.5 rounded-lg border border-line-soft bg-white p-3 shadow-sm">
        <span className="h-2 w-1/2 rounded-full bg-ink/30" />
        {[100, 85, 92].map((width) => (
          <span
            key={width}
            className="h-1.5 rounded-full bg-paper-deep"
            style={{ width: `${width}%` }}
          />
        ))}
        {[88, 70].map((width, index) => (
          <span
            key={width}
            className="j-write h-1.5 rounded-full bg-green"
            style={{ width: `${width}%`, animationDelay: `${0.3 + index * 0.4}s` }}
          />
        ))}
        <span className="mt-1 flex flex-wrap gap-1">
          {scenes.keywords.map((keyword, index) => (
            <span
              key={keyword}
              className="j-pop rounded-full bg-green-soft px-1.5 py-0.5 text-[0.625rem] font-bold text-ink"
              style={{ animationDelay: `${1.1 + index * 0.3}s` }}
            >
              {keyword}
            </span>
          ))}
        </span>
      </span>
      <span className="relative grid size-20 place-items-center">
        <svg aria-hidden="true" viewBox="0 0 40 40" className="absolute inset-0 -rotate-90">
          <circle cx="20" cy="20" r="16" className="fill-none stroke-white stroke-[4]" />
          <circle
            cx="20"
            cy="20"
            r="16"
            pathLength="100"
            strokeDasharray="100"
            className="j-ring fill-none stroke-green stroke-[4] [stroke-dashoffset:13] [stroke-linecap:round]"
          />
        </svg>
        <span className="grid text-center leading-none">
          <span className="font-display text-lg text-ink">{scenes.match}</span>
          <span className="text-[0.625rem] font-semibold text-ink/70">{scenes.matchLabel}</span>
        </span>
      </span>
    </div>
  );
}

/** 3. A letter: "Dear Acme team,", lines writing in one by one, then the signature. */
function LetterScene() {
  const { scenes } = copy.landing.journey;
  return (
    <span className="grid w-[72%] max-w-[240px] gap-2 rounded-lg border border-line-soft bg-white p-4 shadow-sm">
      <span className="font-display text-sm text-ink">{scenes.dear}</span>
      {[100, 94, 98, 80, 60].map((width, index) => (
        <span
          key={width}
          className="j-write h-1.5 rounded-full bg-ink/25"
          style={{ width: `${width}%`, animationDelay: `${index * 0.35}s` }}
        />
      ))}
      <span
        className="j-pop mt-1 font-display text-sm text-ink italic"
        style={{ animationDelay: '2s' }}
      >
        {scenes.signed}
      </span>
    </span>
  );
}

/** 4. A form with four labelled fields filled and ticked, the cursor on a dark Submit button. */
function FillScene() {
  const { scenes } = copy.landing.journey;
  return (
    <span className="grid w-[72%] max-w-[240px] gap-2 rounded-lg border border-line-soft bg-white p-4 shadow-sm">
      {scenes.fields.map((field, index) => (
        <span key={field} className="grid grid-cols-[4.5rem_1fr_auto] items-center gap-2">
          <span className="text-[0.6875rem] font-semibold text-ink">{field}</span>
          <span className="h-3 overflow-hidden rounded border border-line">
            <span
              className="j-write block h-full bg-green-soft"
              style={{ animationDelay: `${index * 0.3}s` }}
            />
          </span>
          <span
            className="j-pop text-xs font-bold text-green-ink"
            style={{ animationDelay: `${0.3 + index * 0.3}s` }}
          >
            ✓
          </span>
        </span>
      ))}
      <span className="relative mt-1 justify-self-end">
        <span className="j-press block rounded-full bg-ink px-3 py-1 text-[0.6875rem] font-bold text-paper">
          {scenes.submit}
        </span>
        <svg
          aria-hidden="true"
          viewBox="0 0 16 16"
          className="absolute -right-2 -bottom-3 size-4 fill-ink stroke-white"
        >
          <path d="M2 1l11 7-5 1-2 5Z" />
        </svg>
      </span>
    </span>
  );
}

/** 5. An inbox of three emails, the reply highlighted, and a follow-up chip. */
function InboxScene() {
  const { scenes } = copy.landing.journey;
  return (
    <span className="grid w-[80%] max-w-[260px] gap-2">
      <span className="grid overflow-hidden rounded-lg border border-line-soft bg-white shadow-sm">
        {scenes.emails.map((email, index) => (
          <span
            key={email.subject}
            className={cn(
              'flex items-center gap-2 border-line-soft px-3 py-2 text-[0.6875rem] not-first:border-t',
              index === 0 ? 'j-drop bg-blue-soft font-bold text-ink' : 'text-ink/80',
            )}
          >
            <span className="size-1.5 shrink-0 rounded-full bg-current" />
            <span className="w-12 shrink-0 truncate">{email.from}</span>
            <span className="truncate">{email.subject}</span>
          </span>
        ))}
      </span>
      <span
        className="j-pop justify-self-start rounded-full bg-orange-soft px-3 py-1 text-xs font-bold text-danger-ink"
        style={{ animationDelay: '1.2s' }}
      >
        {scenes.followUp}
      </span>
    </span>
  );
}

/** 6. A board with Applied → Shortlisted → Interview, one card in each, the last celebrated. */
function TrackScene() {
  const { scenes } = copy.landing.journey;
  return (
    <span className="grid w-[90%] max-w-[340px] grid-cols-3 gap-2">
      {scenes.stages.map((stage, index) => (
        <span key={stage} className="grid content-start gap-1.5 rounded-lg bg-white/70 p-1.5">
          <span className="text-center text-[0.625rem] font-bold text-ink">{stage}</span>
          <span
            className={cn(
              'relative rounded-md border border-line-soft bg-white px-1.5 py-2 text-[0.625rem] leading-tight font-semibold text-ink shadow-sm',
              index === 2 && 'j-rise',
            )}
          >
            {scenes.board[index]}
            {index === 2 && (
              <span
                className="j-pop absolute -top-1.5 -right-1.5 size-3 rounded-full bg-orange"
                style={{ animationDelay: '1s' }}
              />
            )}
          </span>
        </span>
      ))}
    </span>
  );
}

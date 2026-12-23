import { type CSSProperties, type ReactNode, useEffect, useRef, useState } from 'react';
import { copy } from '@/copy/index.ts';
import { cn } from '@/lib/utils.ts';
import { AI_PROVIDER_LOGOS } from './brand-logos.ts';
import { LogoMark } from './logo-marquee.tsx';
import { TourScreen, type TourScreenName } from './matches-demo.tsx';
import { SectionHeading } from './section-heading.tsx';

/** The brand tints the steps' labels take in turn. */
const TINTS = ['bg-green-soft', 'bg-blue-soft', 'bg-orange-soft'] as const;

/**
 * The numbered dots, solid in turn. Their numbers are large text (19px bold), so 3:1 is enough:
 * ink on green and orange, white on blue.
 */
const DOTS = ['bg-green text-ink', 'bg-blue text-white', 'bg-orange text-ink'] as const;

/** Each scene's soft panel, matching its step's colour. */
const SCENE_TINTS = ['bg-green-soft/50', 'bg-blue-soft/60', 'bg-orange-soft/50'] as const;

/**
 * The whole job, from search to interview: six blocks, three a row on desktops (two on tablets,
 * one on phones), each a step's little scene above its words. Each block slides in, its scene
 * playing, as the page scrolls to it. Under reduced motion every block shows at once, each scene
 * in its finished state. The scenes are decorative; each step's words are real text.
 */
export function Journey() {
  const { journey } = copy.landing;
  const grid = useRef<HTMLOListElement>(null);
  const [reached, setReached] = useState(0);
  const [still, setStill] = useState(false);

  useEffect(() => {
    const list = grid.current;
    if (!list) return;
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) {
      setStill(true);
      setReached(journey.steps.length);
      return;
    }
    let frame = 0;
    const measure = () => {
      frame = 0;
      // A block is reached once the lower part of the screen passes its top; it stays reached.
      const middle = innerHeight * 0.8;
      const passed = [...list.children].filter(
        (block) => block.getBoundingClientRect().top < middle,
      ).length;
      setReached((current) => Math.max(current, passed));
    };
    const onScroll = () => {
      if (!frame) frame = requestAnimationFrame(measure);
    };
    measure();
    addEventListener('scroll', onScroll, { passive: true });
    addEventListener('resize', onScroll);
    return () => {
      removeEventListener('scroll', onScroll);
      removeEventListener('resize', onScroll);
      cancelAnimationFrame(frame);
    };
  }, [journey.steps.length]);

  return (
    <section
      id="features"
      aria-labelledby="journey-title"
      className="isolate bg-paper px-[21px] py-6 sm:py-8 sm:px-6"
    >
      {/* The footer's "How it works" link lands here too. */}
      <span id="how-it-works" className="block scroll-mt-24" />
      <SectionHeading
        id="journey-title"
        eyebrow={journey.eyebrow}
        title={journey.title}
        body={journey.body}
      />

      {/* Six blocks: three a row on desktops, two on tablets, one on phones. */}
      <ol
        ref={grid}
        className="mx-auto mt-6 grid max-w-[1200px] gap-6 sm:mt-8 md:grid-cols-2 lg:grid-cols-3"
      >
        {journey.steps.map((step, index) => {
          const on = index < reached;
          return (
            <li
              key={step.name}
              data-on={on || undefined}
              className={cn(
                'flex flex-col overflow-hidden rounded-3xl border border-line-soft bg-white shadow-[0_12px_40px_rgba(55,48,36,0.08)]',
                !still && 'transition-[translate] duration-700 ease-(--ease-settle)',
                // Each block in a row a little after the one before it.
                !still && ['delay-0', 'delay-100', 'delay-200'][index % 3],
                // A rise only, never a fade: half see-through words fail axe's contrast check
                // while they fade (#778).
                on ? 'translate-y-0' : 'translate-y-6',
              )}
            >
              <Scene index={index} on={on} still={still} className="rounded-none" />
              <div className="flex flex-1 flex-col gap-2.5 p-5 sm:p-6">
                <p className="flex flex-wrap items-center gap-2 text-xs font-bold">
                  <span
                    aria-hidden="true"
                    className={cn(
                      'grid size-7 place-items-center rounded-full text-[1.1875rem] leading-none font-bold',
                      DOTS[index % 3],
                    )}
                  >
                    {index + 1}
                  </span>
                  <span className={cn('rounded-full px-2.5 py-1 text-ink', TINTS[index % 3])}>
                    {step.label}
                  </span>
                  <span className="text-sm text-green-ink">{step.name}</span>
                  {'soon' in step && (
                    <span className="rounded-full bg-orange-soft px-2.5 py-1 text-ink">
                      {step.soon}
                    </span>
                  )}
                </p>
                <h3 className="font-display text-[1.375rem] leading-tight tracking-[-0.02em] text-ink">
                  {step.title}
                </h3>
                <p className="text-[0.9375rem] leading-normal text-ink/70">{step.line}</p>
                <ul className="mt-auto flex flex-wrap gap-1.5 pt-1">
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

      <div className="mx-auto mt-6 flex max-w-[1100px] flex-wrap items-center justify-center gap-3.5">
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
  // #778: steps 1, 4, 5 and 6 show the app's own screens (the tour's), the rest their drawings.
  const screen = TOUR[index];
  return (
    <div
      aria-hidden="true"
      data-play={(on && !still) || undefined}
      className={cn(
        'journey-scene relative grid h-[200px] place-items-center overflow-hidden rounded-3xl',
        SCENE_TINTS[index % 3],
        className,
      )}
    >
      {screen ? <TourScreen name={screen} play={on || still} /> : <Body />}
    </div>
  );
}

const TOUR: readonly (TourScreenName | undefined)[] = [
  'fit',
  undefined,
  undefined,
  'applications',
  'email',
  'shortlisted',
];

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
        className="j-pop justify-self-start rounded-full bg-orange-soft px-3 py-1 text-xs font-bold text-ink"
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

import { useEffect, useRef } from 'react';
import { cn } from '@/lib/utils.ts';

/**
 * The landing under the hero as one flow (#778): one continuous cream with soft colour washes that
 * drift across the sections, no section backgrounds, an even gap between sections, and each rising
 * in as it reaches the screen. The hero's edge melts into it.
 */

/** The sections' wrapper. */
export const sectionsClass = cn(
  // One flow: no section backgrounds, the same gap between every section (the closing one keeps
  // its room above the footer), and each rises in as it reaches the screen.
  'relative isolate overflow-x-clip [&>section]:bg-transparent! [&>section:not(:last-child)]:py-8! sm:[&>section:not(:last-child)]:py-10! [&>section]:flow-rise',
  'bg-[linear-gradient(to_bottom,transparent,var(--color-paper)_6%,var(--color-paper)_44%,var(--color-paper-deep)_62%,var(--color-paper)_84%,var(--color-paper-deep))]',
);

/**
 * The hero's edge: no cut. Its colour fields spill down into the page (clipped only sideways) and
 * it sits on the page's own cream.
 */
export const heroEdgeClass =
  '[&>section]:overflow-x-clip! [&>section]:overflow-y-visible! [&>section]:bg-none!';

// A soft radial gradient, not a blurred shape: a blur filter on shapes this large was too heavy for
// Safari to draw while they drift (#778: the iPhone tests timed out on CI waiting for the page).
// Phones keep them still: drifting them behind every section was more than Safari on a phone
// could draw alongside the film and the demos (#778).
const WASH =
  'pointer-events-none absolute -z-10 max-sm:[animation:none]! sm:will-change-transform motion-reduce:animate-none! motion-reduce:[animation:none]!';

/** Flow's washes: where, which colour, which drift, its length and how far into it each starts. */
const FLOW_WASHES: readonly [string, string, string, number, number][] = [
  ['top-[1%] -right-[10%] h-[34rem] w-[44rem]', 'bg-orange-soft', 'wash-drift-a', 26, 0],
  ['top-[14%] -left-[14%] h-[38rem] w-[48rem]', 'bg-blue-soft', 'wash-drift-b', 32, 8],
  ['top-[30%] right-[18%] h-[26rem] w-[34rem]', 'bg-blue-soft', 'wash-drift-a', 24, 14],
  ['top-[38%] -right-[12%] h-[34rem] w-[40rem]', 'bg-green-soft', 'wash-drift-b', 28, 4],
  ['top-[56%] -left-[10%] h-[30rem] w-[40rem]', 'bg-orange-soft', 'wash-drift-a', 30, 18],
  ['top-[66%] left-[30%] h-[24rem] w-[32rem]', 'bg-green-soft', 'wash-drift-b', 22, 10],
  ['top-[76%] -right-[14%] h-[36rem] w-[46rem]', 'bg-blue-soft', 'wash-drift-a', 34, 6],
  ['top-[88%] -left-[12%] h-[30rem] w-[40rem]', 'bg-green-soft', 'wash-drift-b', 26, 12],
];

/** What sits behind the sections: the drifting colour washes. */
export function LookBackdrop() {
  const washes = useRef<HTMLDivElement>(null);
  // Only the washes on screen move: the rest wait, so a phone isn't animating the whole page.
  useEffect(() => {
    const layer = washes.current;
    if (!layer || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver((entries) => {
      for (const entry of entries)
        (entry.target as HTMLElement).style.animationPlayState = entry.isIntersecting
          ? 'running'
          : 'paused';
    });
    for (const wash of layer.children) observer.observe(wash);
    return () => observer.disconnect();
  }, []);
  return (
    <>
      {/* The washes, kept off the seam under the hero: they fade in below it. */}
      <div
        ref={washes}
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 -z-10 [mask-image:linear-gradient(to_bottom,transparent_0,transparent_3%,black_14%)]"
      >
        {FLOW_WASHES.map(([place, colour, drift, seconds, delay], index) => (
          <div
            key={place}
            aria-hidden="true"
            className={cn(
              WASH,
              place,
              // Phones: half the washes, so a slow phone isn't repainting the page.
              index % 2 === 1 && 'hidden sm:block',
            )}
            style={{
              background: `radial-gradient(closest-side, var(--color-${colour.slice(3)}), transparent)`,
              animation: `${drift} ${seconds}s ease-in-out ${-delay}s infinite, wash-breathe ${seconds * 0.6}s ease-in-out ${-delay}s infinite`,
            }}
          />
        ))}
      </div>
    </>
  );
}

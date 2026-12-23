import { useEffect, useRef, useState } from 'react';
import { Panda } from '@/components/deputy/panda.tsx';
import { cn } from '@/lib/utils.ts';

/**
 * The landing's sections as one journey: a dotted thread runs down the left of the sections, from
 * the first to the last; at each section's heading it passes a dot that fills as you scroll by, and
 * the deputy travels down it beside what you are reading. Laptops and up only (on narrower screens
 * the sections fill the width), and still under reduced motion (he sits at the first dot). It sits
 * inside the sections' wrapper (relative), first, so it measures its siblings.
 */
export function FlowThread() {
  const ref = useRef<HTMLDivElement>(null);
  const [dots, setDots] = useState<number[]>([]);
  const [height, setHeight] = useState(0);
  const [at, setAt] = useState(0);

  useEffect(() => {
    const thread = ref.current;
    const wrapper = thread?.parentElement;
    if (!thread || !wrapper) return;
    const measure = () => {
      const top = wrapper.getBoundingClientRect().top;
      const headings = [...wrapper.querySelectorAll(':scope > section h2')];
      setDots(headings.map((h) => h.getBoundingClientRect().top - top + 14));
      setHeight(wrapper.offsetHeight);
    };
    measure();
    const resize = new ResizeObserver(measure);
    resize.observe(wrapper);
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let frame = 0;
    const onScroll = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const top = wrapper.getBoundingClientRect().top;
        // Where the middle of the screen is, along the sections.
        setAt(still ? 0 : Math.max(0, window.innerHeight * 0.5 - top));
      });
    };
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      resize.disconnect();
      window.removeEventListener('scroll', onScroll);
      cancelAnimationFrame(frame);
    };
  }, []);

  const first = dots[0] ?? 0;
  const last = dots[dots.length - 1] ?? height;
  const guide = Math.min(Math.max(at, first), last);

  return (
    <div
      ref={ref}
      aria-hidden="true"
      className="pointer-events-none absolute inset-y-0 left-[max(16px,calc((100%-1280px)/2-40px))] z-10 hidden w-10 xl:block"
    >
      {/* The thread: dotted all the way, solid green as far as you have read. */}
      <span
        className="absolute left-1/2 w-0 -translate-x-1/2 border-l-2 border-dotted border-line"
        style={{ top: first, height: Math.max(0, last - first) }}
      />
      <span
        className="absolute left-1/2 w-0.5 -translate-x-1/2 rounded-full bg-green"
        style={{ top: first, height: Math.max(0, guide - first) }}
      />
      {dots.map((y) => (
        <span
          key={y}
          className={cn(
            'absolute left-1/2 size-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 transition-colors duration-300',
            guide >= y ? 'border-green bg-green' : 'border-line bg-paper',
          )}
          style={{ top: y }}
        />
      ))}
      {/* The deputy, walking down the thread. */}
      <span
        className="absolute left-1/2 w-12 -translate-x-1/2 -translate-y-1/2 transition-[top] duration-200 ease-out"
        style={{ top: guide }}
      >
        <span className="block motion-safe:animate-ats-bob">
          <Panda pose="search" alive />
        </span>
      </span>
    </div>
  );
}

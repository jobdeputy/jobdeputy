import { type ReactNode, useEffect, useRef, useState } from 'react';
import { cn } from '@/lib/utils.ts';
import type { BrandLogo } from './brand-logos.ts';

/** A brand's logo on a 24×24 box, in its own colour; decorative (its name is beside it). */
export function LogoMark({
  logo,
  className,
  onDark = false,
}: {
  logo: BrandLogo;
  className?: string;
  /** On a dark band: a logo whose brand colour is near-black is drawn in paper instead. */
  onDark?: boolean;
}) {
  return (
    <svg
      viewBox="0 0 24 24"
      aria-hidden="true"
      focusable="false"
      className={cn('size-6 shrink-0', className)}
    >
      <path
        // A near-black brand takes the text colour: black by day, light at night (#602).
        fill={
          nearBlack(logo.color) ? (onDark ? 'var(--color-paper)' : 'var(--color-ink)') : logo.color
        }
        d={logo.path}
      />
    </svg>
  );
}

/** Whether a brand colour (#rrggbb) is too dark to see on the ink band. */
function nearBlack(color: string): boolean {
  const [r, g, b] = [1, 3, 5].map((at) => Number.parseInt(color.slice(at, at + 2), 16));
  return 0.2126 * (r ?? 0) + 0.7152 * (g ?? 0) + 0.0722 * (b ?? 0) < 60;
}

/**
 * A strip of chips that scrolls without end, its ends fading into the page (no box of its own, so
 * the chips float on the page's colours). The items are listed once for assistive technology; a
 * second, hidden copy follows them so the loop has no seam (the track moves by exactly half its
 * width). `reverse` scrolls it left instead of right, so two strips read as a pair. It pauses while
 * hovered or focused and while off screen, and stands still under reduced motion.
 */
export function LogoMarquee({
  label,
  items,
  className,
  reverse = false,
  focusKey,
}: {
  label: string;
  items: { key: string; content: ReactNode }[];
  className?: string;
  reverse?: boolean;
  /**
   * The integrations strip: the item to bring to the middle. When it changes the strip glides that
   * item to the centre, holds a moment, then drifts on (driven here, not by the CSS animation).
   */
  focusKey?: string | null;
}) {
  const strip = useRef<HTMLDivElement>(null);
  const [onScreen, setOnScreen] = useState(true);
  useEffect(() => {
    const node = strip.current;
    if (!node || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(([entry]) =>
      setOnScreen(Boolean(entry?.isIntersecting)),
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  const driven = focusKey !== undefined;
  const track = useRef<HTMLDivElement>(null);
  const motion = useRef({ x: 0, target: null as number | null, holdUntil: 0, hover: false });
  // Glide the focused item to the middle.
  useEffect(() => {
    const node = strip.current;
    const row = track.current?.firstElementChild as HTMLElement | null;
    if (!focusKey || !node || !row) return;
    const item = row.querySelector<HTMLElement>(`[data-key="${CSS.escape(focusKey)}"]`);
    if (!item) return;
    motion.current.target = wrapOffset(
      node.clientWidth / 2 - (item.offsetLeft + item.offsetWidth / 2),
      row.offsetWidth,
    );
  }, [focusKey]);
  // The drift and the glide, a frame at a time while on screen.
  useEffect(() => {
    if (!driven || !onScreen) return;
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let frame = 0;
    let last = performance.now();
    const step = (now: number) => {
      const dt = Math.min(now - last, 64);
      last = now;
      const m = motion.current;
      const row = track.current?.firstElementChild as HTMLElement | null;
      const width = row?.offsetWidth ?? 0;
      if (m.target !== null) {
        m.x = still ? m.target : m.x + (m.target - m.x) * Math.min(1, dt / 160);
        if (Math.abs(m.target - m.x) < 0.5) {
          m.x = m.target;
          m.target = null;
          m.holdUntil = now + HOLD_MS;
        }
      } else if (!still && !m.hover && now > m.holdUntil && width > 0) {
        m.x -= (width / DRIFT_MS) * dt;
      }
      if (width > 0) {
        if (m.x <= -width) m.x += width;
        if (m.x > 0) m.x -= width;
      }
      if (track.current) track.current.style.transform = `translate3d(${m.x}px, 0, 0)`;
      frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [driven, onScreen]);
  const row = (hidden: boolean) => (
    <ul
      aria-label={hidden ? undefined : label}
      aria-hidden={hidden || undefined}
      className="flex shrink-0 items-center gap-3 pe-3 sm:gap-4 sm:pe-4"
    >
      {items.map((item) => (
        <li key={item.key} data-key={item.key} className="flex shrink-0 items-center">
          {item.content}
        </li>
      ))}
    </ul>
  );
  return (
    <div
      ref={strip}
      className={cn(
        // Room for the chips' shadows to fade out (pulled back by margins, so the layout is as with
        // py-2): clipped close, they ended in a hard line that read as a section's edge.
        'group/marquee relative mx-auto -mt-3 -mb-7 w-full max-w-[1392px] overflow-hidden pt-5 pb-9 [mask-image:linear-gradient(to_right,transparent,black_10%,black_90%,transparent)]',
        className,
      )}
    >
      <div
        ref={track}
        onPointerEnter={() => {
          motion.current.hover = true;
        }}
        onPointerLeave={() => {
          motion.current.hover = false;
        }}
        className={cn(
          'flex w-max',
          !driven &&
            'animate-marquee group-hover/marquee:[animation-play-state:paused] group-focus-within/marquee:[animation-play-state:paused] motion-reduce:animate-none',
          !driven && reverse && '[animation-direction:reverse]',
          !driven && !onScreen && '[animation-play-state:paused]',
        )}
      >
        {row(false)}
        {row(true)}
      </div>
    </div>
  );
}

/** How long the driven strip holds a focused item in the middle, and how long one lap takes. */
/**
 * The track's offset brought into (-width, 0], where the loop shows it. Arithmetic, not a loop:
 * a row not laid out yet (width 0) once spun `while (target > 0) target -= 0` for ever, freezing
 * the page on the CI iPhone (#778). With no width there is nothing to wrap, so 0.
 */
export function wrapOffset(target: number, width: number): number {
  if (!(width > 0) || !Number.isFinite(target)) return 0;
  const wrapped = target % width;
  return (wrapped > 0 ? wrapped - width : wrapped <= -width ? wrapped + width : wrapped) || 0;
}

const HOLD_MS = 2400;
const DRIFT_MS = 60_000;

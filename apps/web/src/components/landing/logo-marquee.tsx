import type { ReactNode } from 'react';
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
        fill={onDark && nearBlack(logo.color) ? 'var(--color-paper)' : logo.color}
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
 * A rounded, frosted bar (the header's shape) whose items scroll to the right without end. The
 * items are listed once for assistive technology; a second, hidden copy follows them so the loop
 * has no seam (the track moves by exactly half its width). It pauses while hovered or focused, and
 * stands still under reduced motion.
 */
export function LogoMarquee({
  label,
  items,
  className,
}: {
  label: string;
  items: { key: string; content: ReactNode }[];
  className?: string;
}) {
  const row = (hidden: boolean) => (
    <ul
      aria-label={hidden ? undefined : label}
      aria-hidden={hidden || undefined}
      className="flex shrink-0 items-center gap-10 pe-10 sm:gap-12 sm:pe-12"
    >
      {items.map((item) => (
        <li key={item.key} className="flex shrink-0 items-center">
          {item.content}
        </li>
      ))}
    </ul>
  );
  return (
    <div
      className={cn(
        'group/marquee relative mx-auto w-full max-w-[1392px] overflow-hidden rounded-full border border-line-soft bg-header-surface py-4 shadow-[0_10px_30px_rgba(55,48,36,0.08)] backdrop-blur-[18px]',
        className,
      )}
    >
      <div className="flex w-max animate-marquee group-hover/marquee:[animation-play-state:paused] group-focus-within/marquee:[animation-play-state:paused] motion-reduce:animate-none">
        {row(false)}
        {row(true)}
      </div>
    </div>
  );
}

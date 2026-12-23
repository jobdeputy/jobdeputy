import { Fragment, type ReactNode } from 'react';
import { cn } from '@/lib/utils.ts';

/** A landing section's eyebrow, title (an h2) and line, centred. `tone="dark"` on the ink section. */
export function SectionHeading({
  id,
  eyebrow,
  title,
  accent = false,
  body,
  tone = 'light',
  className,
}: {
  id: string;
  /** The small line above the title; leave it out for none. */
  eyebrow?: ReactNode;
  title: string;
  /** Paint the title's last line in the brand's green-to-orange (the deep shades, for AA). */
  accent?: boolean;
  body?: string;
  /** light: on paper; dark: on ink; tint: on a coloured section (green text would fall under AA). */
  tone?: 'light' | 'dark' | 'tint';
  className?: string;
}) {
  const dark = tone === 'dark';
  return (
    <div
      className={cn(
        'mx-auto flex max-w-[760px] flex-col items-center gap-3.5 text-center',
        className,
      )}
    >
      {eyebrow && (
        <p
          className={cn(
            'flex items-center gap-2.5 text-xs font-bold tracking-[0.08em] uppercase sm:text-[0.8125rem]',
            // Ink, not green: the page's colour washes drift behind it, and green fell under AA there (#778).
            dark ? 'text-orange' : 'text-ink',
          )}
        >
          {eyebrow}
        </p>
      )}
      <h2
        id={id}
        className={cn(
          'font-display text-[clamp(1.875rem,5vw,2.5rem)] leading-[1.1] tracking-[-0.03em] text-balance',
          dark ? 'text-paper' : 'text-ink',
        )}
      >
        {/* A line break in the title starts a new line; the space keeps its spoken name whole. */}
        {title.split('\n').map((line, index, lines) => (
          <Fragment key={line}>
            {index > 0 && ' '}
            <span className="block">
              {accent && index === lines.length - 1 ? (
                <span className="bg-linear-to-r from-[color-mix(in_oklab,var(--color-green),var(--color-ink)_25%)] from-35% to-[color-mix(in_oklab,var(--color-orange),var(--color-ink)_22%)] to-65% bg-clip-text text-transparent">
                  {line}
                </span>
              ) : (
                line
              )}
            </span>
          </Fragment>
        ))}
      </h2>
      {body && (
        <p
          className={cn(
            'max-w-[680px] text-base leading-normal text-pretty sm:text-lg',
            dark ? 'text-on-ink-muted' : 'text-ink/65',
          )}
        >
          {body}
        </p>
      )}
    </div>
  );
}

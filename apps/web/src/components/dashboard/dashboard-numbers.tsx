import type { ReactNode } from 'react';
import {
  type OverviewStage,
  type StageCounts,
  weekChange,
} from '@/components/dashboard/dashboard-stats.ts';
import {
  BriefcaseIcon,
  ChatIcon,
  ClipboardIcon,
  FlagIcon,
  SparkIcon,
} from '@/components/icons.tsx';
import { copy, fill } from '@/copy/index.ts';
import { followLink } from '@/lib/router.ts';
import { cn } from '@/lib/utils.ts';

/** Applications' path (`APPLICATIONS_TAB.path`). */
const APPLICATIONS_PATH = '/applications';

const text = copy.dashboard.overview;

/** The dashboard's cards: the page's own surface, rounder and lighter than a Section. */
export const TILE = 'min-w-0 rounded-[22px] border border-line-soft bg-surface p-4 shadow-panel';

/** Each stage's colour, from the tokens: the dot, the ring's part, the card's icon. */
const STAGE_COLOUR: Record<OverviewStage, { stroke: string; dot: string; soft: string }> = {
  applied: { stroke: 'stroke-blue', dot: 'bg-blue', soft: 'bg-blue-soft text-blue' },
  interviewing: { stroke: 'stroke-sun', dot: 'bg-sun', soft: 'bg-sun-soft text-ink' },
  offer: { stroke: 'stroke-green', dot: 'bg-green', soft: 'bg-green-soft text-green-ink' },
  rejected: { stroke: 'stroke-orange', dot: 'bg-orange', soft: 'bg-orange-soft text-danger-ink' },
  withdrawn: { stroke: 'stroke-quiet', dot: 'bg-quiet', soft: 'bg-paper-deep text-ink-soft' },
};

export function StatRow({ counts, recent }: { counts: StageCounts; recent: number }) {
  const stats: {
    label: string;
    short: string;
    value: number;
    icon: ReactNode;
    tone: string;
    extra?: ReactNode;
    /** #1219: the card opens Applications at these. */
    path: string;
  }[] = [
    {
      path: APPLICATIONS_PATH,
      label: text.stats.total,
      short: text.stats.short.total,
      value: counts.total,
      icon: <ClipboardIcon className="size-[18px]" />,
      tone: 'bg-green-soft text-green-ink',
      extra: (
        <p className="m-0 text-xs font-[650] text-green-ink @max-[36rem]/stats:hidden">
          {recent > 0 ? fill(text.stats.thisWeek, { count: String(recent) }) : text.stats.none}
        </p>
      ),
    },
    {
      path: `${APPLICATIONS_PATH}?stage=awaiting`,
      label: text.stats.awaiting,
      short: text.stats.short.awaiting,
      value: counts.applied,
      icon: <ChatIcon className="size-[18px]" />,
      tone: STAGE_COLOUR.applied.soft,
    },
    {
      path: `${APPLICATIONS_PATH}?stage=interviewing`,
      label: text.stats.interviewing,
      short: text.stats.short.interviewing,
      value: counts.interviewing,
      icon: <BriefcaseIcon className="size-[18px]" />,
      tone: STAGE_COLOUR.interviewing.soft,
    },
    {
      path: `${APPLICATIONS_PATH}?stage=offer`,
      label: text.stats.offer,
      short: text.stats.short.offer,
      value: counts.offer,
      icon: <SparkIcon className="size-[18px]" />,
      tone: STAGE_COLOUR.offer.soft,
    },
    {
      path: `${APPLICATIONS_PATH}?stage=closed`,
      label: text.stats.closed,
      short: text.stats.short.closed,
      value: counts.rejected + counts.withdrawn,
      icon: <FlagIcon className="size-[18px]" />,
      tone: STAGE_COLOUR.rejected.soft,
    },
  ];
  return (
    // All five in one line at every width; narrow, each is smaller (its icon left out).
    <ul className="@container/stats m-0 grid list-none grid-cols-5 gap-1.5 p-0 @min-[36rem]/stats:gap-3">
      {stats.map((stat) => (
        <li
          key={stat.label}
          className={cn(
            TILE,
            'relative grid min-w-0 content-start gap-1.5 transition-[translate] hover:-translate-y-0.5 focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-ring',
            '@max-[36rem]/stats:justify-items-center @max-[36rem]/stats:px-1 @max-[22rem]/stats:px-0 @max-[36rem]/stats:py-2.5 @max-[36rem]/stats:text-center',
          )}
        >
          <a
            href={stat.path}
            onClick={(event) => followLink(event, stat.path)}
            className="absolute inset-0 z-10 rounded-[inherit] outline-none"
          >
            <span className="sr-only">
              {fill(text.open, { count: String(stat.value), label: stat.label })}
            </span>
          </a>
          <div className="flex max-w-full min-w-0 items-center gap-2.5">
            <span
              aria-hidden="true"
              className={cn(
                'grid size-8 shrink-0 place-items-center rounded-full @max-[36rem]/stats:hidden',
                stat.tone,
              )}
            >
              {stat.icon}
            </span>
            <span className="min-w-0 text-[0.8125rem] leading-tight font-[650] text-ink-soft @max-[36rem]/stats:text-[0.6875rem]">
              <span className="@max-[36rem]/stats:hidden">{stat.label}</span>
              <span
                aria-hidden="true"
                // Never broken in two; with very large text, cut short (the full name is read out).
                className="hidden truncate @max-[36rem]/stats:block @max-[22rem]/stats:text-[0.625rem]"
              >
                {stat.short}
              </span>
            </span>
          </div>
          <p className="m-0 font-display text-[1.75rem] leading-none font-medium tracking-[-0.04em] @max-[36rem]/stats:text-[1.375rem]">
            {stat.value}
          </p>
          {stat.extra}
        </li>
      ))}
    </ul>
  );
}

export function insightLine(weekly: readonly number[]): string {
  const change = weekChange(weekly);
  const now = weekly.at(-1) ?? 0;
  const before = weekly.at(-2) ?? 0;
  return now === 0 && before === 0
    ? text.insight.quiet
    : change === undefined
      ? fill(text.insight.noLast, { count: String(now) })
      : change > 0
        ? fill(text.insight.up, { percent: String(change) })
        : change < 0
          ? fill(text.insight.down, { percent: String(-change) })
          : text.insight.same;
}

export function TileTitle({ icon, children }: { icon: ReactNode; children: ReactNode }) {
  return (
    <h2 className="m-0 flex items-center gap-2 text-base leading-tight font-[700] tracking-[-0.01em]">
      <span aria-hidden="true" className="text-green-ink">
        {icon}
      </span>
      {children}
    </h2>
  );
}

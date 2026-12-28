import type { ReactNode } from 'react';
import {
  BriefcaseIcon,
  ChatIcon,
  ClipboardIcon,
  FlagIcon,
  SparkIcon,
} from '@/components/icons.tsx';
import {
  type OverviewStage,
  type StageCounts,
  weekChange,
} from '@/components/today/dashboard-stats.ts';
import { copy, fill } from '@/copy/index.ts';
import { followLink } from '@/lib/router.ts';
import { cn } from '@/lib/utils.ts';

/** Applications' path (`APPLICATIONS_TAB.path`). */
const APPLICATIONS_PATH = '/applications';

const text = copy.today.dashboard;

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

export function StatRow({
  counts,
  weekly,
  recent,
}: {
  counts: StageCounts;
  weekly: number[];
  recent: number;
}) {
  const stats: {
    label: string;
    value: number;
    icon: ReactNode;
    tone: string;
    extra?: ReactNode;
    /** Beside the number: a small trend line. */
    spark?: ReactNode;
    /** #1219: the card opens Applications at these. */
    path: string;
  }[] = [
    {
      path: APPLICATIONS_PATH,
      label: text.stats.total,
      value: counts.total,
      icon: <ClipboardIcon className="size-[18px]" />,
      tone: 'bg-green-soft text-green-ink',
      extra: (
        <p className="m-0 text-xs font-[650] text-green-ink">
          {recent > 0 ? fill(text.stats.thisWeek, { count: String(recent) }) : text.stats.none}
        </p>
      ),
      spark: <Spark values={weekly} label={text.stats.trend} />,
    },
    {
      path: `${APPLICATIONS_PATH}?stage=awaiting`,
      label: text.stats.awaiting,
      value: counts.applied,
      icon: <ChatIcon className="size-[18px]" />,
      tone: STAGE_COLOUR.applied.soft,
    },
    {
      path: `${APPLICATIONS_PATH}?stage=interviewing`,
      label: text.stats.interviewing,
      value: counts.interviewing,
      icon: <BriefcaseIcon className="size-[18px]" />,
      tone: STAGE_COLOUR.interviewing.soft,
    },
    {
      path: `${APPLICATIONS_PATH}?stage=offer`,
      label: text.stats.offer,
      value: counts.offer,
      icon: <SparkIcon className="size-[18px]" />,
      tone: STAGE_COLOUR.offer.soft,
    },
    {
      path: `${APPLICATIONS_PATH}?stage=closed`,
      label: text.stats.closed,
      value: counts.rejected + counts.withdrawn,
      icon: <FlagIcon className="size-[18px]" />,
      tone: STAGE_COLOUR.rejected.soft,
    },
  ];
  return (
    <ul className="m-0 grid list-none grid-cols-2 gap-3 p-0 sm:grid-cols-3 xl:grid-cols-5">
      {stats.map((stat, index) => (
        <li
          key={stat.label}
          className={cn(
            TILE,
            'relative grid content-start gap-1.5 transition-[translate] hover:-translate-y-0.5 focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-ring',
            index === 0 && 'max-sm:col-span-2',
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
          <div className="flex items-center gap-2.5">
            <span
              aria-hidden="true"
              className={cn('grid size-8 shrink-0 place-items-center rounded-full', stat.tone)}
            >
              {stat.icon}
            </span>
            <span className="min-w-0 text-[0.8125rem] leading-tight font-[650] text-ink-soft">
              {stat.label}
            </span>
          </div>
          <div className="flex items-end justify-between gap-3">
            <p className="m-0 font-display text-[1.75rem] leading-none font-medium tracking-[-0.04em]">
              {stat.value}
            </p>
            {stat.spark && <div className="w-[56%] max-w-28">{stat.spark}</div>}
          </div>
          {stat.extra}
        </li>
      ))}
    </ul>
  );
}

/** A small line of `values`, oldest first; flat when they are all 0. */
function Spark({ values, label }: { values: number[]; label: string }) {
  const points = linePoints(values, 100, 28);
  return (
    <svg
      role="img"
      aria-label={`${label}: ${values.join(', ')}`}
      viewBox="0 0 100 30"
      preserveAspectRatio="none"
      className="h-6 w-full overflow-visible"
    >
      <polyline
        points={points}
        fill="none"
        className="stroke-green"
        strokeWidth="2.25"
        strokeLinecap="round"
        strokeLinejoin="round"
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  );
}

function linePoints(values: number[], width: number, height: number): string {
  const top = Math.max(1, ...values);
  const step = values.length > 1 ? width / (values.length - 1) : 0;
  return values
    .map(
      (value, index) =>
        `${(index * step).toFixed(1)},${(1 + height - (value / top) * height).toFixed(1)}`,
    )
    .join(' ');
}

/** This week against last, in words: only what the counts say. */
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

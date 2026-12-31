import { type ReactNode, type Ref, useEffect, useRef, useState } from 'react';
import {
  insightLine,
  StatRow,
  TILE,
  TileTitle,
} from '@/components/dashboard/dashboard-numbers.tsx';
import { stageCounts, thisWeekByDay, weeklySent } from '@/components/dashboard/dashboard-stats.ts';
import { Panda } from '@/components/deputy/panda.tsx';
import { useGaze } from '@/components/deputy/use-gaze.ts';
import { BriefcaseIcon, DocumentIcon, SparkIcon } from '@/components/icons.tsx';
import { followUpDue } from '@/components/jobs/follow-up-section.tsx';
import { copy, fill, plural } from '@/copy/index.ts';
import { companyName, type JobSummary } from '@/lib/api/jobs.ts';
import { cn } from '@/lib/utils.ts';

const text = copy.dashboard.overview;

/** A notification: for the person (from their own data), or from JobDeputy (to everyone, #1215). */
export interface Notice {
  key: string;
  from: 'you' | 'jobdeputy';
  words: string;
  /** When it happened, said short ("Dec 8"); empty when it isn't known. */
  when: string;
  /** A JobDeputy notice that needs action: also a banner above the numbers, and not said again. */
  banner?: { action: string; onAct: () => void };
  onOpen?: () => void;
}

/** One of the To-do's tabs: its rows (already built), how many, and what else it says. */
export interface ToDoTab {
  count: number;
  rows: ReactNode;
  /** After the rows: how many show and where the rest are, or why they didn't load. */
  after?: ReactNode;
}

/**
 * #1219: the dashboard, where the app opens: the date and a welcome, with one line on this week;
 * a JobDeputy notice that needs action; the numbers, each opening Applications at that stage;
 * the To-do (due now, and dated later: #1224) beside What's new (#1215); then new jobs that fit
 * beside the latest changes to the applications. Every number and row is the person's own data;
 * the page builds the rows (TodoItem), so what each does is said where it is read.
 */
export function Dashboard({
  root,
  name,
  status,
  statusAfter,
  notices,
  applications,
  showNumbers,
  today,
  upcoming,
  todoFoot,
  found,
  after,
  profileGap,
  now = new Date(),
}: {
  root?: Ref<HTMLDivElement>;
  name: string | undefined;
  /** Under the welcome: what is true now, or that it is still being checked. */
  status: ReactNode;
  statusAfter?: ReactNode;
  notices: Notice[];
  applications: readonly JobSummary[];
  /** The numbers, once the applications are read (and there are some). */
  showNumbers: boolean;
  today: ToDoTab;
  upcoming: ToDoTab;
  /** Under the To-do, whichever tab: a search at work, or what didn't load. */
  todoFoot?: ReactNode;
  /** New jobs that fit; none, and the panel isn't shown. */
  found: ToDoTab | null;
  /** Last: what the page adds under the panels (open jobs, what is still loading). */
  after?: ReactNode;
  /** The first missing detail the profile needs (its short name), for the panda's note. */
  profileGap?: string | undefined;
  now?: Date;
}) {
  const sentThisWeek = thisWeekByDay(applications, now).reduce((sum, day) => sum + day, 0);
  const banners = notices.filter((notice) => notice.banner);
  const news = notices.filter((notice) => !notice.banner);
  const showActivity = applications.length > 0;
  return (
    <div
      ref={root}
      className="@container grid w-full max-w-(--app-content-max) content-start gap-4"
    >
      <Header
        name={name}
        status={status}
        after={statusAfter}
        now={now}
        thought={deputyThought({ applications, found: found?.count ?? 0, profileGap })}
      />
      {banners.map((notice) => (
        <Banner key={notice.key} notice={notice} />
      ))}
      {showNumbers && <StatRow counts={stageCounts(applications)} recent={sentThisWeek} />}

      {/* Side by side once the page is wide enough (an open foldable, a tablet, a laptop). */}
      <div
        className={cn(
          'grid items-start gap-3',
          news.length > 0 && '@min-[36rem]:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)]',
        )}
      >
        <ToDo today={today} upcoming={upcoming} foot={todoFoot} />
        {/* A notice in the banner isn't said again here; with nothing new, the To-do has the
            room (the bell still says "You're all caught up"). */}
        {news.length > 0 && <WhatsNew notices={news} />}
      </div>

      {(found || showActivity) && (
        <div
          className={cn(
            'grid items-start gap-3',
            found && showActivity && '@min-[36rem]:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)]',
          )}
        >
          {found && (
            <Panel
              id="dashboard-found"
              icon={<BriefcaseIcon className="size-5" />}
              title={text.found.title}
              count={found.count}
            >
              {found.rows}
              {found.after}
            </Panel>
          )}
          {showActivity && (
            <Panel
              id="dashboard-activity"
              icon={<SparkIcon className="size-5" />}
              title={text.activity.title}
            >
              <Activity applications={applications} now={now} />
            </Panel>
          )}
        </div>
      )}
      {after}
    </div>
  );
}

/** This week against last, for the line under the welcome; nothing before any was sent. */
export function weekLine(applications: readonly JobSummary[], now = new Date()): string | null {
  return applications.some((job) => job.appliedAt)
    ? insightLine(weeklySent(applications, now))
    : null;
}

/**
 * The panda's note: the most pleasing true thing, from the person's own data only: an offer,
 * new jobs that fit, interviews, follow-ups due, a detail the profile needs, then how many sent.
 */
export function deputyThought({
  applications,
  found,
  profileGap,
}: {
  applications: readonly JobSummary[];
  found: number;
  profileGap?: string | undefined;
}): string {
  const t = text.thought;
  const offers = applications.filter((job) => job.status === 'offer');
  const first = offers[0];
  if (offers.length === 1 && first) return fill(t.offer, { company: companyName(first) });
  if (offers.length > 1) return fill(t.offers, { count: String(offers.length) });
  if (found === 1) return t.foundOne;
  if (found > 1) return fill(t.found, { count: String(found) });
  const talks = applications.filter((job) => job.status === 'interviewing');
  const talk = talks[0];
  if (talks.length === 1 && talk) return fill(t.interviewingOne, { company: companyName(talk) });
  if (talks.length > 1) return fill(t.interviewing, { count: String(talks.length) });
  const due = applications.filter(followUpDue).length;
  if (due === 1) return t.followUpOne;
  if (due > 1) return fill(t.followUps, { count: String(due) });
  if (profileGap) return fill(t.profile, { detail: profileGap });
  const sent = applications.filter((job) => job.appliedAt).length;
  if (sent > 0) return plural(t.sent, sent);
  return t.quiet;
}

/** Morning before 12, afternoon before 17, then evening. */
function greeting(name: string | undefined, now: Date): string {
  const hour = now.getHours();
  const part = hour < 12 ? 'morning' : hour < 17 ? 'afternoon' : 'evening';
  return name ? fill(text.greeting[part], { name }) : text.greeting[`${part}Unnamed`];
}

function Header({
  name,
  status,
  after,
  thought,
  now = new Date(),
}: {
  name: string | undefined;
  status: ReactNode;
  after?: ReactNode;
  thought: string;
  now?: Date;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  // His eyes follow the pointer (a mouse or pen).
  const deputy = useRef<HTMLDivElement>(null);
  // Drawn mirrored (the wand towards his note, the bamboo on his other side), so his +x is the
  // screen's left.
  const gaze = useGaze(deputy, { mirrored: true });
  // As every page's title: it takes the focus when the page comes on, so the change is announced.
  useEffect(() => heading.current?.focus(), []);
  return (
    // The deputy, small, beside the welcome (for the eye only; from md up, where there is room).
    <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-4 @min-[44rem]:grid-cols-[minmax(0,1fr)_auto]">
      <div className="grid justify-items-start gap-1">
        {/* The date, small, above the greeting. */}
        <p className="m-0 text-xs font-[650] tracking-[0.08em] text-muted-foreground uppercase">
          {now.toLocaleDateString(copy.locale, {
            weekday: 'long',
            month: 'long',
            day: 'numeric',
          })}
        </p>
        <h1
          id="dashboard-title"
          tabIndex={-1}
          ref={heading}
          className="m-0 font-display text-[1.75rem] leading-tight font-medium tracking-[-0.04em] text-balance outline-none [overflow-wrap:anywhere]"
        >
          {/* By the time of day, by name. */}
          {greeting(name, now)}
        </h1>
        <div role="status" className="grid gap-1 text-sm text-ink-soft">
          {status}
        </div>
        {after}
      </div>
      {/* The deputy and his note: a speech bubble pointing at him. */}
      <figure className="m-0 flex max-w-full min-w-0 flex-wrap items-center gap-1 justify-self-start @min-[44rem]:-my-3 @min-[44rem]:flex-nowrap @min-[44rem]:justify-self-end">
        {/* With very large text on a small phone, the panda goes under what he says. */}
        <figcaption className="relative max-w-[19rem] min-w-0 motion-safe:animate-fade-in rounded-2xl rounded-br-sm border border-line bg-surface px-4 py-3 shadow-[0_8px_24px_-16px_rgb(0_0_0/0.35)]">
          <span className="sr-only">{text.thought.label}: </span>
          <span className="font-display text-[0.9375rem] leading-snug text-ink italic">
            {thought}
          </span>
        </figcaption>
        {/* Alive: he breathes, blinks now and then, and bobs gently (still under reduced
            motion). At night a thin light edge traces him (no background), so his black never
            melts into the dark. */}
        <div
          ref={deputy}
          className="shrink-0 motion-safe:animate-ats-bob in-data-[mode=night]:[filter:drop-shadow(0_0_1px_rgb(243_239_230/0.95))_drop-shadow(0_0_1px_rgb(243_239_230/0.95))_drop-shadow(0_0_6px_rgb(243_239_230/0.18))]"
        >
          <Panda
            pose="magic"
            alive
            wave
            {...(gaze ? { look: gaze } : {})}
            className="size-28 -scale-x-100 @min-[44rem]:size-36"
          />
        </div>
      </figure>
    </div>
  );
}

function Panel({
  id,
  icon,
  title,
  count,
  end,
  children,
}: {
  id: string;
  icon: ReactNode;
  title: string;
  count?: number;
  end?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section
      aria-labelledby={`${id}-title`}
      className={cn(TILE, 'grid content-start gap-2 sm:p-5')}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <TileTitle icon={icon}>
          <span id={`${id}-title`}>{title}</span>
          {count !== undefined && count > 0 && (
            <span className="ms-1 rounded-full bg-green-soft px-2 py-0.5 text-xs font-[700] text-ink">
              {count}
            </span>
          )}
        </TileTitle>
        {end}
      </div>
      {children}
    </section>
  );
}

function Empty({ children }: { children: ReactNode }) {
  return <p className="m-0 py-2 text-sm text-ink-soft">{children}</p>;
}

/** What needs the person: due now, or dated later. One list, two tabs. */
function ToDo({ today, upcoming, foot }: { today: ToDoTab; upcoming: ToDoTab; foot?: ReactNode }) {
  const [tab, setTab] = useState<'today' | 'upcoming'>('today');
  const shown = tab === 'today' ? today : upcoming;
  return (
    <Panel
      id="dashboard-review"
      icon={<DocumentIcon className="size-5" />}
      title={text.todo.title}
      end={
        <div
          role="tablist"
          aria-label={text.todo.title}
          className="flex gap-1 rounded-full bg-paper-deep p-1"
        >
          {(['today', 'upcoming'] as const).map((key) => {
            const count = key === 'today' ? today.count : upcoming.count;
            return (
              <button
                key={key}
                type="button"
                role="tab"
                id={`todo-${key}`}
                aria-selected={tab === key}
                aria-controls="todo-panel"
                onClick={() => setTab(key)}
                className={cn(
                  'min-h-9 cursor-pointer rounded-full border-0 px-3 text-xs font-[700]',
                  tab === key ? 'bg-surface text-ink shadow-panel' : 'bg-transparent text-ink-soft',
                )}
              >
                {text.todo[key]} {count > 0 && <span className="text-green-ink">{count}</span>}
              </button>
            );
          })}
        </div>
      }
    >
      <div id="todo-panel" role="tabpanel" aria-labelledby={`todo-${tab}`}>
        {shown.count === 0 && !shown.after && !foot ? (
          <Empty>{tab === 'today' ? text.todo.emptyToday : text.todo.emptyUpcoming}</Empty>
        ) : (
          shown.rows
        )}
        {shown.after}
        {foot}
      </div>
    </Panel>
  );
}

/** The newest notifications, as the bell holds them, each marked for whom it is. */
function WhatsNew({ notices }: { notices: Notice[] }) {
  return (
    <Panel id="dashboard-news" icon={<SparkIcon className="size-5" />} title={text.notices.title}>
      {notices.length === 0 ? (
        <Empty>{text.notices.empty}</Empty>
      ) : (
        <ul className="m-0 grid list-none divide-y divide-line-soft p-0">
          {notices.slice(0, 4).map((notice) => (
            <li key={notice.key} className="grid gap-1 py-2">
              <div className="flex items-center justify-between gap-2">
                <span
                  className={cn(
                    'rounded-full px-2 py-0.5 text-[0.6875rem] font-[750]',
                    notice.from === 'you' ? 'bg-green-soft text-ink' : 'bg-blue-soft text-ink',
                  )}
                >
                  {notice.from === 'you' ? text.notices.forYou : text.notices.fromJobDeputy}
                </span>
                {notice.when && <span className="text-xs text-ink-soft">{notice.when}</span>}
              </div>
              {notice.onOpen ? (
                <button
                  type="button"
                  onClick={notice.onOpen}
                  className="m-0 min-h-6 cursor-pointer border-0 bg-transparent p-0 text-start text-sm text-ink hover:underline"
                >
                  {notice.words}
                </button>
              ) : (
                <p className="m-0 text-sm">{notice.words}</p>
              )}
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

function Banner({ notice }: { notice: Notice }) {
  return (
    <div
      role="note"
      className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-[18px] border border-blue-soft bg-blue-soft/60 px-4 py-3 text-ink"
    >
      <span className="rounded-full bg-surface px-2.5 py-1 text-xs font-[750] text-ink">
        {text.notices.fromJobDeputy}
      </span>
      <p className="m-0 min-w-0 flex-1 text-sm font-[600] [overflow-wrap:anywhere]">
        {notice.words}
      </p>
      {notice.banner && (
        <button
          type="button"
          onClick={notice.banner.onAct}
          className="min-h-11 cursor-pointer rounded-full border border-line bg-surface px-3.5 text-xs font-semibold text-ink"
        >
          {notice.banner.action}
        </button>
      )}
    </div>
  );
}

/** The newest changes to the applications, from when each last moved stage. */
function Activity({ applications, now }: { applications: readonly JobSummary[]; now: Date }) {
  const latest = [...applications]
    .filter((job) => job.status && job.status !== 'new' && (job.stageAt ?? job.appliedAt))
    .sort(
      (a, b) =>
        Date.parse(b.stageAt ?? b.appliedAt ?? '') - Date.parse(a.stageAt ?? a.appliedAt ?? ''),
    )
    .slice(0, 5);
  if (latest.length === 0) return <Empty>{text.activity.empty}</Empty>;
  const ago = new Intl.RelativeTimeFormat(copy.locale, { numeric: 'auto' });
  return (
    <ol className="m-0 grid list-none gap-3 p-0 py-1">
      {latest.map((job) => {
        const at = Date.parse(job.stageAt ?? job.appliedAt ?? '');
        const days = Math.round((startOfDay(now) - startOfDay(new Date(at))) / 86_400_000);
        const words = text.activity.stages[job.status as keyof typeof text.activity.stages];
        return (
          <li key={job.jobId} className="flex items-start gap-3 text-sm">
            <span aria-hidden="true" className="mt-1.5 size-2 shrink-0 rounded-full bg-green" />
            <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
              {fill(words ?? text.activity.stages.applied, { company: companyName(job) })}
            </span>
            <span className="text-xs whitespace-nowrap text-ink-soft">
              {capitalise(ago.format(-days, 'day'))}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

function capitalise(words: string): string {
  return words.charAt(0).toLocaleUpperCase(copy.locale) + words.slice(1);
}

function startOfDay(at: Date): number {
  return new Date(at.getFullYear(), at.getMonth(), at.getDate()).getTime();
}

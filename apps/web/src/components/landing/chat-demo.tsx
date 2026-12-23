import { fill } from '@jobdeputy/shared/text';
import { type CSSProperties, type ReactNode, useEffect, useRef, useState } from 'react';
import { copy } from '@/copy/index.ts';
import { cn } from '@/lib/utils.ts';
import { ASSISTANT_THEMES } from './brand-logos.ts';
import { useNightMode } from './day-night.tsx';
import { LogoMark } from './logo-marquee.tsx';

/** The conversation's beats, in milliseconds from the start of a screen. */
const TYPE_MS = 1100;
const PLAN_AT = 1300;
const STEP_AT = 1700;
const STEP_GAP = 500;
const STEP_WORK = 380;
const RESULT_AT = STEP_AT + STEP_GAP * 3;
const OK_AT = RESULT_AT + 1000;
const SCREEN_MS = OK_AT + 1500;
/** How long a finished screen takes to fly off the page while the next one rises. */
const SWAP_MS = 900;
/**
 * How each change of screen plays, in turn: [the old screen's motion, the new one's]. Some fly the
 * old screen off the page; others lay the new one over it while the old sinks back.
 */
const SWAPS: readonly (readonly [leave: string, enter: string])[] = [
  ['chat-leave', 'chat-enter'], // flies off to the left; the next rises
  ['chat-sink', 'chat-cover'], // the next slides in over it from the right
  ['chat-flip-out', 'chat-flip-in'], // turns away like a card; the next turns in
  ['chat-sink', 'chat-drop'], // the next drops onto it from above
  ['chat-toss', 'chat-zoom'], // tossed off to the right; the next grows into place
];
const TICK_MS = 50;

/**
 * The JobDeputy tools each screen's agent calls, one per step, and how long each took (shown once
 * it is done): data, not words, so kept here; in the order of ASSISTANT_THEMES and its chats.
 */
const TOOLS: readonly (readonly (readonly [tool: string, seconds: string])[])[] = [
  [
    ['search_jobs', '1.4s'],
    ['rank_matches', '0.8s'],
    ['tailor_resume', '2.1s'],
  ],
  [
    ['list_saved_jobs', '0.5s'],
    ['score_fit', '1.2s'],
    ['pin_matches', '0.3s'],
  ],
  [
    ['read_job', '0.6s'],
    ['match_achievements', '1.1s'],
    ['draft_letter', '2.4s'],
  ],
  [
    ['list_applications', '0.4s'],
    ['check_replies', '0.9s'],
    ['draft_follow_up', '1.6s'],
  ],
  [
    ['open_form', '0.7s'],
    ['fill_fields', '1.8s'],
    ['flag_questions', '0.2s'],
  ],
  [
    ['list_applications', '0.4s'],
    ['update_stages', '0.7s'],
    ['set_reminders', '0.3s'],
  ],
  [
    ['crawl', '12s'],
    ['score_fit', '27s'],
    ['save_matches', '2s'],
  ],
];

/**
 * The AI section's demo: made-up chats in which someone asks their AI for help and JobDeputy does
 * the work: it plans, calls its tools, shows what it made, and waits for an OK. Each AI app's
 * screen shows a different job and a different result; when one ends it flies off the page and
 * the next rises in its place. It plays while on screen; under reduced motion it shows the first
 * screen finished. Decorative: screen readers get one sentence instead.
 */
export function ChatDemo({ onAssistant }: { onAssistant?: (name: string) => void } = {}) {
  const { demo } = copy.landing.integrations;
  const ref = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);
  const [still, setStill] = useState(false);
  /** Time played so far, across screens. */
  const [played, setPlayed] = useState(0);

  useEffect(() => {
    const query = window.matchMedia('(prefers-reduced-motion: reduce)');
    const update = () => setStill(query.matches);
    update();
    query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  }, []);

  useEffect(() => {
    const node = ref.current;
    if (!node || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(
      ([entry]) => setVisible(Boolean(entry?.isIntersecting)),
      { threshold: 0.2 },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!visible || still) return;
    const timer = window.setInterval(() => setPlayed((now) => now + TICK_MS), TICK_MS);
    return () => window.clearInterval(timer);
  }, [visible, still]);

  const count = ASSISTANT_THEMES.length;
  const round = Math.floor(played / SCREEN_MS);
  const t = still ? SCREEN_MS : played % SCREEN_MS;
  const active = still ? 0 : round % count;
  /** The screen before, still flying off the page for a moment after this one starts. */
  const leaving = !still && round > 0 && t < SWAP_MS ? (active - 1 + count) % count : undefined;
  const [leave, enter] = SWAPS[(round - 1 + SWAPS.length) % SWAPS.length] ?? ['', ''];
  /** Tells the strip under it which app is on screen, so that app's chip lights up. */
  const assistant = ASSISTANT_THEMES[active]?.name;
  useEffect(() => {
    if (assistant) onAssistant?.(assistant);
  }, [assistant, onAssistant]);

  return (
    <div ref={ref} className="mx-auto mb-2 w-full max-w-[600px]">
      <p className="sr-only">{demo.summary}</p>
      {/* The screens share one spot; the stage is as tall as the screen in it. */}
      <div aria-hidden="true" className="grid">
        {leaving !== undefined && (
          <ChatScreen key={`out-${round}`} index={leaving} t={SCREEN_MS} motion={leave} />
        )}
        <ChatScreen
          key={`in-${round}`}
          index={active}
          t={t}
          motion={!still && round > 0 ? enter : undefined}
        />
      </div>
    </div>
  );
}

/** One AI app's screen, in that app's look, played to time `t`. */
function ChatScreen({
  index,
  t,
  motion,
}: {
  index: number;
  t: number;
  motion?: string | undefined;
}) {
  const night = useNightMode();
  const { demo } = copy.landing.integrations;
  const base = ASSISTANT_THEMES[index];
  // At night an app that is light by day shows its own dark look, never a bright white window.
  const theme = base && night && base.night ? { ...base, ...base.night } : base;
  const chat = demo.chats[index];
  if (!theme || !chat) return null;
  const cli = theme.cli === true;
  const tools = TOOLS[index] ?? [];
  const typed = chat.ask.slice(0, Math.ceil((Math.min(t, TYPE_MS) / TYPE_MS) * chat.ask.length));
  return (
    <div
      className={cn(
        'w-full overflow-hidden rounded-3xl border shadow-[0_10px_30px_rgba(55,48,36,0.08)] [grid-area:1/1]',
        cli && 'font-mono',
        motion,
      )}
      style={{ backgroundColor: theme.bg, color: theme.text, borderColor: theme.line }}
    >
      <div
        className="flex items-center gap-3 border-b px-4 py-2.5"
        style={{ borderColor: theme.line }}
      >
        <span className="flex gap-1.5 opacity-40">
          <span className="size-2.5 rounded-full bg-current" />
          <span className="size-2.5 rounded-full bg-current" />
          <span className="size-2.5 rounded-full bg-current" />
        </span>
        <span className="flex items-center gap-2 text-xs font-semibold">
          {theme.logo && <LogoMark logo={theme.logo} className="size-4" />}
          {theme.name}
          {'model' in theme && theme.model && (
            <span className="font-normal" style={{ color: theme.muted }}>
              · {theme.model}
            </span>
          )}
        </span>
      </div>
      {/* A fixed height, the tallest chat's at each width, so the card never grows and shrinks as a
          chat fills and the next one starts. */}
      <div className="flex h-[490px] flex-col gap-1.5 overflow-hidden p-3 text-left text-[0.8125rem] min-[380px]:h-[425px] sm:h-[345px] sm:p-4">
        <p
          className={
            cli ? 'self-start text-xs' : 'max-w-[85%] self-end rounded-2xl rounded-br-md px-4 py-2'
          }
          style={{ backgroundColor: theme.bubble, color: theme.bubbleText }}
        >
          {cli && <span style={{ color: theme.replyText }}>{'> '}</span>}
          {typed}
          {t < TYPE_MS && (
            <span className="chat-caret ms-0.5 inline-block h-[1em] w-px bg-current align-middle" />
          )}
        </p>

        {/* JobDeputy takes it, and plans. */}
        {t >= PLAN_AT && (
          <p className="chat-in flex items-center gap-2 text-xs" style={{ color: theme.muted }}>
            <span
              className="inline-flex items-center gap-1.5 rounded-full py-0.5 ps-1 pe-2.5 font-semibold"
              style={{ backgroundColor: theme.reply, color: theme.replyText }}
            >
              <span className="grid size-[18px] place-items-center rounded-full bg-paper">
                <img
                  src={night ? '/jobdeputy-mark-light.svg' : '/jobdeputy-mark.svg'}
                  alt=""
                  width="14"
                  height="10"
                  className="w-[14px]"
                />
              </span>
              {demo.tool}
            </span>
            <span className={cn('size-1.5 rounded-full bg-current', t < STEP_AT && 'chat-think')} />
            {fill(demo.planning, { count: String(chat.steps.length) })}
          </p>
        )}

        {/* One line per tool call: running, then done with what it did and how long it took. */}
        <ul className="grid gap-0.5 font-mono text-[0.6875rem]">
          {chat.steps.map((step, i) => {
            const start = STEP_AT + i * STEP_GAP;
            if (t < start) return null;
            const done = t >= start + STEP_WORK;
            const [tool, took] = tools[i] ?? ['jobdeputy', ''];
            return (
              <li key={step} className="chat-in flex items-center gap-2">
                <span
                  className={cn(
                    'grid size-3.5 shrink-0 place-items-center rounded-full',
                    done ? 'bg-green-soft text-green-ink' : 'opacity-60',
                  )}
                >
                  {done ? (
                    <Tick />
                  ) : (
                    <span className="size-3 animate-spinner rounded-full border-2 border-current/24 border-t-current" />
                  )}
                </span>
                <span className="font-semibold" style={{ color: theme.replyText }}>
                  {tool}
                </span>
                <span className="min-w-0 truncate font-text" style={{ color: theme.muted }}>
                  {step}
                </span>
                {done && (
                  <span className="ms-auto" style={{ color: theme.muted }}>
                    {took}
                  </span>
                )}
              </li>
            );
          })}
        </ul>

        {/* What it made: different on every screen. */}
        {t >= RESULT_AT && (
          <div
            className="chat-in rounded-xl border px-3 py-2"
            style={{
              borderColor: theme.line,
              backgroundColor: theme.reply,
              color: theme.replyText,
            }}
          >
            <p className="mb-1 text-xs font-semibold">{chat.result.title}</p>
            <Result index={index} rows={chat.result.rows} t={t - RESULT_AT} muted={theme.muted} />
          </div>
        )}

        {/* It stops and asks: nothing is sent until the person says so. */}
        {t >= OK_AT && (
          <div
            className="chat-in mt-auto flex items-center gap-3 rounded-xl border px-3 py-1.5"
            style={{ borderColor: theme.line }}
          >
            <span className="grid min-w-0 flex-1">
              <span className="text-xs font-semibold" style={{ color: theme.replyText }}>
                {chat.reply}
              </span>
              <span className="text-[0.6875rem]" style={{ color: theme.muted }}>
                {demo.approvalLine}
              </span>
            </span>
            <span
              className="rounded-full border px-3 py-1 text-xs font-semibold"
              style={{ borderColor: theme.line, color: theme.replyText }}
            >
              {demo.review}
            </span>
            <span className="rounded-full bg-green px-3 py-1 text-xs font-semibold text-ink">
              {demo.approve}
            </span>
          </div>
        )}
      </div>
    </div>
  );
}

/** Each screen's result, drawn for what it is; `t` counts from when it appears. */
function Result({
  index,
  rows,
  t,
  muted,
}: {
  index: number;
  rows: readonly (readonly string[])[];
  t: number;
  muted: string;
}) {
  const { demo } = copy.landing.integrations;
  const shown = (i: number) => t >= i * 180;
  const pop = (i: number): CSSProperties => ({ animationDelay: `${i * 180}ms` });
  switch (index) {
    // ChatGPT: the roles it kept, each with its fit.
    case 0:
      return (
        <List>
          {rows.map(([role, where, fit], i) => (
            <li key={role} className="chat-in flex items-center gap-2" style={pop(i)}>
              <span className="flex min-w-0 flex-1 items-baseline gap-2">
                <span className="truncate font-semibold">{role}</span>
                <span className="truncate text-[0.6875rem]" style={{ color: muted }}>
                  {where}
                </span>
              </span>
              <span className="rounded-full bg-green-soft px-2 py-0.5 text-[0.6875rem] font-bold text-ink">
                {fit}
              </span>
            </li>
          ))}
        </List>
      );
    // Gemini: a bar per saved job, filling to its score.
    case 1:
      return (
        <List>
          {rows.map(([role, score], i) => (
            <li key={role} className="grid gap-1 text-xs">
              <span className="flex justify-between">
                <span>{role}</span>
                <span className="font-bold">{shown(i) ? score : ''}</span>
              </span>
              <span className="h-1.5 overflow-hidden rounded-full bg-current/10">
                <span
                  className="block h-full rounded-full bg-blue transition-[width] duration-700 ease-out"
                  style={{ width: shown(i) ? `${score}%` : '0%' }}
                />
              </span>
            </li>
          ))}
        </List>
      );
    // Claude: a document, its lines arriving one by one.
    case 2:
      return (
        <div className="grid gap-1 rounded-lg bg-white px-3 py-2 font-display text-[0.8125rem] text-ink shadow-sm">
          {rows.map(([line], i) =>
            shown(i) ? (
              <p key={line} className="chat-in">
                {line}
              </p>
            ) : null,
          )}
        </div>
      );
    // Perplexity: the drafted emails.
    case 3:
      return (
        <List>
          {rows.map(([to, subject], i) => (
            <li
              key={to}
              className="chat-in grid gap-0.5 border-s-2 border-current/30 ps-2.5 text-xs"
              style={pop(i)}
            >
              <span style={{ color: muted }}>{to}</span>
              <span className="font-semibold">{subject}</span>
            </li>
          ))}
        </List>
      );
    // Grok: the form, its fields filled, two left for the person.
    case 4:
      return (
        <List>
          {rows.map(([field, state], i) => (
            <li key={field} className="chat-in flex items-center gap-2 text-xs" style={pop(i)}>
              <span className="flex-1">{field}</span>
              <span
                className={cn(
                  'rounded-full px-2 py-0.5 text-[0.6875rem] font-bold',
                  state === demo.chats[4]?.result.rows[0]?.[1]
                    ? 'bg-green-soft text-ink'
                    : 'bg-orange-soft text-danger-ink',
                )}
              >
                {state}
              </span>
            </li>
          ))}
        </List>
      );
    // Meta AI: the tracker's columns, with their counts.
    case 5:
      return (
        <div className="grid grid-cols-3 gap-2">
          {rows.map(([stage, n], i) => (
            <div
              key={stage}
              className={cn(
                'chat-in grid place-items-center gap-0.5 rounded-lg py-2 text-ink',
                ['bg-blue-soft', 'bg-orange-soft', 'bg-green-soft'][i],
              )}
              style={pop(i)}
            >
              <span className="font-display text-2xl leading-none">{n}</span>
              <span className="text-[0.6875rem] font-semibold">{stage}</span>
            </div>
          ))}
        </div>
      );
    // Claude Code: the crawl's report, with a progress bar.
    default:
      return (
        <div className="grid gap-1 font-mono text-[0.6875rem]">
          <p>
            <span style={{ color: muted }}>[</span>
            <span className="text-green">{'█'.repeat(Math.min(20, Math.floor(t / 40)))}</span>
            <span style={{ color: muted }}>
              {'░'.repeat(Math.max(0, 20 - Math.floor(t / 40)))}]
            </span>
          </p>
          {rows.map(([key, value], i) =>
            shown(i + 2) ? (
              <p key={key} className="chat-in">
                <span style={{ color: muted }}>{(key ?? '').padEnd(6, ' ')}</span> {value}
              </p>
            ) : null,
          )}
        </div>
      );
  }
}

function List({ children }: { children: ReactNode }) {
  return <ul className="grid gap-1">{children}</ul>;
}

function Tick() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 16 16"
      className="size-2.5"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M3.5 8.5l3 3 6-7" />
    </svg>
  );
}

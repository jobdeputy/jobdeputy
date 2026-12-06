import { fill } from '@jobdeputy/shared/text';
import { useEffect, useRef, useState } from 'react';
import { copy } from '@/copy/index.ts';
import { cn } from '@/lib/utils.ts';
import { ASSISTANT_THEMES } from './brand-logos.ts';
import { LogoMark } from './logo-marquee.tsx';

/** The conversation's beats, in milliseconds from the start of a loop. */
const TYPE_MS = 1500;
const CHIP_AT = 1800;
const PLAN_AT = 2100;
const STEP_AT = 2900;
const STEP_GAP = 1000;
const STEP_WORK = 800;
const REPLY_AT = STEP_AT + STEP_GAP * 3;
const NOTE_AT = REPLY_AT + 500;
const LOOP_MS = NOTE_AT + 4000;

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
const TICK_MS = 50;

/**
 * "Use it from your AI": a made-up chat in which someone asks their AI for jobs and JobDeputy does
 * the work. It plays by itself while on screen, holds the end, and starts over; under reduced
 * motion it shows the finished conversation. Decorative: screen readers get one sentence instead.
 */
export function ChatDemo() {
  const { demo } = copy.landing.integrations;
  const ref = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);
  const [still, setStill] = useState(false);
  /** Time played so far, across loops: which loop it is picks the app the chat dresses as. */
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
      {
        threshold: 0.2,
      },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!visible || still) return;
    const timer = window.setInterval(() => setPlayed((now) => now + TICK_MS), TICK_MS);
    return () => window.clearInterval(timer);
  }, [visible, still]);

  const t = still ? LOOP_MS - 1 : played % LOOP_MS;
  const loop = Math.floor(played / LOOP_MS);
  /** Each loop slides in the next AI app's screen; reduced motion keeps the first. */
  const active = still ? 0 : loop % ASSISTANT_THEMES.length;
  const LAST = LOOP_MS - 1;

  return (
    <div ref={ref} className="mx-auto mb-6 w-full max-w-[500px]">
      <p className="sr-only">{demo.summary}</p>
      <div
        aria-hidden="true"
        className="overflow-hidden rounded-3xl shadow-[0_10px_30px_rgba(55,48,36,0.08)]"
      >
        <div
          className="flex transition-transform duration-700 ease-[cubic-bezier(0.2,0.8,0.2,1)] motion-reduce:transition-none"
          style={{ transform: `translateX(-${active * 100}%)` }}
        >
          {ASSISTANT_THEMES.map((theme, index) => (
            <ChatScreen
              key={theme.name}
              theme={theme}
              chat={demo.chats[index] ?? demo.chats[0]}
              index={index}
              t={index === active ? t : LAST}
            />
          ))}
        </div>
      </div>
    </div>
  );
}

type Theme = (typeof ASSISTANT_THEMES)[number];

/** One AI app's chat screen, in that app's look, played to time `t`. */
type Chat = (typeof copy.landing.integrations.demo.chats)[number];

function ChatScreen({
  theme,
  chat,
  index,
  t,
}: {
  theme: Theme;
  chat: Chat | undefined;
  index: number;
  t: number;
}) {
  const { demo } = copy.landing.integrations;
  if (!chat) return null;
  const cli = theme.cli === true;
  const tools = TOOLS[index] ?? [];
  const typed = chat.ask.slice(0, Math.ceil((Math.min(t, TYPE_MS) / TYPE_MS) * chat.ask.length));
  return (
    <div
      className={cn('w-full shrink-0 overflow-hidden rounded-3xl border', cli && 'font-mono')}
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
      <div className="flex min-h-[248px] flex-col gap-1.5 p-3.5 text-left text-[0.8125rem] sm:p-4">
        <p
          className={
            cli
              ? 'self-start text-xs'
              : 'max-w-[85%] self-end rounded-2xl rounded-br-md px-4 py-2.5'
          }
          style={{ backgroundColor: theme.bubble, color: theme.bubbleText }}
        >
          {cli && <span style={{ color: theme.replyText }}>{'> '}</span>}
          {typed}
          {t < TYPE_MS && (
            <span className="chat-caret ms-0.5 inline-block h-[1em] w-px bg-current align-middle" />
          )}
        </p>
        {t >= CHIP_AT && (
          <span
            className="chat-in inline-flex items-center gap-2 self-start rounded-full py-1 ps-1.5 pe-3 text-xs font-semibold"
            style={{ backgroundColor: theme.reply, color: theme.replyText }}
          >
            <span className="grid size-[22px] place-items-center rounded-full bg-paper">
              <img src="/jobdeputy-mark.svg" alt="" width="18" height="13" className="w-[18px]" />
            </span>
            {demo.tool}
          </span>
        )}
        {/* The agent plans, then calls a tool per step: each a card, running, then done. */}
        {t >= PLAN_AT && (
          <p className="chat-in flex items-center gap-2 text-xs" style={{ color: theme.muted }}>
            <span className={cn('size-1.5 rounded-full bg-current', t < STEP_AT && 'chat-think')} />
            {fill(demo.planning, { count: String(chat.steps.length) })}
          </p>
        )}
        <ul className="grid gap-1.5">
          {chat.steps.map((step, index) => {
            const start = STEP_AT + index * STEP_GAP;
            if (t < start) return null;
            const done = t >= start + STEP_WORK;
            const [tool, took] = tools[index] ?? ['jobdeputy', ''];
            return (
              <li
                key={step}
                className="chat-in relative overflow-hidden rounded-xl border px-3 py-1.5"
                style={{ borderColor: theme.line, backgroundColor: theme.reply }}
              >
                <p className="flex items-center gap-2 text-xs">
                  <span
                    className={cn(
                      'grid size-4 shrink-0 place-items-center rounded-full',
                      done ? 'bg-green-soft text-green-ink' : 'opacity-60',
                    )}
                  >
                    {done ? (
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
                    ) : (
                      <span className="size-3 animate-spinner rounded-full border-2 border-current/24 border-t-current" />
                    )}
                  </span>
                  <span className="font-mono font-semibold" style={{ color: theme.replyText }}>
                    {tool}
                  </span>
                  {done && (
                    <span className="ms-auto font-mono" style={{ color: theme.muted }}>
                      {took}
                    </span>
                  )}
                </p>
                <p className={cn('mt-0.5 ps-6', cli ? 'text-xs' : 'text-[0.8125rem]')}>{step}</p>
                {/* While it runs, a bar sweeps along the card's foot. */}
                {!done && (
                  <span className="absolute inset-x-0 bottom-0 h-0.5 overflow-hidden">
                    <span className="chat-run block h-full w-2/5 bg-green" />
                  </span>
                )}
              </li>
            );
          })}
        </ul>
        {t >= REPLY_AT && (
          <p
            className={cn(
              'chat-in max-w-[85%] self-start',
              cli ? 'text-xs font-semibold' : 'rounded-2xl rounded-bl-md px-4 py-2',
            )}
            style={{ backgroundColor: theme.reply, color: theme.replyText }}
          >
            {chat.reply}
          </p>
        )}
        {/* It stops and asks: nothing is sent until the person says so. */}
        {t >= NOTE_AT && (
          <div
            className="chat-in flex items-center gap-3 rounded-xl border px-3 py-1.5"
            style={{ borderColor: theme.line }}
          >
            <span className="grid min-w-0 flex-1">
              <span className="text-xs font-semibold" style={{ color: theme.replyText }}>
                {demo.approval}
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

import { useEffect, useRef, useState } from 'react';
import { copy } from '@/copy/index.ts';
import { cn } from '@/lib/utils.ts';
import { ASSISTANT_THEMES } from './brand-logos.ts';
import { LogoMark } from './logo-marquee.tsx';

/** The conversation's beats, in milliseconds from the start of a loop. */
const TYPE_MS = 1500;
const CHIP_AT = 1800;
const STEP_AT = 2300;
const STEP_GAP = 900;
const STEP_WORK = 700;
const REPLY_AT = STEP_AT + STEP_GAP * 3;
const NOTE_AT = REPLY_AT + 400;
const LOOP_MS = NOTE_AT + 4000;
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

function ChatScreen({ theme, chat, t }: { theme: Theme; chat: Chat | undefined; t: number }) {
  const { demo } = copy.landing.integrations;
  if (!chat) return null;
  const cli = theme.cli === true;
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
        </span>
      </div>
      <div className="flex min-h-[248px] flex-col gap-2 p-3.5 text-left text-[0.8125rem] sm:p-4">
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
        <ul className="grid gap-2">
          {chat.steps.map((step, index) => {
            const start = STEP_AT + index * STEP_GAP;
            if (t < start) return null;
            const done = t >= start + STEP_WORK;
            return (
              <li key={step} className={cn('chat-in flex items-center gap-2.5', cli && 'text-xs')}>
                <span
                  className={cn(
                    'grid size-6 shrink-0 place-items-center rounded-full',
                    done ? 'bg-green-soft text-green-ink' : 'opacity-60',
                  )}
                >
                  {done ? (
                    <svg
                      aria-hidden="true"
                      viewBox="0 0 16 16"
                      className="size-3.5"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2.4"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    >
                      <path d="M3.5 8.5l3 3 6-7" />
                    </svg>
                  ) : (
                    <span className="size-4 animate-spinner rounded-full border-2 border-current/24 border-t-current" />
                  )}
                </span>
                {step}
              </li>
            );
          })}
        </ul>
        {t >= REPLY_AT && (
          <p
            className={cn(
              'chat-in max-w-[85%] self-start',
              cli ? 'text-xs font-semibold' : 'rounded-2xl rounded-bl-md px-4 py-2.5',
            )}
            style={{ backgroundColor: theme.reply, color: theme.replyText }}
          >
            {chat.reply}
          </p>
        )}
        {t >= NOTE_AT && (
          <p className="chat-in text-xs" style={{ color: theme.muted }}>
            {demo.note}
          </p>
        )}
      </div>
    </div>
  );
}

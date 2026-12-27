import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
  type RefObject,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { createPortal } from 'react-dom';
import { MENU_WORD_CLASS, menuItemClass } from '@/components/app-shell.tsx';
import { spokenAnswer } from '@/components/chat/answer.tsx';
import { ChatPanel } from '@/components/chat/chat-panel.tsx';
import { cardWords, problemWords } from '@/components/chat/words.ts';
import { Panda } from '@/components/deputy/panda.tsx';
import { HeaderChat, MenuEnd } from '@/components/header-aside.tsx';
import { ChatIcon } from '@/components/icons.tsx';
import { useSaying } from '@/components/setup/parts.tsx';
import { Sheet, SheetContent } from '@/components/ui/sheet.tsx';
import { copy, plural } from '@/copy/index.ts';
import { AI_QUERY_KEY } from '@/lib/api/ai.ts';
import { useAuth } from '@/lib/auth/index.ts';
import { rememberReturnTo } from '@/lib/auth/return-to.ts';
import type { ChatCard, Exchange } from '@/lib/chat/conversation.ts';
import { forgetConversations } from '@/lib/chat/kept.ts';
import { useChatEndpoint } from '@/lib/chat/service.ts';
import type { ChatEndpoint } from '@/lib/chat/stream.ts';
import { useChat } from '@/lib/chat/use-chat.ts';
import { followLink } from '@/lib/router.ts';
import { cn } from '@/lib/utils.ts';

/**
 * #857 (0036): the in-app chat, on every page of the signed-in app where the site has one: its
 * button in the menu, and its panel. Nothing at all elsewhere (prod), or until the site and the
 * person's ID are known.
 */
export function Chat({ email }: { email: string }) {
  const endpoint = useChatEndpoint();
  const auth = useAuth();
  const { data: userId } = useQuery({
    queryKey: ['user-id', email],
    queryFn: () => auth.userId(),
    staleTime: Infinity,
    enabled: Boolean(endpoint),
  });
  if (!endpoint || !userId) return null;
  return <ChatOf key={userId} endpoint={endpoint} userId={userId} />;
}

/** From here the panel is beside the page; narrower, over it (the page would have no room). */
const BESIDE = '(min-width: 1280px)';
/** How wide it is then: `w-(--chat-width)`, and as much room beside the page (SignedInLayout). */
const WIDTH = '400px';

function ChatOf({ endpoint, userId }: { endpoint: ChatEndpoint; userId: string }) {
  const text = copy.chat;
  const auth = useAuth();
  const queries = useQueryClient();
  const { spoken, say } = useSaying();
  const [open, setOpen] = useState(false);
  const beside = useBeside();
  // #1204: its button at the header's end from md up; on a phone, in the menu's bar at the foot.
  const button = useRef<HTMLButtonElement>(null);
  const barButton = useRef<HTMLButtonElement>(null);
  /** The button that opened it gets the focus back. */
  const opener = useRef<HTMLButtonElement | null>(null);
  const focusButton = () => (opener.current ?? button.current)?.focus();
  const heading = useRef<HTMLHeadingElement>(null);
  /** Closed by a link: the page it opens takes the focus, not the button. */
  const left = useRef(false);

  // Whoever used this tab before: theirs is not kept beside this person's.
  useEffect(() => forgetConversations(userId), [userId]);

  const onEnd = useCallback(
    (exchange: Exchange) => {
      // Read out once, whole: word by word would never be heard to the end.
      if (exchange.state === 'done') {
        const waiting = exchange.cards?.length ?? 0;
        const answer = spokenAnswer(exchange.answer, exchange.links);
        say(
          [`${text.deputy}: ${answer}`, waiting > 0 && plural(text.card.waiting, waiting)]
            .filter(Boolean)
            .join('\n'),
        );
      }
      if (exchange.state === 'stopped') say(text.stopped);
      if (exchange.state === 'failed') {
        say(problemWords(exchange.problem ?? { code: 'unknown' }).words);
        // It may be the key, or its agreement: what the panel says of them is read again.
        if (exchange.problem?.code.startsWith('chat-')) {
          void queries.invalidateQueries({ queryKey: AI_QUERY_KEY });
        }
      }
    },
    [say, queries],
  );
  const onCard = useCallback((card: ChatCard) => say(cardWords(card)), [say]);
  const chat = useChat(endpoint, userId, onEnd, onCard);

  const close = () => {
    setOpen(false);
    if (beside) focusButton();
  };

  const panel = (
    <>
      <ChatPanel
        chat={chat}
        heading={heading}
        onClose={close}
        onOpen={(event: MouseEvent<HTMLAnchorElement>, path) => {
          const here = window.location.pathname === path;
          followLink(event, path);
          // Left to the browser (a new tab): the chat stays as it is.
          if (!event.defaultPrevented) return;
          document.documentElement.scrollTop = 0;
          if (!beside) {
            left.current = true;
            setOpen(false);
          } else if (here) focusPage();
        }}
        onSignIn={() => {
          rememberReturnTo(`${window.location.pathname}${window.location.search}`);
          auth.signInAgain().catch(() => say(text.signInFailed));
        }}
        say={say}
      />
      {/* Inside the panel: over the page, a screen reader hears nothing outside it. */}
      <p role="status" className="sr-only">
        {chat.answering ? text.answering : spoken}
      </p>
    </>
  );

  return (
    <>
      {/* #1204: in the header, the deputy's face and "Ask your deputy" (on a phone, the face). */}
      <HeaderChat>
        <button
          ref={button}
          type="button"
          data-chat-entry=""
          aria-expanded={open}
          aria-label={copy.appHeader.chat}
          onClick={(event) => {
            opener.current = event.currentTarget;
            if (open) close();
            else setOpen(true);
          }}
          className="hidden min-h-11 shrink-0 cursor-pointer items-center gap-2 rounded-full border border-line bg-surface p-1 text-sm font-[650] text-ink outline-none hover:border-line-strong focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring aria-expanded:border-2 aria-expanded:border-green aria-expanded:bg-green-wash md:inline-flex md:pe-4"
        >
          <span
            aria-hidden="true"
            className="relative size-9 shrink-0 overflow-hidden rounded-full bg-paper ring-1 ring-line-soft max-[379px]:size-8"
          >
            <Panda className="absolute -top-0.5 left-1/2 size-14 -translate-x-1/2" />
            <span className="absolute end-0.5 bottom-0.5 size-2.5 rounded-full border-2 border-paper bg-green" />
          </span>
          <span>{copy.appHeader.chat}</span>
        </button>
      </HeaderChat>
      <MenuEnd>
        <button
          ref={barButton}
          type="button"
          data-chat-entry=""
          aria-expanded={open}
          onClick={(event) => {
            opener.current = event.currentTarget;
            if (open) close();
            else setOpen(true);
          }}
          className={cn(
            menuItemClass(),
            'w-full cursor-pointer bg-transparent aria-expanded:border-line aria-expanded:bg-surface aria-expanded:text-ink md:hidden',
          )}
        >
          <ChatIcon />
          <span className={MENU_WORD_CLASS}>{text.open}</span>
        </button>
      </MenuEnd>
      {beside ? (
        open && (
          <Beside heading={heading} onClose={close}>
            {panel}
          </Beside>
        )
      ) : (
        <Sheet open={open} onOpenChange={setOpen}>
          <SheetContent
            aria-labelledby="chat-title"
            aria-describedby={undefined}
            // The panel scrolls inside, so the box to write in stays in reach; at very large text
            // on a small phone, the whole of it does.
            className="flex w-screen flex-col sm:w-[min(500px,100vw)]"
            onOpenAutoFocus={(event) => {
              event.preventDefault();
              heading.current?.focus();
            }}
            onCloseAutoFocus={(event) => {
              event.preventDefault();
              if (left.current) focusPage();
              else focusButton();
              left.current = false;
            }}
          >
            {panel}
          </SheetContent>
        </Sheet>
      )}
    </>
  );
}

/** The page's title takes the focus, as it does when a page opens: also for the page already open. */
function focusPage() {
  document.querySelector<HTMLElement>('main h1')?.focus();
}

/** The panel beside the page, which makes room for it: the page stays in use. Escape closes it. */
function Beside({
  heading,
  onClose,
  children,
}: {
  heading: RefObject<HTMLHeadingElement | null>;
  onClose: () => void;
  children: ReactNode;
}) {
  useLayoutEffect(() => {
    const root = document.documentElement;
    root.style.setProperty('--chat-width', WIDTH);
    heading.current?.focus();
    return () => {
      root.style.removeProperty('--chat-width');
    };
  }, [heading]);
  return createPortal(
    <aside
      aria-labelledby="chat-title"
      onKeyDown={(event: KeyboardEvent) => {
        if (event.key === 'Escape') onClose();
      }}
      className="fixed inset-y-0 right-0 z-30 flex w-(--chat-width) flex-col overflow-y-auto border-l border-line bg-paper"
    >
      {children}
    </aside>,
    document.body,
  );
}

function useBeside(): boolean {
  return useSyncExternalStore(
    (onChange) => {
      const query = window.matchMedia(BESIDE);
      query.addEventListener('change', onChange);
      return () => query.removeEventListener('change', onChange);
    },
    () => window.matchMedia(BESIDE).matches,
  );
}

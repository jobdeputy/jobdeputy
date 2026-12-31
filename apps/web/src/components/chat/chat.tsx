import { useQuery, useQueryClient } from '@tanstack/react-query';
import { type MouseEvent, useCallback, useEffect, useState } from 'react';
import { MENU_WORD_CLASS, menuItemClass, openPlace } from '@/components/app-shell.tsx';
import { spokenAnswer } from '@/components/chat/answer.tsx';
import { ChatPage } from '@/components/chat/chat-page.tsx';
import { cardWords, problemWords } from '@/components/chat/words.ts';
import { MenuDeputy, MenuEnd } from '@/components/header-aside.tsx';
import { ChatIcon } from '@/components/icons.tsx';
import { ASK_PAGE, HOME_PAGE } from '@/components/jobs/tabs.ts';
import { useMenuClosed } from '@/components/menu-closed.ts';
import { LoadFailed, useSaying } from '@/components/setup/parts.tsx';
import { copy, plural } from '@/copy/index.ts';
import { AI_QUERY_KEY } from '@/lib/api/ai.ts';
import { useAuth } from '@/lib/auth/index.ts';
import { rememberReturnTo } from '@/lib/auth/return-to.ts';
import type { ChatCard, Exchange } from '@/lib/chat/conversation.ts';
import { forgetConversations } from '@/lib/chat/kept.ts';
import { useChatSite } from '@/lib/chat/service.ts';
import type { ChatEndpoint } from '@/lib/chat/stream.ts';
import { useChat } from '@/lib/chat/use-chat.ts';
import { navigate } from '@/lib/router.ts';
import { cn } from '@/lib/utils.ts';

/**
 * #857 (0036): the in-app chat, where the site has one: its link in the menu,
 * and (#1217) its page. It stays while the other pages are open, so an answer on its way still
 * arrives. Nothing at all elsewhere (prod): there its address opens the app's first page.
 */
export function Chat({
  email,
  path,
  name,
}: {
  email: string;
  /** The page shown. */
  path: string;
  name: string | undefined;
}) {
  const site = useChatSite();
  const endpoint = site.data;
  const auth = useAuth();
  const { data: userId } = useQuery({
    queryKey: ['user-id', email],
    queryFn: () => auth.userId(),
    staleTime: Infinity,
    enabled: Boolean(endpoint),
  });
  const here = path === ASK_PAGE.path;
  const none = endpoint === null;
  useEffect(() => {
    if (here && none) navigate(HOME_PAGE.path, { replace: true });
  }, [here, none]);
  if (none) return null;
  if (!endpoint || !userId) {
    if (!here) return null;
    return <Opening {...(site.isError ? { failed: site } : {})} />;
  }
  return <ChatOf key={userId} endpoint={endpoint} userId={userId} here={here} name={name} />;
}

/** Its page, until the site and the person's ID are known: a moment, or why it couldn't be read. */
function Opening({ failed }: { failed?: ReturnType<typeof useChatSite> }) {
  return (
    <section aria-label={copy.chat.title}>
      <h1 className="sr-only">{copy.chat.title}</h1>
      {failed ? (
        <LoadFailed
          error={failed.error}
          message={copy.chat.loadFailed}
          retry={copy.chat.retry}
          onRetry={() => void failed.refetch()}
          retrying={failed.isFetching}
        />
      ) : (
        <p className="m-0 text-sm text-ink-soft">{copy.chat.loading}</p>
      )}
    </section>
  );
}

function ChatOf({
  endpoint,
  userId,
  here,
  name,
}: {
  endpoint: ChatEndpoint;
  userId: string;
  /** Its page is open. */
  here: boolean;
  name: string | undefined;
}) {
  const closed = useMenuClosed();
  const text = copy.chat;
  const auth = useAuth();
  const queries = useQueryClient();
  const { spoken, say } = useSaying();
  // Kept here, not in the box: still there after a look at another page.
  const [draft, setDraft] = useState('');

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
        // It may be the key, or its agreement: what the page says of them is read again.
        if (exchange.problem?.code.startsWith('chat-')) {
          void queries.invalidateQueries({ queryKey: AI_QUERY_KEY });
        }
      }
    },
    [say, queries],
  );
  const onCard = useCallback((card: ChatCard) => say(cardWords(card)), [say]);
  const chat = useChat(endpoint, userId, onEnd, onCard);

  const link = {
    href: ASK_PAGE.path,
    'aria-current': here ? ('page' as const) : undefined,
    onClick: (event: MouseEvent<HTMLAnchorElement>) => openPlace(event, ASK_PAGE.path),
  };
  return (
    <>
      {/* #1204: from md up, after the Dashboard in the side menu; on a phone, last in the bar. */}
      <MenuDeputy>
        <a
          {...link}
          className={cn(menuItemClass({ current: here }), closed && 'justify-center px-0')}
          title={closed ? copy.sideMenu.deputy : undefined}
        >
          <ChatIcon />
          <span className={cn(closed && 'sr-only')}>{copy.sideMenu.deputy}</span>
        </a>
      </MenuDeputy>
      <MenuEnd>
        <a
          {...link}
          data-chat-entry=""
          className={cn(menuItemClass({ current: here }), 'md:hidden')}
        >
          <ChatIcon />
          {/* One name everywhere ("Ask deputy"); on the narrowest phones the bar has room for
              "Ask" only, the rest still read out. */}
          <span className={MENU_WORD_CLASS}>
            {text.openShort}
            <span className="max-[379px]:sr-only"> {text.openRest}</span>
          </span>
        </a>
      </MenuEnd>
      {here && (
        <ChatPage
          chat={chat}
          name={name}
          draft={draft}
          onDraft={setDraft}
          onOpen={openPlace}
          onSignIn={() => {
            rememberReturnTo(ASK_PAGE.path);
            auth.signInAgain().catch(() => say(text.signInFailed));
          }}
          say={say}
        />
      )}
      {/* On every page: an answer that ends while another is open is still heard. */}
      <p role="status" className="sr-only">
        {chat.answering ? text.answering : spoken}
      </p>
    </>
  );
}

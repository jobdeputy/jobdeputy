import { useQuery } from '@tanstack/react-query';
import { createContext, useContext, useMemo } from 'react';
import { createFakeChat, fakeChatOn } from '@/lib/api/fake-chat.ts';
import { siteConfig, testBuildApi } from '@/lib/api/index.ts';
import { type Auth, useAuth } from '@/lib/auth/index.ts';
import type { ChatEndpoint } from './stream.ts';

/**
 * #857 (0036): the in-app chat where the site has one: `/config.json` names its address (not in
 * prod). Null anywhere else, and nothing of the chat shows. The unit tests give their own through
 * `ChatContext`.
 */
export type ReadChat = () => Promise<ChatEndpoint | null>;
export const ChatContext = createContext<ReadChat | null>(null);

function readChat(auth: Auth): ReadChat {
  // The test build's, where its switch turns the chat on (the production build leaves it out).
  if (import.meta.env.MODE === 'e2e') {
    const api = testBuildApi(auth);
    return async () => (api && fakeChatOn() ? createFakeChat({ api }) : null);
  }
  return async () => {
    const url = (await siteConfig())?.chat?.url;
    return url ? { url, fetch: (...request) => fetch(...request) } : null;
  };
}

/** The read of whether the site has a chat: null where it has none. */
export function useChatSite() {
  const provided = useContext(ChatContext);
  const auth = useAuth();
  const read = useMemo(() => provided ?? readChat(auth), [provided, auth]);
  // Public: the same for everyone, so it is read once for the page. After a failed read the page
  // asks again on a focus or a reconnect.
  return useQuery({ queryKey: ['chat-endpoint'], queryFn: read, staleTime: Infinity });
}

/** The chat's endpoint; null or undefined where there is none, or until that is known. */
export function useChatEndpoint(): ChatEndpoint | null | undefined {
  return useChatSite().data;
}

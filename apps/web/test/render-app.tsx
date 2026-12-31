import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import { App } from '../src/App.tsx';
import type { ApiClient } from '../src/lib/api/client.ts';
import { createFakeApi } from '../src/lib/api/fake.ts';
import { ApiContext } from '../src/lib/api/index.ts';
import { ApplicationNotesContext } from '../src/lib/application-notes.ts';
import { createFakeAuth } from '../src/lib/auth/fake.ts';
import { type Auth, AuthContext } from '../src/lib/auth/index.ts';
import { ChatContext, type ReadChat } from '../src/lib/chat/service.ts';
import { ExtensionContext, type ExtensionLink } from '../src/lib/extension.ts';
import { PutAsideContext } from '../src/lib/put-aside.ts';
// The signed-in pages, which the app imports when it first shows them: read here, before any test
// begins. Read cold inside a file's first test, they used up its first wait on a busy machine (#856).
import '../src/components/signed-in-pages.tsx';

/** #855: the Dashboard's title, the greeting for the time of day here: where the app opens. */
export const DASHBOARD_TITLE = /^Good (morning|afternoon|evening)[,.]/;

/**
 * Renders the app with in-memory authentication and API (no Cognito, no network) and waits until
 * it has checked the session and shown its first page. Each render gets its own query cache.
 */
export async function renderApp(
  auth: Auth = createFakeAuth(),
  options: Parameters<typeof render>[1] = {},
  api: ApiClient = createFakeApi({ delay: 0 }),
  {
    waitForPage = true,
    extension = null,
    chat = async () => null,
    notes = false,
    putAside = false,
  }: {
    waitForPage?: boolean;
    extension?: ExtensionLink | null;
    /** #857: the in-app chat; none unless a test gives one, as in prod. */
    chat?: ReadChat;
    /** #1021: a note on each application; none unless a test says so, as in prod. */
    notes?: boolean;
    /** #1037: a job can be put aside; not unless a test says so, as in prod. */
    putAside?: boolean;
  } = {},
) {
  const queries = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = render(
    <QueryClientProvider client={queries}>
      <AuthContext.Provider value={auth}>
        <ApiContext.Provider value={api}>
          <ChatContext.Provider value={chat}>
            <ApplicationNotesContext.Provider value={notes}>
              <PutAsideContext.Provider value={putAside}>
                <ExtensionContext.Provider value={extension}>
                  <App />
                </ExtensionContext.Provider>
              </PutAsideContext.Provider>
            </ApplicationNotesContext.Provider>
          </ChatContext.Provider>
        </ApiContext.Provider>
      </AuthContext.Provider>
    </QueryClientProvider>,
    options,
  );
  if (waitForPage) await screen.findByRole('heading', { level: 1 });
  return Object.assign(view, { queries });
}

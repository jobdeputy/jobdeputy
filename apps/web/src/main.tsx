// First, before any schema is made.
import '@jobdeputy/shared/no-eval';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App.tsx';
import { markReads } from './lib/mark-reads.ts';
import { watchErrors } from './lib/report-context.ts';
import { keepScrollLock } from './lib/scroll-lock.ts';

const root = document.getElementById('root');
if (!root) {
  throw new Error('The #root element is missing from index.html.');
}

const queryClient = new QueryClient();
if (import.meta.env.MODE === 'e2e') markReads(queryClient);
keepScrollLock();
// #164: the last errors, for a report of a problem.
watchErrors();

createRoot(root).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <App />
    </QueryClientProvider>
  </StrictMode>,
);

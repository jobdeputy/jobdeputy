import { useQuery } from '@tanstack/react-query';
import { createContext, useContext } from 'react';
import { siteConfig } from '@/lib/api/index.ts';

/**
 * #1021: whether an application has a note here: where the site's `/config.json` says so (not in
 * prod yet), and in the test build. The unit tests give their own through this context.
 */
export const ApplicationNotesContext = createContext<boolean | null>(null);

const read = async () =>
  import.meta.env.MODE === 'e2e' || (await siteConfig())?.applicationNotes === true;

/** False too until it is known, or while it can't be read: then nothing of the note shows. */
export function useApplicationNotes(): boolean {
  const provided = useContext(ApplicationNotesContext);
  const { data } = useQuery({
    queryKey: ['application-notes'],
    queryFn: read,
    enabled: provided === null,
    staleTime: Infinity,
  });
  return provided ?? data ?? false;
}

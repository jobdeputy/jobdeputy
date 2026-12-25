import { useQuery } from '@tanstack/react-query';
import { createContext, useContext } from 'react';
import { siteConfig } from '@/lib/api/index.ts';

/**
 * #1037: whether a job can be put aside here ("Not for me"): where the site's `/config.json` says
 * so (not in prod yet), and in the test build. The unit tests give their own through this context.
 */
export const PutAsideContext = createContext<boolean | null>(null);

const read = async () => import.meta.env.MODE === 'e2e' || (await siteConfig())?.putAside === true;

/** False too until it is known, or while it can't be read: then nothing of it shows. */
export function usePutAside(): boolean {
  const provided = useContext(PutAsideContext);
  const { data } = useQuery({
    queryKey: ['put-aside-on'],
    queryFn: read,
    enabled: provided === null,
    staleTime: Infinity,
  });
  return provided ?? data ?? false;
}

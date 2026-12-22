import { useQuery } from '@tanstack/react-query';
import { SITE_ORIGIN } from '@/components/public/public-paths.ts';
import { type McpConnect, PROD_CONNECT, readMcpConnect } from '@/lib/config.ts';

/**
 * The connect values a public page shows (help, and #788 the Claude guide), from the site's public
 * config. No retry or error state of its own: without values, the page says where to find them.
 * On prod the values are known at once: added when the config answers, the steps pushed the rest
 * of the page down as it was being read.
 */
export function useConnect(read: () => Promise<McpConnect | null> = readMcpConnect): {
  /** The values; null where the site has no assistant server, or while they load off prod. */
  connect: McpConnect | null;
  pending: boolean;
} {
  const values = useQuery({
    queryKey: ['mcp-connect'],
    queryFn: read,
    staleTime: Infinity,
    retry: false,
  });
  const connect =
    values.data !== undefined
      ? values.data
      : window.location.origin === SITE_ORIGIN
        ? PROD_CONNECT
        : null;
  return { connect, pending: values.isPending };
}

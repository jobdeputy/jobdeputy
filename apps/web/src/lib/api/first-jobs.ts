import type { JobSponsorship } from '@jobdeputy/shared/catalog-job';
import { useQuery } from '@tanstack/react-query';
import { useApi } from './index.ts';
import { useRoles } from './roles.ts';

/** #548: an open job the shared catalog holds (`GET /me/first-jobs`; not the person's yet). */
export interface FirstJob {
  title: string;
  companyName: string;
  /** The employer's own page for it. */
  jobUrl: string;
  locations: string[];
  workplace?: string;
  postedAt?: string;
  sponsorship?: JobSponsorship;
  /** A credit the job's source requires shown. */
  credit?: string;
}

/**
 * The first jobs, for the job titles as they are now: read again when those change. No titles, no
 * read. An extra: a read that fails is not tried again, nor shown.
 */
export function useFirstJobs() {
  const api = useApi();
  const titles = useRoles().data?.map((role) => `${role.roleId}:${role.version}`);
  return useQuery({
    queryKey: ['first-jobs', titles],
    queryFn: async () => (await api.request<{ jobs: FirstJob[] }>('GET', '/me/first-jobs')).jobs,
    enabled: titles !== undefined && titles.length > 0,
    staleTime: 5 * 60 * 1000,
    refetchOnWindowFocus: false,
    retry: false,
  });
}

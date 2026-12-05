import { ADMIN_INVITES_PATH, type InviteResult, type InvitesView } from '@jobdeputy/shared/admin';
import { useQuery } from '@tanstack/react-query';
import { useAuth } from '../auth/index.ts';
import { type ApiClient, ApiError, useApi } from './index.ts';

export type { InviteResult, InvitesView };

export const INVITES_QUERY_KEY = ['admin-invites'] as const;

/** #324: the private beta's invited addresses (admins only). */
export function useInvites() {
  const api = useApi();
  return useQuery({
    queryKey: INVITES_QUERY_KEY,
    queryFn: () => api.request<InvitesView>('GET', ADMIN_INVITES_PATH),
    retry: (failures, error) =>
      failures < 1 && error instanceof ApiError && error.kind === 'offline',
  });
}

/** Invites `email` (and emails it): the address is invited even when the email couldn't go. */
export function invite(api: ApiClient, email: string): Promise<InviteResult> {
  return api.request<InviteResult>('POST', ADMIN_INVITES_PATH, { email });
}

/** Takes `email` off the list: it can no longer create an account. */
export function removeInvite(api: ApiClient, email: string): Promise<InvitesView> {
  return api.request<InvitesView>(
    'DELETE',
    `${ADMIN_INVITES_PATH}?email=${encodeURIComponent(email)}`,
  );
}

/**
 * #324: whether the signed-in person is an admin, from their own token (the nav's Admin page).
 * Only for showing: the API refuses anyone else. Asked again on a connection problem.
 */
export function useIsAdmin(email: string): boolean {
  const auth = useAuth();
  const { data } = useQuery({
    queryKey: ['is-admin', email],
    queryFn: () => auth.isAdmin(),
    staleTime: 10 * 60_000,
    retry: 1,
  });
  return data === true;
}

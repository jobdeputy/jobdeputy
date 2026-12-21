import {
  type CognitoIdentityProviderClient,
  ListUsersInGroupCommand,
} from '@aws-sdk/client-cognito-identity-provider';
import { PREMIUM_GROUP } from '@jobdeputy/shared/auth';

/** As the other settings: a change of tier counts within 5 minutes. */
const MEMBERS_CACHE_MS = 5 * 60_000;

/**
 * #551: who is premium, for a worker. The tier is a Cognito group (#74), which a request reads
 * from its token; a worker has no token, so it lists the group (60 a page, so few calls), kept 5
 * minutes. IDs only.
 */
export function premiumMembers(
  cognito: Pick<CognitoIdentityProviderClient, 'send'>,
  userPoolId: string,
  now: () => number = Date.now,
): () => Promise<ReadonlySet<string>> {
  let cached: { at: number; ids: Set<string> } | undefined;
  return async () => {
    if (cached && now() - cached.at < MEMBERS_CACHE_MS) return cached.ids;
    const ids = new Set<string>();
    let next: string | undefined;
    do {
      const page = await cognito.send(
        new ListUsersInGroupCommand({
          UserPoolId: userPoolId,
          GroupName: PREMIUM_GROUP,
          ...(next ? { NextToken: next } : {}),
        }),
      );
      for (const user of page.Users ?? []) {
        const sub = user.Attributes?.find((attribute) => attribute.Name === 'sub')?.Value;
        if (sub) ids.add(sub);
      }
      next = page.NextToken;
    } while (next);
    cached = { at: now(), ids };
    return ids;
  };
}

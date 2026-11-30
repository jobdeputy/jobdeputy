# 0025: Google sign-in on managed login, its secret in SSM, accounts linked by verified email

- **Status:** Accepted
- **Date:** 2026-11-29
- **Task:** #31

## Context

People should be able to sign in with Google beside email and password (#31). Since [0021](0021-one-sign-in-through-managed-login.md), the web app, the extension and the MCP client all sign in on Cognito managed login at `auth.<site>`, so a provider added to the pool shows up as a button there for all three. The redirect is a navigation to `auth.<site>`, so the site's CSP doesn't change.

Three things needed deciding:

- **Which providers.** Google is a built-in social provider, inside the pool's 10,000 free monthly users. LinkedIn has no built-in provider and goes in as OIDC: those users get 50 free monthly users across the account, then $0.015 each, and a local user linked to one counts the same way.
- **Where the client secret lives.** Cognito needs the Google client secret in the provider's settings. CloudFormation's `ssm-secure` references don't support `AWS::Cognito::UserPoolIdentityProvider`. A Secrets Manager reference does, but at about $0.40 a secret a month it costs money while idle, which [0005](0005-pre-launch-cost-guardrails.md) rules out.
- **One account per person.** Out of the box, Google sign-in with an email that already has a password makes a second, empty account (a new `sub`).

## Decision

1. **Google now; LinkedIn later**, once its OIDC cost is acceptable. It's the same work again: one more provider.
2. **The secret is an SSM SecureString** (standard tier, the AWS managed key: free, encrypted at rest), written by `scripts/google-sign-in.sh`, which asks for it without showing it. A deploy-time custom resource (`apps/api/src/google-sign-in-provider.ts`, through the CDK `Provider` framework) reads it and creates or updates the pool's Google provider.
   - The template carries only the parameter's name. The function never logs the value or returns it.
   - The function may read that one parameter and change only its own pool's providers.
   - It runs again when the client ID or the revision parameter changes (the script writes a new revision each run).
   - Scopes `openid email`; mapped attributes `email`, `email_verified` (and `username` = `sub`). Nothing else from Google is kept.
3. **Linked by verified email**, in the pre-sign-up trigger:
   - A first Google sign-in needs `email_verified` from Google.
   - When the pool has one confirmed account with that verified address, Google is linked to it (`AdminLinkProviderForUser`, `Cognito_Subject`). The attempt then stops with a known message, and the web app signs in with Google again by itself, once. The person reaches their own account and data.
   - An unconfirmed, unverified or duplicated account is never linked. The refusal is said in the web app's own words, never in the text that came back.
   - A password sign-up for an address that already signs in only with Google is refused ("Use Continue with Google").
4. **On only where its Google OAuth client lists the stack's sign-in address** (`https://<sign-in domain>/oauth2/idpresponse`):
   - Shared stacks: `googleSignIn` in `infra/config/web.ts`, set after the script has run.
   - Personal stacks: `-c googleSignIn=on`, for a by-hand check.
   - PR stacks: never.

## Consequences

- The trigger's role may `ListUsers` and `AdminLinkProviderForUser` on its own pool, in a policy attached after the pool (the function's default policy would make the pool depend on itself).
- Account deletion is unchanged: `AdminDeleteUser` removes a linked Google identity with its account, and a Google-only user is a pool user like any other.
- Rotating the secret: run the script again, then deploy.
- If a deploy runs with Google on but the parameters missing, the deploy fails, and nothing is half made.
- The managed login page shows "Continue with Google" for the web app, the extension and Claude (MCP) alike.

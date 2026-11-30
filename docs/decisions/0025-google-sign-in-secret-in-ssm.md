# 0025: Google sign-in on managed login, its secret in SSM, accounts linked by verified email

- **Status:** Accepted
- **Date:** 2026-11-29
- **Task:** #31

## Context

People should be able to sign in with Google beside email and password (#31). Since [0021](0021-one-sign-in-through-managed-login.md), the web app, the extension and the MCP client all sign in on Cognito managed login at `auth.<site>`, so a provider added to the pool shows up as a button there for any of them that lists it. The redirect is a navigation to `auth.<site>`, so the site's CSP doesn't change.

Three things needed deciding:

- **Which providers.** Google is a built-in social provider, inside the pool's 10,000 free monthly users. LinkedIn has no built-in provider and goes in as OIDC: those users get 50 free monthly users across the account, then $0.015 each, and a local user linked to one counts the same way.
- **Where the client secret lives.** Cognito needs the Google client secret in the provider's settings. CloudFormation's `ssm-secure` references don't support `AWS::Cognito::UserPoolIdentityProvider`. A Secrets Manager reference does, but at about $0.40 a secret a month it costs money while idle, which [0005](0005-pre-launch-cost-guardrails.md) rules out.
- **One account per person.** Out of the box, Google sign-in with an email that already has a password makes a second, empty account (a new `sub`).

## Decision

1. **Google now; LinkedIn later**, once its OIDC cost is acceptable. It's the same work again: one more provider.
2. **The secret is an SSM SecureString** (standard tier, the AWS managed key: free, encrypted at rest), written by `scripts/google-sign-in.sh`, which asks for it without showing it. A deploy-time custom resource (`apps/api/src/google-sign-in-provider.ts`, through the CDK `Provider` framework) reads it and creates or updates the pool's Google provider.
   - The template carries only the parameter's name. The function never logs the value or returns it.
   - The function may read that one parameter and change only its own pool's providers.
   - It runs again when the client ID or the revision changes. The revision is the secret's SSM version, written by the script, and the function reads that version, so a rolled-back deploy gets the old client ID with the old secret.
   - Scopes `openid email`; mapped attributes `email`, `email_verified` (and `username` = `sub`). Nothing else from Google is kept.
3. **Linked by verified email**, in the pre-sign-up trigger:
   - A first Google sign-in needs `email_verified` from Google.
   - When the pool has one confirmed account with that verified address, Google is linked to it (`AdminLinkProviderForUser`, `Cognito_Subject`). The attempt then stops with a known message, and the web app signs in with Google again by itself, once. The person reaches their own account and data.
   - An account that isn't confirmed and verified, or one of several with the address, is never linked. A sign-up that never got its email code doesn't block the address's owner, since anyone can start one: Google proved the address, so the unconfirmed sign-up (never signed in, so holding no data) is removed and the owner gets one account. A run that Cognito retries after a timeout finds the identity already linked and says "linked". If linking fails, the person is told to use their password. The refusal is said in the web app's own words, and only for a sign-in under way, never in the text that came back. The pool matches email in any case, so a password account typed in capitals is found.
   - A password sign-up for an address that already signs in only with Google is refused ("Use Continue with Google"). That lookup runs only where the pool has Google, and lets the sign-up in when it fails (throttled, slow).
   - The refusals' texts are ASCII only, so they survive in Cognito's `error_description`.
4. **On every client** (web, extension, Claude via MCP), so an account made with Google can sign in everywhere. Only the web app signs in again by itself after a first link. The extension and Claude say the sign-in failed, and the next try works. Proper handling there is #222.
5. **On only where its Google OAuth client lists the stack's sign-in address** (`https://<sign-in domain>/oauth2/idpresponse`):
   - Shared stacks: `googleSignIn` in `infra/config/web.ts`, set after the script has run.
   - Personal stacks: `-c googleSignIn=on`, for a by-hand check.
   - PR stacks: never.

## Consequences

- Where Google is on, the trigger's role may `ListUsers`, `AdminLinkProviderForUser`, `AdminGetUser` and `AdminDeleteUser` (unconfirmed sign-ups only, in code) on its own pool. The policy is attached after the pool, because the function's default policy would make the pool depend on itself. Elsewhere it has none of them.
- **An exception to "accounts are deleted only through `DELETE /me`"** (CLAUDE.md, the deletion runbook): the trigger removes an unconfirmed sign-up that Google's proof of the address replaces. It never got its email code, so it never signed in and has no data to leave behind.
- The deploy Lambda waits for the pool's resource server, so that change and Google's come one at a time. It retries a busy or throttled pool, up to 5 times over about 20 s.
- The pre-sign-up trigger can make up to three Cognito calls on a first Google sign-in, inside Cognito's 5 s limit. A run Cognito retries after a timeout finds the link already made.
- Account deletion is unchanged: `AdminDeleteUser` removes a linked Google identity with its account, and a Google-only user is a pool user like any other.
- Rotating the secret: run the script again, then deploy.
- If a deploy runs with Google on but the parameters missing, the deploy fails, and nothing is half made.
- Managed login shows "Continue with Google" to the web app, the extension and Claude alike.

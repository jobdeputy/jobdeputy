# 0022: One sign-in lasts 30 days for both the web app and the extension, and one sign-out ends both

- **Status:** Accepted
- **Date:** 2026-11-28
- **Task:** #120

## Context

[0021](0021-one-sign-in-through-managed-login.md) gave the web app and the extension one managed login page and one session. Cognito reuses that session (its "single sign-on session") for only an hour by default. Each client, though, keeps its own refresh token for 30 days, and the extension's tokens are gone whenever the browser closes. So after the first hour, signing in on one side doesn't sign the other in, and people sign in twice.

Sign-out was one-sided too. Signing out on the site left the extension signed in with its own tokens. Signing out in the extension left managed login's session, so the site could sign straight back in.

## Options considered

1. **Session tracking, the SSO session as long as the refresh tokens (chosen).** Turn on Cognito's user session tracking for the pool, available on the Essentials plan we're already on. Give each managed-login client 30 days of SSO session reuse (`SSOSession.MaxValidityMinutes`). Each client still gets its own tokens, and nothing passes tokens between them.
2. **Hand the web app's tokens to the extension.** The site already talks to the extension. Refused: the extension's tokens carry only `openid email` and its routes are limited ([0020](0020-browser-extension-sign-in-and-permissions.md)). A web token would bypass both.
3. **Keep an hour, and have the site prompt the extension to sign in.** That still asks for the password after an hour.

## Decision

- **Infra (`infra/lib/constructs/auth.ts`):**
  - `AWS::Cognito::UserPoolSessionConfigurationAttachment` turns session tracking on, keeping Cognito's cap of 20 token sessions per user.
  - `AWS::Cognito::UserPoolClientSessionConfigurationAttachment` sets each managed-login client (web, extension) to `SSO_SESSION` (30 days, which is also the refresh tokens' life).
- **Sign-in:** after the site finishes a sign-in, it tells the extension (`site-signed-in`, a message of its type alone over the existing `externally_connectable` channel). The extension then lifts its own "signed out here" mark and signs itself in without a window, following the site's account if it held another one. The site's passive `hello` still never starts a sign-in.
- **Sign-out, from the site:** the site tells the extension (`site-signed-out`) and waits up to 1.5 s for it, so the extension signs itself out (below). The site then signs out as before: it revokes its own refresh token and goes through managed login's `/logout`. It never signs out globally, which would end the person's sessions on every other device too.
- **Sign-out, from the extension, amended 2026-11-28 after trying it** (the user: one sign-out signs out both, both ways):
  - The extension records when the person signs out there themselves (`signedOutAt`, `storage.local`; never for a sign-out the site made), and `hello` reports it, still passive.
  - The site keeps when it last signed in itself (`jobdeputy.signedInAt`). When it next asks the extension (on focus, and every 10 s while the page is in view) and the extension's sign-out is newer, the site signs itself out.
  - After the site's sign-out, the extension also forgets the last email, so its popup offers plain Sign in rather than "Continue as".
- **Sign-in, from the extension, amended 2026-11-28 (#152, the user found it missing):** `hello` also says when the extension signed in (`signedInAt`). While the site is signed out and that is newer than the site's own last sign-out (`jobdeputy.signedOutAt`, recorded on every site sign-out), the site signs itself in **without a page**: Amplify `signInWithRedirect` with `prompt: 'NONE'`, answered at once from the shared session. Each side still gets its own tokens. Each extension sign-in is followed once, by any tab (`jobdeputy.followedSignIn`), never while the sign-in drawer is in use. A try that can't sign in (`login_required`) comes back quietly (`jobdeputy.quietReturn`, read once). Only an extension sign-in newer than both the site's last sign-out and its last sign-in is followed, one tab at a time (Web Locks). Known limit: if the browser's storage refuses to record a site sign-out, that sign-out is remembered only until the page reloads.
- **Sign-out, from the extension (as first built):** the extension revokes its refresh token with Cognito's `RevokeToken` and `RevokeAssociatedSessions: LINKED`, at the Cognito API named by its own token's issuer (only `cognito-idp.<region>.amazonaws.com`). That ends the SSO session it came through. If the call is refused, it falls back to `/oauth2/revoke`. The site keeps its own tokens until they run out or it signs out.

## Why

People sign in once a month, not once an hour, and still get two sets of tokens with separate scopes. Neither client can do more than before.

## Consequences

- A shared session that lasts longer means a browser left signed in stays usable for longer. That's the same trade-off the refresh tokens already make.
- After the extension's own Sign out, **Continue as {email}** asks for the password again, because managed login no longer remembers the person.
- If the site signs in as a different account from the one the extension holds, the extension follows it: it signs in again without a window and revokes the session it replaces.
- The site tells the extension to sign out before its own sign-out, because `/logout` leaves the page. If the site's sign-out then fails, the extension is signed out while the site is still signed in.
- Session tracking and the linked revoke are new in Cognito (the AWS SDK added them in late 2026).
  - Checked on the personal stack: both resource types deploy.
  - Checked by hand, in a browser with the extension:
    - The other side signs in silently more than an hour after the first sign-in.
    - After the extension's Sign out, the site's next sign-in asks for the password.
    - The site's own tokens survive the extension's Sign out. If `LINKED` revokes them too, this record changes.

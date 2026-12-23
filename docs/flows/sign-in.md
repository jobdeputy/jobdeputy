# Flow: signing in to the web app (#111)

The web app signs in through Cognito **managed login** at `auth.<site>` (`auth.dev.jobdeputy.com`), the page the browser extension uses too, so one sign-in serves both: each client still gets its own tokens. Decision: [0021](../decisions/0021-one-sign-in-through-managed-login.md). The extension's side: [extension.md](extension.md).

- **Task:** [#111](https://github.com/jobdeputy/jobdeputy/issues/111). Infra: PR A (#112). The web app: PR B (#113). The extension's silent sign-in: PR C.
- **Keep it true:** a PR that changes this flow updates this file.

## Signing in or creating an account

```mermaid
sequenceDiagram
  participant A as Web app<br/>(dev.jobdeputy.com)
  participant S as localStorage
  participant L as Managed login<br/>(auth.dev.jobdeputy.com)
  A->>A: Sign in / Get started free
  A->>A: the handoff screen at once (#434)
  A->>S: PKCE verifier, state (Amplify)
  A->>L: /oauth2/authorize (sign in) or /signup (new account)<br/>code, PKCE S256, scope openid email aws.cognito.signin.user.admin
  Note over L: sign in, create an account, confirm the email,<br/>reset a password: all on this page.<br/>Its session cookie also lets the extension in.
  L-->>A: /auth/callback?code&state
  A->>L: POST /oauth2/token (code + verifier)
  L-->>A: access, ID, refresh tokens
  A->>S: the session (Amplify's keys)
  A->>A: replace the address with the page asked for (#180) or /, show the person's page
```

- `config.json` (from the site's cell) names the pool, the web client and `authDomain`; the site's CSP lets the app call that origin (token, revoke).
- **Sign in and Get started free (#408):** both go straight to managed login, sign-in and sign-up, with nothing of ours in between but the handoff screen (#434: `components/landing/sign-in-handoff.tsx`, the boot loader's paper and logo with "Taking you to sign in…", shown the moment of the click, taking no further clicks, gone if the leaving fails or the page comes back from the back/forward cache); Amplify's code is fetched while the landing is idle (`Auth.prepare`), so the click leaves sooner. One that can't start, or comes back unfinished, says why in a bar on the landing, with Try again (the same way in) and Dismiss. Our pages never hold an email or password: managed login asks for both, and keeps passwords, codes, resets and Google. A new account then goes through its set-up (`components/setup/get-started.tsx`): two screens (#852): the résumé with the terms (a link to `/terms`), then what was read in it, to confirm or change (job titles, level, country, the right to work there, job-tip emails; the name when the résumé gives none), with everything else that will be saved from the résumé listed in a closed "Everything else I read" (#473: nothing is saved that wasn't shown). Show me jobs saves it all, the profile last, since a saved profile is what ends the set-up, and the app opens on Today (#855). Report a problem is hidden meanwhile; Sign out stays.
- Finishing waits for Amplify's own word that the code exchange is done (its Hub), up to 60 s, then lets the session say: a session read alone waits only 5 minutes after leaving, too short for a new account's email code. With no exchange under way (Amplify's `inflightOAuth` mark: Back or Forward to an old return address, or one the browser's back-forward cache cancelled) the session says at once; an error with no code fails at once. Anyone already signed in stays signed in whatever the return says.
- A session left from before that blocks a new sign-in is forgotten here only (no `/logout`, which would race the page's own leaving).
- A sign-in that comes back unfinished (`?error=`, or no sign-in to finish) shows the bar saying so; Try again goes the same way in (log in or create an account, kept in sessionStorage). Back from the sign-in page brings the landing page back with its button ready.
- Back from the callback is a fresh page load: focus starts at the top, as on any load.
- **The page asked for (#180):** opened signed out at one of the app's pages (a job's link, `/matches/<jobId>`), its address (path, query and fragment) is kept in sessionStorage (`jobdeputy.return-to`) before the landing takes the address to `/`; a reload of the landing keeps it, a signed-in load or one at another address forgets it, and a sign-in that finishes lands there, once. Only an app page's path is kept (`isAppPage`); when followed, it is checked again: one leading slash, no `//` or `\`, the same origin, and an app page, so no other site's address can come back from it (no open redirect).
- **Otherwise** a sign-in, and a set-up just finished, opens Today (`/today`, #855), as does an address that is no page (`HOME_PAGE`).
- The person's email comes from the ID token (`email` scope); managed login gives no login ID.

## Continue with Google (#31)

Where a stack has Google on ([0025](../decisions/0025-google-sign-in-secret-in-ssm.md)), managed login shows **Continue with Google** to the web app, the extension and Claude (MCP) alike. The web app and the extension sign in again by themselves after a first link ([extension.md](extension.md), #222). Claude (MCP) runs its own sign-in, so it says the first try failed, and the next one works.

```mermaid
sequenceDiagram
  participant A as Web app
  participant L as Managed login
  participant G as Google
  participant T as Pre-sign-up trigger
  A->>L: /oauth2/authorize
  L->>G: Continue with Google (scopes openid email)
  G-->>L: /oauth2/idpresponse (email, email_verified)
  Note over L,T: first Google sign-in only
  L->>T: PreSignUp_ExternalProvider
  alt email not verified by Google
    T-->>L: refuse (unverified)
  else a confirmed account has the verified address
    T->>T: AdminLinkProviderForUser (Cognito_Subject)
    T-->>L: stop: "linked"
    L-->>A: /auth/callback?error_description=…linked…
    A->>L: once: signInWithRedirect({ provider: 'Google' })
  else no account has it
    T-->>L: admit (a new account)
  end
  L-->>A: /auth/callback?code&state
```

- A sign-up that never got its email code doesn't block Google: Google proved the address, so that unconfirmed sign-up is removed and the owner gets one account. An account that isn't ready (its email unverified, or a password to change or reset), or a link that fails, is told to use the password.
- A refusal comes back as `error_description`, and counts only for a sign-in under way here (Amplify's `inflightOAuth` mark), so a crafted link sends no one to Google. The web app says it in its own words for the refusals it knows (`lib/auth/refusal.ts`), and as "Sign-in didn't finish" for anything else. The text that came back is never shown.
- After a link, the app leaves the callback's address, then signs in with Google again by itself, once (`jobdeputy.google-relink` in sessionStorage: a time, taken as under way for 2 minutes, cleared by any other return; storage that can't be read means no retry, never a blank page). A second "linked" is said in its own words, never tried in a loop.
- A password sign-up for an address that already signs in only with Google is refused on managed login itself ("Use Continue with Google").
- **Invite-only (#321, prod's closed private beta):** where `INVITE_ONLY` is on (prod only), the trigger refuses any new account, by password or Google, whose address isn't on the invite list (`/jobdeputy/<stack>/sign-up-invites`, a SecureString written by an admin on the app's Admin page (#324: `/admin/invites`, which emails the invitee from `admin@jobdeputy.com`) or by `scripts/sign-up-invites.sh`, read on every sign-up). This check comes before any account is looked up or linked. A list that is missing, empty or unreadable refuses everyone. Admin-created users (the monitor) aren't gated. The trigger runs only when an account is created or a first Google sign-in joins one, so taking an address off never locks out an existing account's password (only a first Google sign-in to it). The web app says "private beta, by invitation only" after a refused Google sign-in; managed login shows the same text for a refused password sign-up.
- The pool's Google provider is made at deploy time from SSM (`/jobdeputy/<stack>/google-sign-in/*`, the secret a SecureString), by `apps/api/src/google-sign-in-provider.ts`.

## Signing out

Sign out first tells the extension (`site-signed-out`, #120), so it signs itself out too. The extension's sign-out ends managed login's shared session ([0022](../decisions/0022-shared-sign-in-lasts-as-long-as-the-tokens.md)). The site then forgets its tokens (revoking its refresh token) and goes through managed login's `/logout`, back to the site's home. This browser only: the person's other devices stay signed in. Signing in to the extension signs the site in too (#152): while signed out, the site asks the extension (on focus, and every 10 s while in view), and when its `signedInAt` is newer than the site's own last sign-out and last sign-in, signs in without a page (`prompt=none`; each extension sign-in followed once, by any tab, one tab at a time; a way back that can't sign in is said nowhere). Signing out in the extension signs the site out too, the next time the site asks the extension (on focus, and every 10 s while in view, `useFollowExtensionSignOut`). After a sign-in finishes, the site tells the extension (`site-signed-in`), which signs itself in without a window.

## The extension follows

Signed in here, the person is signed in on managed login too (its cookie). The extension then signs in without a window when its popup opens or a form asks for answers (`prompt=none`, Chrome's non-interactive flow; PR C, [extension.md](extension.md)). Its tokens are its own: read-only routes, and no token passes between the two.

## Stored

| What | Where | How long |
|---|---|---|
| Access, ID, refresh tokens | localStorage (Amplify's `CognitoIdentityServiceProvider.*` keys) | until sign-out or a refused refresh (refresh token: 30 days) |
| PKCE verifier and state while away | localStorage (Amplify) | until the callback |
| The site's last sign-out (#152) | localStorage (`jobdeputy.signedOutAt`) | until the next sign-out |
| The extension sign-in the site last followed (#152) | localStorage (`jobdeputy.followedSignIn`) | until a newer one |
| A sign-in without a page under way (#152) | sessionStorage (`jobdeputy.quietReturn`) | read once on the way back (2 minutes at most) |
| Managed login's session | a cookie on `auth.<site>` (session tracking on) | 30 days of reuse by each client (#120) |

## Local development

Dev stacks also let a web app on Vite's dev server sign in (`http://localhost:5173`, pinned with `strictPort`; never prod). The dev server serves no `config.json` of its own, so the app there says sign-in isn't available until it is given one; the test build (`--mode e2e`) uses the fake instead (`src/lib/auth/fake.ts`).

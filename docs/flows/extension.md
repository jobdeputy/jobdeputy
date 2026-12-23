# Flow: the extension signs in, reads what it fills, and records applications (#54)

The browser extension signs in through Cognito **managed login** with its own app client (authorization code + PKCE), and only its service worker holds the tokens. Decision: [0020](../decisions/0020-browser-extension-sign-in-and-permissions.md). PR C adds the Greenhouse filler.

- **Task:** [#54](https://github.com/jobdeputy/jobdeputy/issues/54). Managed login, the client and its branding: PR B1. The extension's sign-in and reads: PR B2. One sign-in with the web app on `auth.<site>`: [#111](https://github.com/jobdeputy/jobdeputy/issues/111) ([0021](../decisions/0021-one-sign-in-through-managed-login.md)).
- **Keep it true:** a PR that changes this flow updates this file.

## Signing in

```mermaid
sequenceDiagram
  participant P as Popup
  participant W as Service worker
  participant L as Managed login<br/>(auth.dev.jobdeputy.com, or the stack's prefix domain)
  participant S as storage.session
  P->>W: sign-in (a message; only the extension's own pages are answered)
  Note over P: Chrome closes the popup when the sign-in window takes focus:<br/>the worker carries on
  W->>L: launchWebAuthFlow /oauth2/authorize<br/>(code, PKCE S256, state, scope openid email)<br/>or /logout with the same parameters: "Use a different account"
  L-->>W: https://<extension ID>.chromiumapp.org/?code&state (only Chrome opens it, for this extension)
  W->>L: POST /oauth2/token (code + verifier; managed login answers the extension's origin)
  L-->>W: access (1 h), ID, refresh (30 days) tokens
  W->>S: session {accessToken, refreshToken, expiresAt, email, signedInAt}
  Note over S: only the extension's pages and worker can read it;<br/>gone when the browser closes
```

- **Without a window (#111, [0021](../decisions/0021-one-sign-in-through-managed-login.md)):** when the popup opens signed out, or a form asks for its answers while signed out, the worker first tries `launchWebAuthFlow` with `interactive: false` and `prompt=none`. Managed login answers at once: a code when it knows the person (they signed in on the site, or here, within its session), else `login_required`, and Chrome never shows a window. After **Sign out** here it doesn't try (`signedOutHere`, a flag in `storage.local`, so it outlasts a browser restart; never a token) until the person signs in again themselves, so signing out sticks; Sign out also lets a silent sign-in under way finish and signs out what it made. After the API refuses even a fresh token it doesn't try either, for this browser session only (`refusedByApi` in `storage.session`: the refusal may be passing). Chrome gives a silent sign-in 5 s at most, and the popup waits for it 3 s at most. One at a time: a sign-in the person starts waits for a silent one already under way (and opens no window if it signed them in); a silent one never runs, or waits, alongside the person's own. Whether Chrome's window-less flow sees the site's managed login cookie is checked by hand (#111 PR C).
- **Continue with Google (#31, #222):** a first Google sign-in for an address that already has a password account links the two, and the pre-sign-up trigger stops that attempt with "linked". The worker then opens managed login once more, straight to Google (`identity_provider=Google`), and the person is signed in. A second "linked" is said, never tried again. The trigger's other refusals (Google hasn't verified the address, the account can't take Google yet, several accounts share the address) are said in the popup's own words, as the web app says them, never the text that came back. A refusal counts only with this sign-in's `state` (or none). A silent sign-in never goes to Google by itself.
- A second Sign in while the window is open waits for the first. A popup opened while a sign-in is at work waits for it (`sign-in-wait`), never starting another.
- If Chrome stops the service worker while managed login waits (a long sign-up, say), the one-time PKCE values go with it: a mark in `storage.session` lets the next popup say the sign-in was interrupted.
- **From the site (#120, [0022](../decisions/0022-shared-sign-in-lasts-as-long-as-the-tokens.md)):** the site sends `site-signed-in` after its own sign-in finishes. The worker then lifts `signedOutHere` and signs in without a window (never after `refusedByApi`). It sends `site-signed-out` before its own sign-out, and the worker signs out. Both are triggers of their type alone, from the site's origins only, and never carry a token or a code. After `site-signed-out` the extension also forgets `lastEmail`, so the popup offers plain Sign in.
- **Save N new answers (#119):** as a Greenhouse form is submitted (the capture phase of its `submit`), the content script collects the questions the person answered themselves (`collectNewAnswers`: typed text or a chosen option; never the profile's own fields, self-ID, the never-answered or ones about the company) and sends them (`form-answers`). The worker keeps them by posting in `storage.session` for 30 minutes. On the confirmation page the panel asks for the new ones (`new-answers`: those not in `GET /me/questions` by `questionKey`), each ticked; Save, on the person's own click, sends the chosen questions (`save-answers`), and the worker posts the form's own text (`POST /me/questions/answers`), then forgets them. #118: the same submit collects the profile details given on the form (`collectProfileDetails`, read by `profileDetailOf`), and the panel lists the ones the profile has none of (`GET /me/profile`, `/me/applicant`, `/me/voluntary`) under "Your profile", self-ID unticked; Save sends them to `POST /me/profile/fill-ins`. Only Greenhouse's own board has a confirmation page: a form embedded on a company's site isn't asked.
- **Sign-in to the site (#152):** the session here keeps when it began (`signedInAt`, kept through refreshes), and `hello` reports it while signed in. A signed-out site whose own last sign-out is older signs itself in without a page (`prompt=none`), once per extension sign-in.
- **To the site (#120, amended):** the extension's own Sign out records `signedOutAt` (`storage.local`), and `hello` reports it. When the site next asks (on focus, and every 10 s while in view) and that's newer than its own sign-in (`jobdeputy.signedInAt`), it signs itself out.
- Known limit: "Continue as" is remembered only until the browser closes, while managed login remembers the person for its own session (30 days, #120). Signing in within that time after a restart goes straight to the last person; signing out then offers "Use a different account".
- **Sign out** forgets the tokens at once and revokes the refresh token with Cognito's `RevokeToken` and `RevokeAssociatedSessions: LINKED` (#120). That also ends managed login's shared session, so the site's next sign-in asks again. It's sent to the Cognito API named by the token's own issuer, only `cognito-idp.<region>.amazonaws.com`. If it's refused, the extension falls back to `/oauth2/revoke`, best effort. The popup then offers **Continue as {email}** (managed login asks for the password) or **Use a different account** (`/logout`, then the sign-in form).

## Reading what it fills

```mermaid
sequenceDiagram
  participant P as Popup
  participant W as Service worker
  participant L as Managed login
  participant A as API (JWT authorizer)
  P->>W: readiness
  W->>W: access token; refreshed when it has under a minute left<br/>(callers at once share one refresh)
  opt refresh
    W->>L: POST /oauth2/token (refresh_token)
    Note over W: invalid_grant: signed out (the person remembered for "Continue as")
  end
  W->>A: GET /me/profile, /me/documents, /me/applicant (Bearer, the API's host permission: no CORS)
  Note over A: extension tokens reach only EXTENSION_API_ROUTES, reads only:<br/>these three, and (#54 PR C) /me/voluntary, /me/documents/{id},<br/>/me/tailorings(+/{id}), /me/cover-letters(+/{id}) for the filler;<br/>(#54 PR D) GET /me/jobs/{id} and its one write, PUT /me/jobs/{id}/stage,<br/>which takes only {stage: applied, from: new} from it (else 403 extension-stage);<br/>(#119) GET /me/questions and its add-only write, POST /me/questions/answers;<br/>(#118) POST /me/profile/fill-ins, add-only (only where the profile has none);<br/>(#159) GET /me/documents/{id}/education, the default résumé's education entries only;<br/>(#160) POST /me/answer-drafts (one AI run, on a click) and GET /me/answer-drafts/{id};<br/>(#164) POST /me/reports (the popup's Report a problem);<br/>every other route asks for the web scope (403)
  A-->>W: 200, or 401: refresh once and try again; 401 again: signed out
  W-->>P: details and application answers saved ("3 of 10", read as the filler reads them;<br/>ready once name and email / work authorization are there), a ready résumé
```

## Reading what a Greenhouse form is filled with (#54 PR C)

PR C2 adds the service worker's part; PR C3 the form's content script and its panel.

```mermaid
sequenceDiagram
  participant C as Content script<br/>(job-boards.greenhouse.io form)
  participant W as Service worker
  participant A as API
  participant F as Documents origin (S3)
  C->>W: fill-data (a message)
  Note over W: answered only for a tab of ours on job-boards.greenhouse.io;<br/>the posting comes from Chrome's address for the sender (the tab's in the top frame,<br/>which follows the board's in-page navigation; the frame's in an embed):<br/>companyKey greenhouse:<board>, jobId = sha256("ats:greenhouse:<board>:<id>")[0:32]
  W->>A: GET /me/profile, /me/applicant, /me/voluntary, /me/questions (#119),<br/>/me/tailorings?companyKey, /me/cover-letters?jobId, /me/documents,<br/>then (#159) /me/documents/{default}/education
  W->>A: GET the newest ready tailored résumé (else the default résumé's document) and letter
  A-->>W: 5-minute download links
  W->>F: GET each link (only this origin, the manifest's host; at most 10 MB; no cookies)
  W-->>C: details, answers, self-ID (only once saved), résumé (tailored, else default), the job's letter (base64), and what couldn't be read
```

- A tailored résumé that exists but can't be read attaches nothing, never the default instead: the panel says the résumé couldn't be read.
- Answers never saved (`version` 0) are not handed over, so self-ID questions stay empty unless the person saved theirs (the API's own defaults are never used). A saved answer the API couldn't read back (it reads as `decline`, listed in `unreadable`) is left out too, and listed as unread.
- No file is downloaded when the fill can't go on (signed out, or no profile), and a download that redirects is refused.
- Nothing is stored: the worker reads it when asked and hands it over.

## Filling the form (#54 PR C3)

```mermaid
sequenceDiagram
  actor U as Person
  participant C as Content script + panel<br/>(job-boards.greenhouse.io, top page or a company site's frame)
  participant W as Service worker
  participant G as The form (Greenhouse's React)
  C->>C: the page shows form#application-form (waits up to 10 s)
  C-->>U: panel: "Fill this application" (bottom right; above the form in a frame)
  U->>C: Fill this application
  C->>W: fill-data
  W-->>C: the answers (above)
  loop each empty field, at most 3 looks (a choice can show new questions)
    C->>G: text: native value setter + input/change<br/>file: DataTransfer + change<br/>choice: open (ArrowDown), read options, click the one match
  end
  C->>G: outline the required fields left empty
  C-->>U: "Filled N fields", the résumé attached, what couldn't be read,<br/>"Left for you" (select one to go to it), "Check every answer, then click Submit yourself."
  Note over C,G: never submits; never changes a field the person filled; never guesses (0019)
```

- The panel follows the board's in-page navigation: it goes on a page that isn't an application and comes back with the next form; on the same job (only `#…` or `?…` changed) it stays, with what it said. It acts only once the address has really changed (a download link announces a navigation that never happens), and on a move between jobs waits for the new job's form, not the old one still on the page.
- A question taking several answers, checkboxes (a group is one question), radio buttons and dates are never filled; the required ones left empty are listed and outlined. An outline goes once every field in it holds an answer.
- The panel says a résumé or letter was attached only when it was; nothing when the person's own file was already there; and that the page didn't take it, when it didn't.
- Each question is matched to a saved answer by its field ID (the form's own fields, the US self-ID questions) or its label (each company's questions: links, preferred name, pronouns, work authorization and sponsorship for the US or the saved country it names (never when it names only another place, a short name like "UK" or "EU" included; "US" in capitals counts, "us" doesn't; New England or New Jersey aren't Britain or Jersey; "will you need sponsorship?" gets the sponsorship answer even with a "without sponsorship" hint; "authorized … without sponsorship" needs both). A yes or no goes into a text box only when its label is itself a yes/no question, relocation, 18+, how you heard, salary, notice, start date). A choice is made only when exactly one option fits (a plain Yes or No for yes/no questions); otherwise it's left.
- Only a summary (labels, counts, which résumé) stays in the panel; the answers are gone once the fill ends.

## Lever and Ashby (#54, decision 0020)

After Greenhouse, the filler works on Lever's forms (`jobs.lever.co/<company>/<id>/apply`, and `jobs.eu.lever.co`) and Ashby's (`jobs.ashbyhq.com/<company>/<id>/application`, also in a company site's frame). Each is an **optional host**: the person turns it on in the popup ("Where your deputy fills in": Turn on), and Chrome asks them to allow it. Nothing runs on those hosts before that.

```mermaid
sequenceDiagram
  actor U as Person
  participant P as Popup
  participant W as Service worker
  participant C as Content script + panel<br/>(jobs.lever.co / jobs.ashbyhq.com)
  U->>P: Turn on Lever
  P->>P: permissions.request(Lever's hosts): Chrome asks the person
  W->>W: permissions.onAdded: register content-scripts/sites.js<br/>for exactly the hosts granted (scripting.registerContentScripts)
  U->>C: opens a Lever form (a form already open: reloaded)
  C-->>U: panel: "Fill this application"
  U->>C: Fill this application
  C->>W: fill-data
  Note over W: the posting from Chrome's address for the sender, as the crawl names it:<br/>companyKey lever:<company> (lever:eu:<company>) or ashby:<company>,<br/>jobId = sha256("ats:<companyKey>:<posting UUID>")[0:32]
  W-->>C: the answers (as for Greenhouse: the same reads, the company's tailored résumé)
  C->>C: each question a slot (src/sites/lever.ts, ashby.ts),<br/>answered by the same rules (answerFor)
  C-->>U: "Filled N fields", "Left for you", outlines
```

- The sites' content script is never in the manifest (a static script's hosts are granted at install): it's declared with no hosts of its own (`registration: 'runtime'`) and the worker registers it with the granted hosts on start and whenever a grant changes (`src/sites/register.ts`), one change at a time.
- Lever's form is plain HTML: each `.application-question` is a slot (text, native list, radio buttons, checkboxes, the résumé, the place search: typed, then the one listed place that is the person's city, pressed). Ashby's is React: each `[data-field-path]` entry (the form and, beside it, the self-ID survey) is a slot (text, Yes and No buttons, radio groups, checkbox groups, the place search, a date). Lever's and Ashby's own fields are known by name or path (`full_name`: the first and last names; `race_survey`: a race list naming Hispanic or Latino with each race; the US self-ID questions); every other question by its label, as on Greenhouse.
- An Ashby place search that lists only countries (a company may ask for one) lists nothing for a city: then the person's country is searched, and chosen only when it's listed as it is.
- The same rules as Greenhouse's filler: never submits, never changes what the person answered, never guesses (one matching option or none), several answers and consents left for the person.
- Lever's page after a submit (`/<company>/<id>/thanks`) offers "Mark as applied?" and "Save N new answers" as Greenhouse's does. The answers are read as the person clicks Lever's Submit (`src/sites/new-answers.ts`): the button only starts a CAPTCHA, whose script sends the form later. Ashby has no page of its own after a submit, so neither is offered there. Auto apply opens both sites' forms once the person has turned the site on ([below](#auto-apply-and-recording-the-application-54-pr-d)). AI drafts of a form's long questions work on both ([below](#ai-drafts-of-a-forms-open-questions-160)); SmartRecruiters' forms have none.

### SmartRecruiters (#553)

The same flow on `jobs.smartrecruiters.com/oneclick-ui/company/<company>/publication/<id>`, an optional host of its own (`src/sites/smartrecruiters.ts`).

- **Which résumé:** no crawl reads SmartRecruiters (#508), so its jobs are ones the person brought, kept under the employer's name. The posting's `companyKey` is that key for the company in the address as written or its words apart (`WesternDigital` gives `name:westerndigital` and `name:western-digital`; both are asked for). When the names differ, the default résumé is attached; the panel says which one was. The address doesn't carry the brought job's ID, so no cover letter is found and nothing is marked as applied.
- **The form:** web components, each with its box in its own open shadow root, known by `id`, `data-test` and `label`. Filled: names, email (and the same email again), city, phone, links, résumé, and other text boxes by their label. "Easy Apply" (fill from a file), Experience, Education and the message to the hiring team are left for the person.
- **The file:** the form empties its input and lists the file below, so the list is what says it was taken. **It uploads the file to SmartRecruiters as soon as it is added**, before the person submits; the panel says so before the fill.
- **Later steps** weren't seen (they open only after sending the first). Text boxes there are read the same way; lists and choices aren't read, so the panel doesn't count them.
- SmartRecruiters may show a CAPTCHA to browsers it takes for bots. The filler does nothing about one: it's the person's.

## AI drafts of a form's open questions (#160)

On Lever's and Ashby's forms too (#54, `src/sites/drafts.ts`): the same run, with each site's long answers from its slots (`Slot.long`). Lever's form page has no description, so on the person's click the page script reads the posting's own page on the same site (no cookies, 10 seconds at most) and takes the job from its schema.org `JobPosting`. A page that can't be read asks for nothing, so no AI run is spent.

After a fill, the panel offers **Draft N answers with AI** while the form has open long answers (text areas `draftable` allows: no rule, profile field or saved answer covers them; never legal, consent, self-ID, security-code or factual questions such as referrals, visas, pay, dates or how they heard). One click is one AI run (the person's AI setting chooses the model).

```mermaid
sequenceDiagram
  actor U as Person
  participant C as Content script (form)
  participant W as Service worker
  participant A as API
  U->>C: Draft N answers with AI
  C->>C: the open questions (field ID, label, maxlength) and the job as the page shows it<br/>(.job__title h1, "… at {company}" in the title, .job__description)
  C->>W: draft-answers {job, questions}
  W->>A: POST /me/answer-drafts {jobId (jobIdFor the frame's posting), posting, questions}
  A-->>W: 202 {documentId} (or 429 ai_runs / answer_drafts_daily, 422 model_needed / ai-key-not-usable / no_resume;<br/>409 answers_busy with the run under way's documentId: followed, never repeated)
  W-->>C: started (or why not)
  loop every 3 s, at most 5 minutes
    C->>W: draft-status {documentId}
    W->>A: GET /me/answer-drafts/{documentId}
    A-->>W: queued / processing / ready {answers} / failed {message}
  end
  C->>C: each draft into its field while still empty, outlined (blue, solid) until edited
  C-->>U: "Drafted N answers from your résumé… M need your own words"
```

- **The posting comes from Chrome**, never the message: the worker takes it from the frame's address (`contentPosting`), as for the fill. The page's own text (title, company, description, questions) is sent as data; the API caps it and the model's checks never take its words as the person's evidence.
- **At most six a click** (one run drafts six); the rest wait for the next click. Questions a run found no honest answer for (a ready run's nulls, or every question when it failed `no_honest_draft`) aren't offered again in that panel; a partial run's unsettled ones are.
- **A run is followed, never repeated:** one still going after five minutes is followed on the next click; one a reload lost track of comes back with the 409 and is followed; a run gone (404) is forgotten. Polling stops once the panel that asked is gone, so drafts never go into another posting's form.
- **Nothing is saved by the extension:** the drafts live in the page's fields. When the person submits, #119's "Save N new answers" never offers a field whose value is still its draft (kept by field key and text, so a redraw or the page's own events change nothing); one the person edited is theirs, and about-this-company ones never.

## Auto apply and recording the application (#54 PR D)

```mermaid
sequenceDiagram
  participant S as Web app (its origin only)
  participant W as Service worker
  participant T as New tab: the application form
  participant A as API
  S->>W: hello (runtime.sendMessage; externally_connectable)
  W-->>S: version, signed in?, the job sites it fills on
  S->>W: auto-apply {jobId, url}
  Note over W: sender's origin is the site's, top frame of a tab;<br/>url is a Greenhouse, Lever or Ashby form whose job ID is jobId;<br/>its site turned on; signed in. Else no-form / wrong-job / site-off / signed-out, no tab
  W->>T: tabs.create(url) (no tabs permission needed)
  W->>W: storage.session autoApply[tabId] = {jobId, at}
  W-->>S: ok
  T->>W: auto-fill (the form's content script, once)
  W-->>T: yes, once: this tab, this job, within 10 minutes (then forgotten)
  T->>T: fills, as Fill this application does; never submits
  Note over T: the person reviews and clicks Submit
  T->>W: application (on /<board>/jobs/<id>/confirmation, top frame)
  W->>A: GET /me/jobs/{jobId} (the job from the tab's address)
  A-->>W: 200 {jobId, title, companyName, status, stageAt} / 404
  W-->>T: ask (stage New) / moved-on / not-listed
  T->>W: record-application ("Mark as applied")
  W->>A: PUT /me/jobs/{jobId}/stage {stage: applied, from: new}
  A-->>W: 200 / 409 cooling-down (until) / 409 stage-changed / 404
  W-->>T: saved / cooling-down / moved-on / not-listed
```

- **Which jobs (#54):** the web app builds the form's address from the job's board and posting ID (`applicationFormUrl`; for Lever and Ashby, the stored address gives only the company's spelling). `hello` lists the sites turned on (`sites`): a job on one that isn't says to turn it on in the extension. An extension that sends no `sites` fills on Greenhouse alone. Lever's page after the submit asks "Mark as applied?"; Ashby has none, so there the web app's own question records it.
- The web app reaches the extension only from the origins in `externally_connectable` (`src/site.ts`: the build's site, and Vite's dev server in a dev build), and the worker checks the sender's origin again. It sends a job and an address; the worker trusts neither: the address must be that job's own Greenhouse form, and the worker opens the tab itself.
- With no answer, the web app says to add the extension only where the browser can have it: one built on Chromium, on a computer (`navigator.userAgentData`). In Firefox, Safari and on phones and tablets it says your deputy fills in forms in Chrome or Edge on a computer (#55).
- Any form, opened by Auto apply or not, can be filled with the button; only the tab Auto apply opened fills on its own, once, the first time its form shows. A board that sends `job-boards.greenhouse.io` links to the company's own site (the form embedded in a frame there) opens, but its form is filled with the button: Auto apply fills only the board's own page.
- The confirmation page asks only in the board's own tab (not a company site's embed), for a job in the person's list at stage New. The person may hide it (Not now, ×).

## Where it is stored

| What | Where | For how long |
|---|---|---|
| Access, ID, refresh tokens; email; when the sign-in began (`signedInAt`, #152) | `chrome.storage.session` (`session`) | until sign-out, a refused refresh, or the browser closes |
| The last person's email after sign-out | `chrome.storage.session` (`lastEmail`) | until the next sign-in or the browser closes |
| A sign-in at work | `chrome.storage.session` (`signInPending`) | until it ends, or the next popup after Chrome stopped the worker |
| Signed out here: no silent sign-in (#111) | `chrome.storage.local` (`signedOutHere`, a flag) | until the person signs in again |
| Refused by the API: no silent sign-in (#111) | `chrome.storage.session` (`refusedByApi`, a flag) | until the person signs in again, or the browser closes |
| The build's settings (API, managed login, client, site, documents origin) | built in (`WXT_*`, `scripts/extension-config.mjs`) | the build |
| What a form is filled with (PR C) | the service worker's memory, then the page's | while one fill runs |
| The tabs Auto apply opened (PR D) | `chrome.storage.session` (`autoApply`: tab ID → job ID, when) | until its form fills, the tab closes, 10 minutes, or the browser closes |

Nothing new is stored on the server.

## Try it on your stack

1. Deploy your personal stack (it trusts the dev ID), then `node scripts/extension-config.mjs jobdeputy-dev-<you>-iad` (add `--site https://dev.jobdeputy.com` for the popup's links).
2. `pnpm --filter @jobdeputy/extension build`, then load `apps/extension/.output/chrome-mv3` unpacked in Chrome (`chrome://extensions`, Developer mode). The manifest's `key` gives it the dev ID, so managed login returns to it.

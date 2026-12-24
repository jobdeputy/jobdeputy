# Flow: the in-app chat (#857)

A signed-in person sends a message and reads the answer as it is written. JobDeputy keeps no message text: the conversation lives in the browser tab. Decision: [0036](../decisions/0036-in-app-chat-on-the-persons-own-key.md).

**Built so far (slices 2 and 3):** the endpoint, its limits, the person's agreement for their key, the reply by the model on that key, which can look things up in JobDeputy, and the web app's panel. On in dev and on personal and PR stacks, off in prod. It has never run against a real provider: every test uses the pretend `stub` one, and the web app's tests a pretend endpoint.

- **Keep it true:** a PR that changes this flow updates this file, like [data-model.md](../data-model.md).

```mermaid
sequenceDiagram
  actor P as Person
  participant W as Web app, in the browser tab
  participant G as Chat's REST API
  participant C as Chat function
  participant DB as DynamoDB, S3
  participant K as KMS
  participant M as The person's provider
  P->>W: writes a message
  W->>W: keeps it in the tab (sessionStorage), leaves out what is past the limits
  W->>G: POST /chat/messages {message, conversation}
  G->>G: checks the sign-in (Cognito, web scope) and its own rate limit
  G->>C: invokes with response streaming
  C->>C: checks the token's app client and the body (chatRequest)
  C->>DB: users: is the account being deleted? (410)
  C->>C: the admin's limits (SSM, kept 5 minutes): paused? (429)
  C->>DB: usage: one more this minute (or 429, when to try again)
  C->>DB: preferences, ai-keys: the key chosen for AI work (or 422, why there is none that works, or no agreement)
  C->>DB: usage: one more today (or 429)
  C-->>W: 200, text/event-stream
  C->>K: decrypt the key, for this user and provider
  loop 3 model calls at most, 55 seconds in all
    C->>M: the instructions, the conversation, the nine read tools
    M-->>C: text, or lookups to make (4 at most)
    C-->>W: text, notice
    C->>DB: a lookup: the app's own GET route, run in the function as this person
  end
  C->>DB: usage: the month's tokens on this key
  C-->>W: done, or error
  W->>W: keeps the answer in the tab, shown as it came
```

## The switch

`chat` in `STAGES` (`infra/config/stages.ts`): `true` for dev, `false` for prod.

- **Off:** none of the chat's resources exist, so there is nothing to call and nothing to pay for. A request to `/chat/messages` gets the HTTP API's 404.
- **On:** the web app's `/config.json` has `chat: { url }`, the address to send a message to. Absent means off, as with `mcp`: the web app then shows nothing of the chat, and the key's form asks for what it did before.
- **To stop it quickly** where it is on: the cost mode `paused` ([runbook](../runbooks/crawl-limits.md#cost-modes-275)) refuses every message within 5 minutes, with all other AI work.

## The address

`https://api.<site>/chat/messages` on a stack with a site, `https://<id>.execute-api.…/chat/messages` elsewhere.

- Only a REST API can stream, so the chat has one of its own beside the HTTP API. Both answer under `api.<site>` ([0033](../decisions/0033-api-at-its-own-domain.md)): requests under `/chat` go to the chat's, all others to the HTTP API. An infra test keeps the HTTP API free of routes under `/chat`.
- One address means the site's security policy (CSP) already allows it.
- It is not under `/me`, as other personal routes are, because the HTTP API owns that path.

## The request

`chatRequest` in `packages/shared/src/chat.ts`. Any other field is refused.

| Field | Rule | Past it |
|---|---|---|
| `message` | 1 to 2,000 characters | 400, says the limit |
| `conversation` | Turns `{role, text}`, `role` `user` or `assistant`, each answer after a message; at most 200 turns | 400 |
| Exchanges read | The last 10 (a person's turn and its answer) | Older ones are dropped; the stream says so (`older_dropped`) |
| Characters read | 24,000 in those exchanges | 400, says the limit |

The conversation comes from the browser, so it is untrusted: it can't carry a permission, a tool call or a tool result.

## The answer

A refusal is a normal problem answer (`application/problem+json`). Otherwise the status is 200 and the body is server-sent events, each one `data:` line of JSON (`chatEvent`):

| `type` | Holds | When |
|---|---|---|
| `text` | `text`: the next piece | Any number of times |
| `notice` | `notice`: `older_dropped`, `partial` (stopped early, the best so far) or `cut_short` (the model's longest answer) | When it applies |
| `error` | `problem`: as the API's problem answers | Last, if the reply failed. What came before stays |
| `done` | `usage`: `inputTokens`, `outputTokens` | Last, otherwise |

API Gateway refuses a bad sign-in itself, with a bare `{ message }`: 401 for no token or an ID token, and 403 for a forged one. The web app takes either as a sign-in to renew (Sign in again); which one an expired token gets isn't tested.

A stream that ends with neither `done` nor `error` was cut off. The browser's `EventSource` can't send a `POST`, so the web app reads the stream with `fetch`.

## Limits

| Limit | Value | Refused with |
|---|---|---|
| Messages a minute, per person | 5 | 429 `chat-minute-limit`, `retryAfter` in seconds |
| Messages a UTC day, per person, every tier | `chatMessagesPerDay`: 50, or 10 in low-cost mode ([runbook](../runbooks/crawl-limits.md)) | 429 `chat-daily-limit`, `resetAt` |
| While paused | none | 429 `cost-paused` |
| At the gateway, everyone together | 2 a second, burst 4 | 429 from API Gateway |
| Time per message | 55 seconds (the function: 60) | The answer ends with `partial` |

- Every 429 from our code has `Retry-After`.
- A message is counted before the reply starts and never given back, so a failure can't be repeated for free. One refused for its body, or while paused, isn't counted. One refused for its key counts in the minute only: nothing ran, and the minute still bounds repeats.
- The model is told to stop at 54 seconds. The last second is for its counts and its `partial` notice; at 55 the answer ends whether they came or not. The same happens at once when the reader leaves.
- AWS keeps a streaming function running after the browser leaves, so the 55 seconds are what bounds the cost of a message. They cover everything the function does.

## The key and the model

- The key is the one the person chose in Settings, under AI model (`defaultSource` in `preferences` `AI_SETTINGS`): the same choice searches and tailoring use. The chat never uses JobDeputy's own model instead.
- It is decrypted in the chat function, with the user and the provider as the encryption context (`decryptAiKey`), once the message is accepted. It is never logged, returned or put in an error.

| When | Answer | `code` |
|---|---|---|
| No key chosen: the free model, no AI, nothing yet, or the key is gone | 422 | `chat-needs-own-key` |
| The key is still being checked | 422 | `chat-key-checking` |
| Its last check failed | 422, says why | `chat-key-invalid` |
| It works, but the person hasn't agreed to the chat using it | 422, says what the chat sends | `chat-needs-agreement` |

**The agreement.** The consent a key is saved with covers job data and the profile, for tailoring and searches. The chat sends more: the person's messages and their applications. So it has an agreement of its own, on each key (`chatConsentAt` in `ai-keys`), and this endpoint, not only the page, refuses without it.

- **With a save:** `PUT /me/ai-keys/{provider}` takes `chatConsent: true` beside `consent`. Left out, the key has no agreement, also when it replaces one that had it.
- **For a saved key:** the same route with `{ chatConsent: true }` alone gives it, and `{ chatConsent: false }` withdraws it. The key isn't saved or checked again. It is 409 `ai-key-checking` while the key is being checked, because the table's stream would take the write for another check.
- **Whose:** only the person's, in the web app. An assistant, the extension and the monitor are refused.
- **Shown:** `GET /me/ai-keys` gives `chatConsentAt` on each key that has it. Giving it and withdrawing it are in the person's activity.
- **Gone with the key:** removing the key, or the account, removes it. A withdrawal holds from the next message.

A failure once the answer has started comes in the stream's `error`, with the app's own words, never the provider's:

| `code` | The provider |
|---|---|
| `chat-key-rejected` | rejected the key |
| `chat-model-not-found` | doesn't know the model, or the key can't use it |
| `chat-no-credit` | says there is no credit or quota left |
| `chat-model-refused` | refused the request for this model |
| `chat-no-tool-use` | says the model can't use tools |
| `chat-too-long` | says the conversation is too long for the model |
| `chat-busy` | is busy or limits the rate |
| `chat-unavailable` | can't be reached, or failed |
| `chat-failed` | (a fault of ours) |

## What it can look up

The nine tools of `CHAT_READ_TOOLS`, from the MCP server's own code ([mcp.md](mcp.md)). Each reads through the app's GET routes (`READ_ROUTES`), run inside the function as the person. The chat is not an assistant with a grant, so nothing here counts as an agent's call or lands in their list of what assistants did.

It differs from the MCP server in five ways:

- **Words.** Where a tool's description names a tool the chat doesn't have, the chat has its own. A test keeps any such name out.
- **Links.** `get_tailoring` gives no download links. An answer starts with the address of the app's page instead.
- **No web-only details.** The routes answer as they do to the MCP server: nothing that only the web app may see, such as an order of matches that hints at work-permit answers, or an application's follow-up date.
- **No last-visit mark.** `GET /me/profile` notes the day of the visit in `usage`; from the chat it doesn't, so the function needs no right for it.
- **Failures.** The app's words for a problem of the person's (nothing with that ID) go to the model. A fault of ours is only "Could not read that."

## Its rights

It reads what those tools read, and nothing else. An infra test pins the whole list.

| On | May |
|---|---|
| `users` | `GetItem` |
| `preferences`, `documents` | `GetItem`, `Query` |
| `usage` | `GetItem`, `Query`; `UpdateItem` on two sets of attributes: a counter's, and the month's token item's (`CHAT_USAGE_ATTRIBUTES`) |
| `jobs` | `BatchGetItem`; `Query` on the index `applied` |
| `crawls` | `Query` |
| `ai-keys` | `GetItem` |
| The cell's KMS key | `Decrypt`, only with a user and a provider as the context |
| S3 | `GetObject` on a tailored version's `resume.json` and the catalog's published files; `ListBucket` under those files' prefix |
| SSM | `GetParameter` on the admin's limits and the catalog's switches |
| Cognito | `AdminGetUser` on this pool, for the email of a profile not saved yet |

No other write, and no right to Bedrock. The routes' code also asks for the names of the `audit` and `sources` tables, and of the KMS key for the voluntary answers; the function gets the names and no right to them.

## In the web app

**Where.** A **Chat** button in the menu, after the places: beside the page on a wide screen, in the bar at the foot of a phone's. The panel opens beside the page from 1280px, as a region the page makes room for, and over it below that, as a dialog (the whole screen on a phone). It stays as it is from page to page. It is not in the set-up, nor on the page that lets an assistant in.

**What it asks for first.** The endpoint's own rule, read from `GET /me/ai-keys` and `/me/ai-settings` (`chatKey`): one line and one next step for no key, a key not chosen, one being checked, one that failed, and one without the agreement. The agreement is asked for in the words of the key's form, and taken back on the key's card in Settings. A key saved where the chat is on is asked for both at once, in one sentence, and the save sends `chatConsent: true` with it.

**The ready asks** ("What should I apply to today?") are plain links to the app's pages: no AI, with or without a key.

**The conversation** is in `sessionStorage` under `jobdeputy.chat:<user ID>` (the token's `sub`), and nowhere else: never in `localStorage`.

- It survives a reload. It goes with New conversation, at sign-out, when the app opens with nobody signed in, and when someone else signs in in the same tab.
- It is saved in the step that changes it, so nothing is left to save after a sign-out. An answer on its way is given up then.
- What is sent is trimmed to the last 10 exchanges and 24,000 characters, whole exchanges only (`turnsToSend`). The first time something is left out, the conversation says so, once. A message that got no answer isn't sent again with the next one.
- A browser that reopens a closed tab may bring its `sessionStorage` back: that is the browser's, and out of the app's hands.

**An answer** is one of: on its way, done, stopped by the person, or failed. A failed one keeps what arrived, says it isn't complete and why, and offers the one next step: Try again (the same message, in its place), the key's page, or signing in. Each `code` has the web app's own words (`copy.chat.problems`); one it doesn't know gets a general sentence, never the endpoint's text. An answer with no end after 75 seconds is given up. One that is `done` with no text is said to be empty.

**What an answer may show** ([0036](../decisions/0036-in-app-chat-on-the-persons-own-key.md#safety)). It is drawn as React elements from a small part of Markdown: paragraphs, line breaks, lists, bold and code. HTML stays the characters it is, and a picture is only its words and address. The one thing to press is a link to a page of this app, by where the browser would really go: this origin, no sign-in name in it, a page of the app, and not `/connect`. Only its path is kept. Any other address, a job's included, is plain text shown in full, whatever words it was given.

## Stored and logged

- **Stored:** the counters `GRANT#chat#MIN#…` (a day) and `GRANT#chat#DAY#…` (7 days), and the tokens of the month on the key (`AI#<month>#own#…`, task `chat`), all in `usage` ([data model](../data-model.md)). `GET /me/ai-usage` shows those tokens. If counting them fails, the answer stands and an error is logged.
- **Logged:** the outcome, the reason of a failure, the time taken and the token counts; and for each lookup, the tool, how it went and how long it took. Never who asked, the message, the conversation, the reply, the key or what a lookup found, also not inside an error: a unit test checks every path.
- **Metrics:** one line per message, as every AI task has (`recordTaskMetrics`), with no user ID. A message stopped by the time limit counts there as cancelled, not as a timeout.

## Where the code is

| What | Where |
|---|---|
| The contract | `packages/shared/src/chat.ts` |
| The web app: the stream's reader, the conversation in the tab | `apps/web/src/lib/chat/` |
| The web app: the button, the panel, its states, what an answer may show | `apps/web/src/components/chat/` |
| The test build's endpoint, with a switch for each problem | `apps/web/src/lib/api/fake-chat.ts` |
| The function | `apps/api/src/chat.ts` |
| The chat agreement: given, withdrawn, stored | `apps/api/src/ai.ts`, `packages/db/src/ai-key-repository.ts` (`setChatConsent`) |
| The key, the model and the reply | `apps/api/src/chat-reply.ts`, on `runChat` in `packages/llm/src/chat.ts` |
| The tools, as the chat gives them | `apps/api/src/chat-tools.ts` |
| What it says when a key or a provider fails | `apps/api/src/chat-problems.ts` |
| Running the app's GET routes in the function | `apps/api/src/app-reads.ts`, shared with the MCP server |
| The API and the function's rights | `infra/lib/constructs/chat.ts`, a nested stack of the cell's |

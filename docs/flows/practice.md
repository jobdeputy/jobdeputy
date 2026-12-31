# Flow: interview practice (#1213)

A signed-in person practises an interview for a job they applied to: six questions, feedback on each answer as it is written, and a summary. JobDeputy keeps none of it. Decision: [0038](../decisions/0038-interview-practice-in-the-app.md).

**Built:** the endpoint and its limits, and the person's agreement for their key. **Not yet:** the web app's pages (a mock-up is on the issue). It is on where the in-app chat is ([the switch](chat.md#the-switch)): dev and personal and PR stacks, not prod. It has never run against a real provider: every test uses a pretend one.

- **Keep it true:** a PR that changes this flow updates this file, like [data-model.md](../data-model.md).

```mermaid
sequenceDiagram
  actor P as Person
  participant W as Web app, in the browser tab
  participant G as Chat's REST API
  participant C as Chat function
  participant DB as DynamoDB, S3
  participant M as The person's provider
  P->>W: starts a practice for a job
  W->>G: POST /chat/practice {step, jobId, ...}
  G->>G: checks the sign-in (Cognito, web scope) and its own rate limit
  G->>C: invokes with response streaming
  C->>C: checks the token's app client and the body (practiceRequest)
  C->>DB: is the account being deleted? paused? one more this minute?
  C->>DB: preferences, ai-keys: the key chosen, and its practice agreement (or 422)
  C->>DB: jobs, users, documents, S3: the job, the skills, the résumé applied with (or 404, 409, 422)
  C->>DB: usage: one more today (or 429)
  C-->>W: 200, text/event-stream
  C->>M: one call, no tools: the step's rules, the job, the résumé, the answers
  M-->>C: text
  C-->>W: questions, parts of the feedback, or points, as they are read
  C->>DB: usage: the month's tokens on this key
  C-->>W: done, or error
```

## The request

`practiceRequest` in `packages/shared/src/practice.ts`. Any other field is refused (400).

| `step` | Also holds |
|---|---|
| `questions` | |
| `feedback` | `question` (`kind`, `question`), `answer` (1 to 2,000 characters) |
| `summary` | `answers`: at most 6 of `question` and `answer` (`null`: skipped), one answered at least |

All of them have `jobId`. The questions and the answers come from the browser, so they are untrusted: each is put in a data block, as the posting and the résumé are.

## The answer

Server-sent events (`practiceEvent`), as the [chat's](chat.md#the-answer):

| `type` | Holds | When |
|---|---|---|
| `question` | `question`: its `kind` (`did`, `would`, `gap`) and text | `questions`: each once it is whole, six at most |
| `part` | `part` (`worked`, `stronger`, `job`), `text`: the next piece | `feedback` |
| `point` | `list` (`well`, `work`), `text`: a whole point | `summary`: three a list at most |
| `notice` | `partial` (stopped early, or fewer questions) or `cut_short` | When it applies |
| `error` | `problem` | Last, if it failed. What came before stays |
| `done` | `usage` | Last, otherwise |

The model writes plain text with fixed marks, and `practiceReader` (`packages/llm/src/practice.ts`) reads it as it comes. Whatever doesn't fit is left out; if nothing fits, it is `practice-no-answer`.

## Refusals

| When | Answer | `code` |
|---|---|---|
| No key chosen, being checked, not working, or no agreement | 422 | `practice-needs-own-key`, `practice-key-checking`, `practice-key-invalid`, `practice-needs-agreement` |
| Not a job this person applied to | 404 | `practice-no-job` |
| The job has no posting text | 422 | `practice-no-posting` |
| No résumé, or the default one isn't read into sections yet | 422, 409 | `practice-no-resume`, `practice-resume-not-read` |
| 5 steps this minute, or 40 today (8 in low-cost mode) | 429, `Retry-After` | `practice-minute-limit`, `practice-daily-limit` |
| While paused | 429 | `cost-paused` |

These count in the minute, not in the day: nothing ran. A failure once the answer has started comes in the stream's `error`, in the app's own words (`practice-problems.ts`). A step that ran counts, also when it failed.

## The agreement

On the key, apart from the chat's: `practiceConsentAt` in `ai-keys`. `PUT /me/ai-keys/{provider}` with `{ practiceConsent: true }` alone gives it, `false` withdraws it, by the rules of the [chat's](chat.md#the-key-and-the-model): the web app only, not while the key is being checked, each in the person's activity. Saving a key never gives it, and saving another in its place removes it.

## Stored and logged

- **Stored:** the counters `GRANT#practice#MIN#…` and `GRANT#practice#DAY#…`, and the month's tokens (`AI#<month>#own#…`, task `practice`), all in `usage`.
- **Logged:** the outcome, the reason of a failure, the time taken and the token counts. Never the job, a question, an answer, the feedback or the key.
- **Never sent to the model:** the person's name and contacts, and an application's contact and note.

## Where the code is

| What | Where |
|---|---|
| The contract | `packages/shared/src/practice.ts` |
| The endpoint, the job and the résumé | `apps/api/src/practice.ts`, in the chat's function (`chat.ts`) |
| What it shares with the chat: the checks, the counts, the stream, the time limit | `apps/api/src/answer-stream.ts` |
| What it says when it can't go on | `apps/api/src/practice-problems.ts` |
| The prompts; what the model is sent and how its text is read | `packages/llm/src/practice-prompt.ts`, `practice.ts`, on `runChat` |
| The route and the function's rights | `infra/lib/constructs/chat.ts` |

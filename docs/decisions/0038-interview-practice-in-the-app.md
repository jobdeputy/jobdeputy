# 0038: Interview practice inside JobDeputy: on the person's own AI key, streamed, and not kept

- **Status:** Accepted (design; built in three PRs, on where the in-app chat is: dev, not prod)
- **Date:** 2026-12-31
- **Task:** [#1213](https://github.com/jobdeputy/jobdeputy/issues/1213) (its Decision comment and mock-up)
- **Amends:** [0003](0003-serverless-aws-stack.md) (a second stated exception to "AI calls are asynchronous"), [0009](0009-llm-architecture-and-own-keys.md) (the chat's function also runs practice)
- **Builds on:** [0036](0036-in-app-chat-on-the-persons-own-key.md) (the streaming API, the key's agreement, nothing kept), [0002](0002-llm-loop-and-token-budget.md)

## Context

A person can practise an interview only through a connected assistant (`get_interview_packet`, #157). On 2026-12-24 practice inside the app was left for later. On 2026-12-31 the maintainer asked for it now: for a job they applied to, with the résumé they used, and **only on their own AI key**.

## Options considered

| Option | For | Against |
|---|---|---|
| **(a) A second route on the chat's streaming API** | The sign-in, the throttle, the time limit and the key's handling are there and tested; feedback appears as it is written | A second exception to the asynchronous rule |
| (b) A queue, a worker and polling | The repository's pattern | The answers would be stored on our side, with a rule for how long |
| (c) A ready question in the chat | Nothing to build on the server | The chat keeps 10 exchanges, can't show six steps or a summary, and has no agreement that names practice answers |

## Decision

**Option (a).** A practice is a few requests to `POST /chat/practice`, one a step: the six questions, the feedback on each answer, the summary.

1. **Only the person's own key.** No free runs, and never JobDeputy's model instead. Free and premium alike.
2. **An agreement of its own** on the key (`practiceConsentAt`), as practice sends what the chat's doesn't name: their practice answers. The endpoint refuses without it. A new key needs a new one.
3. **Nothing is kept.** The practice lives in the browser tab. No table, no log, no practice history.
4. **One model call a step, with no tools.** So nothing written in a posting, a résumé or an answer can make anything happen.
5. **The server reads the job and the résumé;** the browser sends only the job's ID, the questions and the answers. The résumé is the one the job was applied to with (`appliedResumeId`), else the default one. It goes without the person's name and contacts.
6. **No score,** no word on the chance of an offer, and nothing invented: the rules of `INTERVIEW_GUIDELINES` (#157).
7. **Text only.** Voice would be a task of its own.

### Limits

| Limit | Value |
|---|---|
| Questions a practice | 6 |
| An answer | 2,000 characters |
| Steps a minute, per person | 5 |
| Steps a UTC day, per person | 40: five whole practices (8 steps each). 8 in low-cost mode, none while paused |
| Model calls a step | 1 |
| Output a step | 2,000 tokens |
| Read a step | 6,000 characters of the posting, 10,000 of the résumé, 1,000 of the confirmed skills |
| Time a step | 55 seconds |

The counts are apart from the chat's, so neither uses up the other. The gateway's throttle is shared. The daily number is a constant: a setting can come when someone needs one.

**What it costs JobDeputy** (estimate): 0036's $0.0003 for 20 seconds of the function, so about $0.0024 a practice. At four practices a month each: about $0.01 a month for one person, $1 for 100, $10 for 1,000. One person at the cap every day costs about $0.36 a month, $1 at worst (55 seconds a step). Nothing is billed while idle. The person pays their provider for the tokens.

## Why

- It is the least new surface: one route, no new function, table or secret.
- Keeping nothing is again the smallest promise: no retention rule, and nothing more to delete with an account.

## Consequences

- A practice can't be continued on another device, or looked back at later.
- "No score" is a rule given to the model, not checked in code: the text is shown as it is written.
- The chat's function may also read an uploaded résumé's structured copy, and count tokens as the task `practice`.
- The prompts have versions and fingerprints but no eval, as the chat's: the eval runs on the platform model, which practice never uses. Someone with a key of their own has to try it on dev before it is on in prod.

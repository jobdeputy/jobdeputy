# 0036: A chat inside JobDeputy: on the person's own AI key, read-only, and not kept

- **Status:** Accepted (design; built in four slices, off in prod until slice 3's privacy and Help wording is merged)
- **Date:** 2026-12-23
- **Task:** [#857](https://github.com/jobdeputy/jobdeputy/issues/857) (its Research comment has the detail)
- **Amends:** [0003](0003-serverless-aws-stack.md) (one stated exception to "AI calls are asynchronous", and a small REST API beside the HTTP API), [0009](0009-llm-architecture-and-own-keys.md) (the chat function may decrypt the person's key; `packages/llm` gets a chat runner), [0010](0010-platform-ai-model.md) (rule 2: the chat may have read-only tools)
- **Builds on:** [0002](0002-llm-loop-and-token-budget.md) (3 iterations), [0013](0013-apply-flow-rules.md) (the person submits), [0027](0027-agent-grants-in-a-table-of-their-own.md) (grants are for outside apps)

## Context

A person can ask JobDeputy in their own words only from a connected assistant, through the MCP server. Inside the app everything is a button or a form. The maintainer asked for a chat in the app (2026-12-22), on the person's own OpenAI or Anthropic key, with a set list of things it may do, and chose **the option that stores the least**.

## Options considered

Where a reply runs. An HTTP API stops at 30 seconds and can't stream; a REST API can.

| Option | For | Against |
|---|---|---|
| (a) The HTTP API, whole reply | Least to build | Three model calls can pass 30 seconds; a blank wait |
| **(b) Streaming through a small REST API** | Words appear as written; sign-in and throttle at the gateway; pay per request | A second API; an exception to the asynchronous rule |
| (b2) Streaming through a function URL | Fewer parts | Our code would check every token; no throttle at a gateway |
| (c) Queue, worker, polling | The repository's pattern | The question and the reply would be stored on our side |
| (d) The browser calls the provider | No compute for us | The key would go back to the browser, which 0009 forbids; no limits of ours |

## Decision

**Option (b), with no conversation kept.**

1. **The conversation lives in the browser tab** (`sessionStorage`): it survives a reload, and is gone when the tab closes or the person signs out. JobDeputy passes each message on and keeps no message text, in no table and no log. It keeps only counters: messages per minute and per day, and the token counts 0009 already keeps.
2. **A bounded reply the person asked for may stream.** This is the one exception to "AI calls are asynchronous" (the maintainer's yes, 2026-12-23). Tailoring, searches and everything else stay asynchronous.
3. **The model can only read.** Its tools are a fixed list in code, `CHAT_READ_TOOLS` in `apps/api/src/read-tools.ts`, pinned by a test. A new one needs a decision.

   | Tools | Scope |
   |---|---|
   | `get_overview`, `get_profile`, `get_search_settings` | `profile:read` |
   | `list_matches`, `search_jobs` | `jobs:read` |
   | `list_resumes`, `list_tailorings`, `get_tailoring` | `documents:read` |
   | `list_applications` | `applications:read` |

   The MCP server gives the same tools from the same code. The chat never uses the MCP server's own registration (`toolsFor`), which checks no grant when it has no platform.
4. **A change is a card the person clicks.** 0010 rule 5 stays: model output never triggers an action. The card is built from checked fields, and the click calls the app's existing route. As built (slice 4):

   | A card for | The click calls, as the page's own button does |
   |---|---|
   | An application's stage | `PUT /me/jobs/{jobId}/stage` |
   | The target roles | `POST` and `DELETE` on `/me/roles` |
   | Search settings | `PUT /me/preferences/search` |

   The tools that suggest them (`CHAT_CHANGE_TOOLS`) are a second fixed list pinned by a test, and also only read. Before the change is made, the browser checks the card and reads the current value again: one changed since is left alone ([flow](../flows/chat.md#what-it-can-suggest)). Starting a search and tailoring a résumé are links to their pages, not cards.
5. **The chat is the person, in the web app.** It is not a platform: it has no grant, and nothing done from it counts toward auto-apply.
6. **Only the person's own key.** A key the provider rejects is said so; the chat never falls back to JobDeputy's model.
7. **Only with the person's agreement for that key** (slice 3): stored on the key with its time, and enforced by the endpoint ([flow](../flows/chat.md#the-key-and-the-model)). A new key needs a new one.

### Limits

Accepted by the maintainer "for now" on 2026-12-23. The daily number is a setting: 10 in low-cost mode, none while paused ([0005](0005-pre-launch-cost-guardrails.md)).

| Limit | Value | When it is reached |
|---|---|---|
| Messages a day (UTC), free and premium | 50 | Says when more can be sent |
| Messages a minute | 5 | Says how many seconds to wait |
| Message length | 2,000 characters | A counter in the box |
| Model calls per message | 3 | The best answer so far, marked partial |
| Tool calls per message | 4, within those 3 model calls, suggested changes included | The model answers with what it has |
| Suggested changes per message | 2 | The model is told, and no card is shown |
| Output per model call | 2,000 tokens | Says the answer was cut short |
| Total per message | 40,000 tokens | A partial answer |
| Conversation sent with a message | The last 10 exchanges, at most 24,000 characters, text only | Says older messages are no longer read |
| Time per message | 55 seconds (the function: 60) | A partial answer |

A message is counted before the model is called. Nothing is retried. One refused because the person has no key that works counts in the minute, not in the day (slice 2): nothing ran.

**What it costs JobDeputy:** about $0.0003 for a 20-second message (1 GB, arm64, us-east-1: $0.0000133334 per GB-second, checked on 2026-12-23). One person at the cap every day costs about $0.40 a month, $1.20 at worst. Nothing is billed while idle. The person pays their provider for the tokens.

### Safety

Job text can carry instructions aimed at the model, and wording alone doesn't stop them. So the code must:

- put every tool result in a data block, shortened to a stated size;
- give the chat function no right to write but its counters and token counts;
- show replies as escaped text: no images, and links only to JobDeputy's pages or to job addresses a tool gave (the server sends those, from the tools' known fields; an address is a link only when it is one of them, whole);
- build a card from checked fields only, never the model's words, and check one kept in the browser again before it is shown and before it is used;
- treat the conversation the browser sends as untrusted: it never carries permissions or tool results;
- never log, return or put in an error the key, a message or a reply.

**Must stay impossible, by having no tool and no permission for it:** submitting an application, turning on auto-apply, deleting the account, changing permissions or keys, and reading the voluntary self-identification answers.

## Why

- Storing nothing is the smallest promise to keep: no new personal data, no retention rule, nothing more to delete with an account. It rules out the queue (c).
- The gateway checks the sign-in and throttles before any code of ours runs, which a function URL doesn't.
- A model that can only read can at worst give a wrong answer, or suggest a change the person turns down. An injected instruction finds no tool to act with.

## Consequences

- A conversation can't be continued on another device or after the tab closes.
- The stack gets a second API and one more function that may decrypt keys. The infra test that pins who may decrypt changes on purpose, in slice 2.
- AWS keeps running, and billing, a streaming function after the browser leaves, so the time limit is what bounds the cost.
- The privacy policy, the key's consent text and Help change in slice 3.
- `bridges` (links to job sites JobDeputy may not read) stay with the MCP server: the chat's `list_matches` doesn't have them.

| Slice | Ships |
|---|---|
| 1 | This record; the read tools in a module of their own |
| 2 | The chat runner and the streaming endpoint, off by a switch |
| 3 | The panel, read-only; Help and the privacy wording |
| 4 | Cards for changes |

## Open

- **Not decided:** whether a person without a key gets a small free amount of chat on JobDeputy's own model. Asked of the maintainer on 2026-12-23; still open. Slice 3 is built for the person's own key only; what someone without one sees is one component (`NoKey`), so either answer is a small change.
- **Proved in slice 2a** (`tests/integration/src/chat.test.ts`, on a PR's own stack):
  - A Cognito access token with the web scope is accepted by a REST API's Cognito authorizer. API Gateway itself refuses no token and an ID token (401), and a forged token (403), before our code runs.
  - CORS works on a streamed answer: the preflight, the answer and the gateway's own refusals all name the web app's origin.
  - The answer arrives in parts as it is written, not all at the end.
- **Not verified until slice 2a deploys to dev:** the custom domain's mapping to a second API. A PR's stack has no custom domain. AWS documents that REST and HTTP APIs can share one, and an infra test checks the template; the same integration test then calls the endpoint through dev's domain.
- **Settled in slice 2:**
  - The chat drops `get_tailoring`'s 5-minute links and gives the address of the app's page. It has its own words for the tools whose descriptions name one it doesn't have. The MCP server's answers are unchanged.
  - A model that can't use tools gets a plain message (`chat-no-tool-use`), and so does each other way a key or a provider can fail ([flow](../flows/chat.md#the-key-and-the-model)). The key check still doesn't test for tools.
  - The month's tokens are counted as 0009's other work does, in a write by itself: there is no result to store with them.
- **Settled in slice 3b (the panel):**
  - A conversation is kept under the person's ID in the tab, and also forgotten when the app opens with nobody signed in, as managed login's sign-out can leave the page before the app hears of it.
  - An answer that is all thinking comes as `done` with no text. The web app says the model gave no answer, and offers Try again.
  - Help said that the chat only answers, until slice 4 added cards.
- **Settled in slice 4 (cards):**
  - Links to job addresses: the stream carries the addresses the tools gave in this message (`links`), and the browser links those alone. One from an earlier message is plain text unless a tool gives it again.
  - Help says that a suggested change is the person's to choose.
  - The chat function's rights didn't change. It has no `GetItem` on `jobs`, so a job is looked for in the lists it may read: the matches, and the newest 500 applications. An older application gets no card.
- **Before the chat is on in prod:** people are told of the policy's change first, as the policy itself promises for an important one.
- **Never run against a real provider.** Every test uses a pretend one, or the real provider code with only the network faked. Someone with a key of their own has to try it on dev before the chat is on in prod (slice 3 shipped to dev without it). To measure then:
  - Newer Claude models think by default, and thinking counts in the 2,000 output tokens of a call. An answer may be cut short, or be all thinking.
  - Whether a provider's wording for "this model can't use tools" is the one the code looks for. If not, the person gets `chat-model-refused`.
- **Long conversations in some scripts leave no room for a lookup.** The budget counts 3 bytes as a token, to be safe. In English the longest conversation still leaves room (a unit test). 24,000 characters in a script with 3 bytes a character, such as Devanagari, don't: the model then answers without looking anything up.

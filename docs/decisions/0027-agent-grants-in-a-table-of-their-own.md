# 0027: Agent grants in a table of their own

- **Status:** Accepted
- **Date:** 2026-12-03
- **Task:** #235 (Round 2 of the agent grants design, approved 2026-12-01)

## Context

An AI agent (Claude, ChatGPT, Claude Code, a generic MCP client) acts for a person only with a **grant**: the person's yes to one agent platform, holding the scopes it may use, its limits and, later, auto-apply. One check, `authorize()`, reads it on every agent call (#237), and every agent write checks it inside its own transaction, so a revoke stops writes at once (#236).

Decided on 2026-12-01 with the design:

- **One live grant per person per agent platform.** The grant is the only record of what an agent may do. The sign-in token says only who the person is and which app (client) is calling; there is no pre-token trigger copying scopes into it, since those copies would go stale for up to an hour.
- **Grants expire after 90 days unused**, checked on each call (no sweeper job).
- **Nine scopes:** the seven approved in the auth and agent access design, plus `applications:read` (seeing applications without the right to change them) and `search:run` (a search costs money, so it is chosen on its own). **Amended 2026-12-20 (#615):** a tenth, `preferences:write` (save target roles and search settings), and scope catalogue version 2. It is its own scope because it changes which jobs the person sees. A grant approved before it never holds it: the first save asks the person once.

Where to store it: as items in `users` (`sk = GRANT#<platform>`), or in a table of its own. 0024 already found that IAM can't limit a role to some sort-key values of a table (`dynamodb:LeadingKeys` covers the partition key only). The MCP function needs to read grants and update when one was last used, but must never write one: a bug or a prompt-injected call there must not be able to widen an agent's own grant. In `users` that can't be expressed.

## Decision

Grants get their own table, `<stack>-agent-grants`: partition key `userId`, sort key `sk` (`GRANT#<platform>`). On demand, the AWS-owned key, point-in-time recovery in prod only, no secondary index, no stream, no `ttl` (an expired grant is kept until reconnected or the account is deleted; its history is in `audit`).

- **The roles:**
  - The MCP function may `GetItem`, `Query` and `ConditionCheckItem`, and `UpdateItem` limited by `dynamodb:Attributes` to `userId`, `sk` and `lastUsedOn` (a policy on attributes must list the keys too).
  - The grants web routes (web scope only) read and write.
  - The account-deletion worker deletes.
  - No KMS. Infra tests pin all of this.
- **Account deletion:** the table is on the deletion list in `infra/lib/cell-stack.ts`.
- **`lastUsedOn`** is set when the grant is made, so it is never missing and expiry reads only it. The MCP function's daily update is conditional on `attribute_exists(lastUsedOn) AND lastUsedOn >= :cutoff AND lastUsedOn < :today`: it never creates an item or revives an expired grant, and its condition names no attribute but `lastUsedOn` (IAM counts the condition's attributes too, so naming `status` would let the role write it).
- **Reconnect** overwrites the item with a new `grantId`, on condition that it is absent (or has no `status`), revoked or past the expiry cutoff, so two consents racing leave one grant.
- **The write guard:** an agent's write carries a `ConditionCheck` that the grant is active at the version it was authorized with, in the same transaction. A failed guard is `consent_required` to the agent, never a 500.
- **Per-grant counters** live in `usage`, on items no transaction touches: `GRANT#<grantId>#MIN#<yyyymmddhhmm>` (`ttl` 1 day) and `GRANT#<grantId>#DAY#<yyyy-mm-dd>` (`ttl` 7 days). Keyed by `grantId`, so a reconnect starts fresh counts.

## Consequences

- **Cost:** one more on-demand table, $0 while idle (0005). About $4 a month at 1,000 agent users (grant reads and counter writes); revisit at 10,000.
- **Blast radius:** a bug in the MCP function can't widen a grant or change its status: it can write only `lastUsedOn`. At worst a call without the condition below could move `lastUsedOn`, so a grant left unused would not expire, or leave a stub item with no `status` (which authorizes nothing). IAM can't stop that; the repository's one `lastUsedOn` write and its test do.
- **Single-item agent writes become two-item transactions** (the write and its guard), so they cost two writes.
- **Existing MCP users** are asked to consent once when grants ship (#242), since nothing about their access is stored yet.
- **Not decided here:** the scope catalogue and limits (#237, #239, #241) and auto-apply on a grant, which first needs 0013 amended (#247, done in [0028](0028-auto-apply-for-one-trusted-agent.md)).

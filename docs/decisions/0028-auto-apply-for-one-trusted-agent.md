# 0028: Auto-apply: a trusted agent may submit without a per-application yes, once the person turns it on

- **Status:** Accepted
- **Date:** 2026-12-04
- **Task:** #247 (Round 5 of the agent grants design, approved 2026-12-01; the maintainer approved this amendment on 2026-12-04)
- **Amends:** [0013](0013-apply-flow-rules.md) ("the extension fills, the user submits")

## Context

Decision [0013](0013-apply-flow-rules.md) says the person reviews and clicks Submit on every application, and nothing submits on its own. Its reasons: every application reviewed and traceable, and within job sites' terms.

The agent grants design (decision [0027](0027-agent-grants-in-a-table-of-their-own.md); #273's tools) lets an assistant prepare an application (`application_packet`) and record it once the person says they submitted it (`record_application`). Some people want their assistant to submit routine applications without asking each time, once it has shown it applies the way they would. The design approved on 2026-12-01 calls this **auto-apply**: a setting on one agent's grant that the person turns on in the web app.

JobDeputy itself still never submits: an agent does, in its own browser or tools. JobDeputy decides whether a given application may go without the person's yes, records what the agent reports was sent, and stops issuing automatic packets (pauses auto-apply) when anything is off. It can't stop an agent itself.

## Options considered

1. **Keep 0013 as it is.** Every submit needs the person. Safe, but an assistant that already prepares the packet still has to stop and ask for each routine application, which is most of the work.
2. **Auto-apply for any agent the person picks, at once.** Easy to build, but nothing shows the agent applies well before it acts alone.
3. **Auto-apply per agent, unlocked by a clean streak, narrow by default, and paused on any trouble.** The person's own confirmed applications show the agent applies well; the person still turns it on, sets its limits, and can stop it at any time.

## Decision

Option 3. 0013 is amended: **the person reviews and submits every application, unless they have turned on auto-apply for one agent**, and then only within these rules. Choices #247–#249 left open are marked *(decided here)*.

- **JobDeputy never submits.** No tool, worker or extension of ours submits an application. An agent may, under auto-apply. The extension still never does (0013 stands for it).
- **Per agent, on its grant.** Auto-apply is a setting on one agent's grant ([0027](0027-agent-grants-in-a-table-of-their-own.md)), counted per `grantId`: a reconnect (a new `grantId`) starts from locked. Local and generic MCP grants (Claude Code, the shared "other apps" grant) are never eligible, since any program on the machine could be them.
- **States:** locked → available (streak met) → on (the person) → paused (trouble) → on again (the person). An edit or a revoke resets the streak and returns it to locked. A scope cut pauses it.
- **Locked until a clean streak of 10.** A clean application meets all of these:
  - a `record_application` by this grant, which the agent reports the person confirmed (JobDeputy can't verify that);
  - for the exact packet this grant was issued;
  - with no draft or answer changed between the packet and the record;
  - at least a minimum gap after the packet (a configuration value; #248 sets the default).

  The 10 must be distinct jobs at distinct companies, over at least 3 days. Within a row:
  - a record by this grant that isn't clean (no `packetId`, the packet changed, another grant's packet) resets the streak *(decided here)*;
  - records made in the web app or the extension count neither way;
  - undoing a clean record (its stage back to new) takes it out of the streak.
- **Only the person turns it on, in the web app.** An agent can never turn it on or change its settings. Turning it on shows the 10 applications behind the unlock and needs a recent real sign-in (`REAUTH_WINDOW_SECONDS`). After a pause, turning it on again needs no new streak, unless the pause came with a reset *(decided here)*.
- **Narrow by default.** `application_packet(mode=auto)` needs `applications:write`, `documents:read` and `profile:read`. Each automatic application must pass every check, or the agent gets `confirm_required` with the reasons:
  - **Score:** the agent's own rating of the job (`agentRating`, from `save_ratings`) at or above **85**, **and** 0013's ATS match at or above 80% *(decided here: the agent's rating is its own judgment, not a check, so the ATS match is the safeguard)*. The person may raise the 85, never lower it *(decided here)*;
  - **Lists:** the person's allowed roles, companies and locations, if set;
  - **Answers:** every question on the form, which the agent sends with the request, matched to one of the person's stored answers. The check covers only the questions the agent lists;
  - **Site:** a site we support that allows automated submits;
  - **Résumé:** a ready tailored version the person has marked approved (new: #249 adds the mark);
  - **Cooldown:** 0013's company cooldown (3 applications to a company in a rolling 30 days);
  - **Daily cap:** at most **5 automatic applications a day** (UTC). The person may lower it, never raise it above 5 *(decided here)*.
- **One reservation per application.** A passing packet carries a single-use `autoApplyId`, bound to one job, packet and grant, and takes one slot of the day's cap.
  - `record_application` with it commits the slot and records the application as `confirmedBy: auto`. This is new: `AppliedPacket.confirmedBy` widens from `person` to `person | auto`. An `auto` record never counts toward a streak.
  - A reservation not recorded within 1 hour frees its slot and pauses auto-apply.
  - A late record is still recorded (as `auto`, with the pause), never refused, since the application may already be sent.
  - An `autoApplyId` used with another job, packet or grant is refused.
- **Paused on trouble.** Any of these pauses auto-apply:
  - a failure the agent reports (#249 adds how);
  - a refused or late `record_application(autoApplyId)`;
  - an expired reservation;
  - the person editing a packet;
  - the person undoing an automatic application;
  - a revoke or a scope cut.

  The person turns it on again in the web app. Every change and pause is in the audit log (`grant.auto_apply_changed`, `grant.auto_apply_paused`).

## Why

The streak shows, on the person's own applications (as their agent reports them), that the agent applies the way they would, before it acts alone. The narrow defaults, the daily cap and the cooldown keep a mistake small. The person stays in control: they turn it on, set its limits, see every automatic application it recorded, and can stop it at once. Recording each automatic application against the packet we issued keeps applications traceable, as Phase 2 of the [problem statement](../problem-statement.md) asks.

## Consequences

- **What we can't prevent:**
  - an agent that submits without asking, whether auto-apply is off or it acts outside these rules;
  - an agent that fakes its reports: the streak rests on what the agent says the person confirmed, and a dishonest agent could fake one.

  We can only refuse automatic packets, record what the agent reports, and pause it. The docs and the consent page say so.
- **Where it is written:** the MCP function still writes nothing on a grant item but `lastUsedOn` ([0027](0027-agent-grants-in-a-table-of-their-own.md)'s IAM rule stands).
  - What agent calls change goes in `usage` items keyed by `grantId`: the streak, the reservations, the day's count and a pause flag. MCP already writes there.
  - The automatic check reads those items with the grant.
  - Only the person's web routes write `autoApply` on the grant itself.
  - #248 designs the exact items and documents them in [data-model.md](../data-model.md).
- **Data:** the grant's `autoApply` map (`state`, `cleanStreak`, `unlockedAt`, `enabledAt`, `minScore`, `dailyCap`, `roles`, `companies`, `locations`, `ruleIds`, `pausedReason`) is sketched in [data-model.md](../data-model.md)'s grants table; 0027 left it to this record. Also new: `confirmedBy: auto`, and the person's approval mark on a tailored version.
- **Name clash:** the existing "Auto apply" button and the extension's `auto-apply` message (decision [0020](0020-browser-extension-sign-in-and-permissions.md)) are unrelated: they fill the form, and the person submits. One of the two is renamed in the UI before Round 5 ships.
- **Job sites' terms:** only sites that allow automated submits are eligible. The supported list starts empty and grows one checked site at a time.
- **Build:** #248 (states, the clean streak and the unlock) and #249 (`application_packet(mode=auto)`, the daily cap, `record_application(autoApplyId)`). Nothing automatic ships before both.
- Revisit the streak length, the score and the daily cap after launch, with real numbers.

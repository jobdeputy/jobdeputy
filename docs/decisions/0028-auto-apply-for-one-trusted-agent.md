# 0028: Auto-apply: a trusted agent may submit without a per-application yes, once the person turns it on

- **Status:** Accepted
- **Date:** 2026-12-04
- **Task:** #247 (Round 5 of the agent grants design, approved 2026-12-01; the maintainer approved this amendment on 2026-12-04)
- **Amends:** [0013](0013-apply-flow-rules.md) ("the extension fills, the user submits")

## Context

Decision [0013](0013-apply-flow-rules.md) says the person reviews and clicks Submit on every application, and nothing submits on its own. Its reasons: every application reviewed and traceable, and within job sites' terms.

The agent grants design (decision [0027](0027-agent-grants-in-a-table-of-their-own.md); #273's tools) lets an assistant prepare an application (`application_packet`) and record it once the person says they submitted it (`record_application`). Some people want their assistant to submit routine applications without asking each time, once it has shown it applies the way they would. The design approved on 2026-12-01 calls this **auto-apply**: a setting on one agent's grant that the person turns on in the web app.

JobDeputy itself still never submits: an agent does, in its own browser or tools. JobDeputy decides whether a given application may go without the person's yes, records what was sent, and stops the agent when anything is off.

## Options considered

1. **Keep 0013 as it is.** Every submit needs the person. Safe, but an assistant that already prepares the packet still has to stop and ask for each routine application, which is most of the work.
2. **Auto-apply for any agent the person picks, at once.** Easy to build, but nothing shows the agent applies well before it acts alone.
3. **Auto-apply per agent, unlocked by a clean streak, narrow by default, and paused on any trouble.** The person's own confirmed applications show the agent applies well; the person still turns it on, sets its limits, and can stop it at any time.

## Decision

Option 3. 0013 is amended: **the person reviews and submits every application, unless they have turned on auto-apply for one agent**, and then only within these rules.

- **JobDeputy never submits.** No tool, worker or extension of ours submits an application. An agent may, under auto-apply, and the extension still never does (0013 stands for it).
- **Per agent, on its grant.** Auto-apply is a setting on one agent's grant ([0027](0027-agent-grants-in-a-table-of-their-own.md)). Local and generic MCP grants (Claude Code, the shared "other apps" grant) are never eligible: any program on the machine could be them.
- **Locked until a clean streak.** It becomes available only after **10 clean applications in a row** by that agent. A clean one is a `record_application` the person confirmed, for the exact packet JobDeputy issued, with no draft or answer changed between the packet and the record, at least a minimum gap after the packet. They must be 10 distinct jobs at distinct companies, over at least 3 days. Any edit of a packet, a revoke, or a scope cut resets the streak.
- **Only the person turns it on, in the web app.** An agent can never turn it on or change its settings. Turning it on shows the 10 applications behind the unlock and needs a recent real sign-in.
- **Narrow by default.** Each automatic application must pass every check, or the agent must ask the person (`confirm_required`, with the reasons):
  - the agent's own score for the job at or above **85** (the person may raise it);
  - the person's allowed roles, companies and locations, if set;
  - every question answered from the person's stored answers (nothing invented);
  - a site we support that allows automated submits;
  - a résumé version the person approved;
  - 0013's company cooldown (3 applications to a company in a rolling 30 days);
  - at most **5 automatic applications a day** (the person may lower it).
- **One reservation per application.** A passing packet carries a single-use `autoApplyId`, reserved for 1 hour; `record_application` with it commits the day's count and records the application as `confirmedBy: auto`.
- **Paused on trouble.** A failed submit, an error, the person editing a packet, a revoke, or a scope cut pauses auto-apply. The person turns it on again in the web app. Every change and pause is in the audit log (`grant.auto_apply_changed`, `grant.auto_apply_paused`).

## Why

The streak shows, on the person's own applications, that the agent applies the way they would, before it acts alone. The narrow defaults, the daily cap and the cooldown keep a mistake small. The person stays in control: they turn it on, set its limits, see every application it made, and can stop it at once. Recording each automatic application against the packet we issued keeps applications traceable, as Phase 2 of the [problem statement](../problem-statement.md) asks.

## Consequences

- **What we can't prevent:** an agent that submits without asking, with auto-apply off or outside its rules. We can only refuse to issue an automatic packet, record what the agent reports, and pause it. Docs and the consent page say so.
- **Job sites' terms:** only sites that allow automated submits are eligible; the supported list starts empty and grows one checked site at a time.
- **Build:** #248 (states on the grant, the clean streak and the unlock) and #249 (`application_packet(mode=auto)`, the daily cap, `record_application(autoApplyId)`). Nothing automatic ships before both.
- **Data:** the grant's `autoApply` map (state, streak, unlock, settings, pause reason), already planned in [0027](0027-agent-grants-in-a-table-of-their-own.md)'s design; schema changes go in [data-model.md](../data-model.md) with each PR.
- Revisit the streak length, the score and the daily cap after launch, with real numbers.

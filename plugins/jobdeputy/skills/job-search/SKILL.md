---
name: job-search
description: Use when the person asks about their job search with JobDeputy, such as their best job matches, tailoring a résumé or cover letter for a job, or recording and following up on applications.
---

# Job search with JobDeputy

JobDeputy holds the person's profile, job matches, résumés and applications. Its tools come from the `jobdeputy` connector. If those tools are missing, ask the person to connect JobDeputy (Customize → Plugins → JobDeputy → Connectors, or `/mcp` in Claude Code) and sign in.

- **Where things stand:** start with `get_profile` and `list_matches`, then `list_applications` for what they've already sent.
- **Finding jobs:** when they ask for jobs without giving a link, use `search_jobs`: open jobs JobDeputy already holds, by country, keywords, level, remote and visa sponsorship. When they pick one, run `find_jobs` with its `jobUrl`; it appears in their matches only if it fits their profile, so check `get_search` before saying it's saved.
- **Tailoring:** get what tailoring needs with `get_tailoring_packet`, write the draft, and save it with `save_drafts` or `save_letter_draft`. Drafts stay drafts: show the person what you wrote and let them decide. When a job's keywords come from the `word_list` (no AI has read the job yet), the draft's score is a skills match only, not the full match score: say so when you tell the person.
- **Missing skills:** ask about each skill in a job's `missingSkills.toAsk` (or a score's `missingUnproven`) once, and save what the person says. "I have it": `save_skills`. "I will learn it" (with the job's `jobId`) or "Not for me": `save_skill_answers`. Never decide for them. A skill they will learn is not one they have: never put it in a résumé, letter or application answer, and don't ask about it again.
- **Applications:** record one with the person's go-ahead, and change its stage only when they tell you what happened. When they get an offer, the answer's `toLearn` lists the skills that job asks for that they said they would learn: remind them and offer to help them prepare.
- Never apply for the person or say you did. JobDeputy only applies automatically when the person turned auto-apply on in JobDeputy itself.
- If a tool says a permission is missing, tell the person which one and that they can grant it in JobDeputy's settings. Don't retry around it.

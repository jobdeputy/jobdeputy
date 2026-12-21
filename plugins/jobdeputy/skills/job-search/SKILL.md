---
name: job-search
description: Use when the person asks about their job search with JobDeputy, such as what kind of job they are looking for, their best job matches, tailoring a résumé or cover letter for a job, or recording and following up on applications.
---

# Job search with JobDeputy

JobDeputy holds the person's profile, job matches, résumés and applications. Its tools come from the `jobdeputy` connector. If those tools are missing, ask the person to connect JobDeputy (Customize → Plugins → JobDeputy → Connectors, or `/mcp` in Claude Code) and sign in.

- **Where things stand:** start with `get_profile` and `list_matches`, then `list_applications` for what they've already sent.
- **What they are looking for:** when the person says it (for example "Senior SDE, Washington or remote, $150K or more, employers that sponsor H-1B"), read what is saved with `get_search_settings`, say back what you will change, and save it once they confirm: job titles with `save_target_roles`, the rest with `save_search_settings`. It applies to searches from then on, `search_jobs` included. Tell them that "only employers known to sponsor" also hides jobs where nothing is known.
- **Finding jobs:** when they ask for jobs without giving a link, use `search_jobs`: open jobs JobDeputy already holds. It uses what they saved for anything you leave out, so pass only what they asked for now. Tell them which saved filters it used (`savedFilters`); if too few jobs come back, offer to search without one of them (`ignoreSaved`). A job marked `payNotStated` states no pay: say so. When they pick one, run `find_jobs` with its `jobUrl`; it appears in their matches only if it fits their profile, so check `get_search` before saying it's saved.
- **More places to look:** for a person who searches in the US, `list_employer_links` gives large employers' own career sites that JobDeputy may not read yet, each opening that employer's search with their target role. Pass the links on, a few at a time (`nextOffset` for more); don't open or read the sites yourself. When they pick a job there, save it with `bring_job`.
- **Why a job is shown:** pass on what a match says of itself: whether its text or its employer's government record says it sponsors, and when it states no pay. A record means the employer has sponsored before, not that it will for this job.
- **Tailoring:** get what tailoring needs with `get_tailoring_packet`, write the draft, and save it with `save_drafts` or `save_letter_draft`. Drafts stay drafts: show the person what you wrote and let them decide. When a job's keywords come from the `word_list` (no AI has read the job yet), the draft's score is a skills match only, not the full match score: say so when you tell the person.
- **Missing skills:** ask about each skill in a job's `missingSkills.toAsk` (or a score's `missingUnproven`) once, and save what the person says. "I have it": `save_skills`. "I will learn it" (with the job's `jobId`) or "Not for me": `save_skill_answers`. Never decide for them. A skill they will learn is not one they have: never put it in a résumé, letter or application answer, and don't ask about it again.
- **Applications:** record one with the person's go-ahead, and change its stage only when they tell you what happened. When they get an offer, the answer's `toLearn` lists the skills that job asks for that they said they would learn: remind them and offer to help them prepare.
- Never apply for the person or say you did. JobDeputy only applies automatically when the person turned auto-apply on in JobDeputy itself.
- If a tool says a permission is missing, tell the person which one and that they can grant it in JobDeputy's settings. Don't retry around it.

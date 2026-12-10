# The labelled titles

The hand-labelled set the IT pack is measured on, and gated by in CI (#379; decision [0034](../../../../docs/decisions/0034-shared-catalog-tables-sources-and-fields.md), section 4). Nothing here is fetched at run time, in CI or in a Lambda.

| File | What it holds |
|---|---|
| `titles.tsv` | One job title a line: `id`, `country` (`US`, `GB`, `IN` or `unknown`), `source` (the adapter whose feed listed it: `greenhouse`, `lever`, `ashby`, `workable`) and `title`, exactly as posted |
| `labels.tsv` | The label of each `id`: `it` with one of the pack's nine families, `not`, or `unsure` |
| `LABELLING.md` | The labelling guide: what counts as IT, each family, and the hard cases, decided before any title was labelled |

## Where the titles come from

Job titles are facts, not anyone's work, but we say where they came from. **These are titles of real jobs, as their employers posted them on public job boards, read on 10 December 2026** from the public job-board feeds of four applicant tracking systems: Greenhouse's Job Board API, Lever's Postings API, Ashby's public job posting API and Workable's public widget feed, the same feeds the catalog's adapters read. The boards were chosen by hand from the board lists credited in [docs/runbooks/catalog.md](../../../../docs/runbooks/catalog.md) (ats-scrapers), for a spread of employers with offices in the US, the UK and India: software companies, banks and lenders, retailers and restaurants, healthcare, logistics, hotels and members' clubs, energy, schools and charities. No employer is listed here; a title that names its employer's brand or team ("… - Paytm Money") keeps it, as posted, since that is part of the title the classifier reads.

How they were read: 56 requests in all, one at a time, with our own user agent (`JobDeputyBot`), each host's robots.txt first and obeyed, at least 1.5 seconds between two requests to one host, no retries. Only the titles, their places and the source were kept; the downloads were kept outside the repository and deleted.

How the set was made from them:

1. The places of each job were read with the country packs (`readJobPlaces`): the feed's own country code first, then the place text. `country` is that country when it is one of the three, and `unknown` when the packs could not place the job. Jobs placed only in other countries were left out.
2. Identical titles of one employer were kept once.
3. Titles with an email address or a phone number would have been left out (there were none), as would titles naming a person (none either).
4. A sample with a fixed seed: every title placed in the US, the UK or India, and 150 of the `unknown` ones, with no employer giving more than 5% of the rows. The order of the rows is shuffled; the `id` says nothing about the employer.

**No personal data:** no employer column, board, job ID, link, address or person's name is kept; only the title, the country and the source.

## Changing the set

Add rows only from public postings, in the same way, and label them under `LABELLING.md` before running the classifier on them. Never change a label to make the gate pass: a label changes only when it was a plain mistake under the guide, with the reason in the pull request. The gate's test is `test/classify-gate.test.ts`.

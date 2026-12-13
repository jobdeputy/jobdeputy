# The labelled titles

The labelled set the IT pack is measured on, and gated by in CI (#379; decision [0034](../../../../docs/decisions/0034-shared-catalog-tables-sources-and-fields.md), section 4). Nothing here is fetched at run time, in CI or in a Lambda.

| File | What it holds |
|---|---|
| `titles.tsv` | One job title a line: `id`, `country` (`US`, `GB`, `IN` or `unknown`), `source` (the adapter whose feed listed it: `greenhouse`, `lever`, `ashby`, `workable`) and `title`, exactly as posted |
| `labels.tsv` | The label of each `id`: `it` with one of the pack's nine families, `not`, or `unsure` |
| `LABELLING.md` | The labelling guide: what counts as IT, each family, and the hard cases |

## Who labelled the titles

**The labels were made by an AI model, Claude Opus 5.5 (as the commits' co-author line says), not by a person.** The model followed the written guide `LABELLING.md`, read each title alone, and labelled every row in one pass before the classifier was run on the rows. Two labels were corrected after the first measurement, as plain mistakes under the guide; the pull request (#472) lists them. Four more were changed on 2026-12-11 to follow the maintainer's [ruling](https://github.com/jobdeputy/jobdeputy/issues/379#issuecomment-7636638957) on product managers of a financial product (`not` to `unsure`); `LABELLING.md` lists them. One more changed on 2026-12-12, to follow the maintainer's scope ruling on solutions architects (`unsure` to `it`); `LABELLING.md` lists it.

- **How far they were checked:** in review, a second pass by the same kind of model agreed on 199 of 200 sampled rows. That is not independent validation: the same kind of model may make the same mistakes. **No person has checked the labels yet.** Until one has (below), the gate measures the pack against a model's reading of the guide.
- **What git shows about blindness, and what it cannot:** the guide was committed first (dd4a4d01), then the labels (48093588), and only after that the measuring code and the gate. Git shows that order. It cannot show that the classifier was never run on these titles before the labels were committed: a run outside the repository leaves no trace in it.

## Human spot-check

How a person checks the labels, and where the result goes:

1. `pnpm --filter @jobdeputy/catalog spot-check:labelled sample /tmp/spot-check.tsv` writes 200 rows, chosen with the fixed seed 379, as `id`, `title` and empty `label` and `family` columns. The file holds no labels, so they cannot sway you. Write it outside the repository.
2. Fill in each row under `LABELLING.md`, from the title alone: `it` with a family, `not` or `unsure`.
3. `pnpm --filter @jobdeputy/catalog spot-check:labelled compare /tmp/spot-check.tsv` prints how many labels and families agree, and every disagreement.
4. Record the result in the table below, in the same pull request as any label it corrects (each correction listed with its reason, as for any label change).

| Date | Rows | Labels agree | Families agree (both IT) | Labels changed |
|---|---|---|---|---|
| none yet | | | | |

## Where the titles come from

Job titles are facts, not anyone's work, but we say where they came from. **These are titles of real jobs, as their employers posted them on public job boards, read on 10 December 2026** from the public job-board feeds of four applicant tracking systems: Greenhouse's Job Board API, Lever's Postings API, Ashby's public job posting API and Workable's public widget feed, the same feeds the catalog's adapters read. The boards were chosen by hand from the board lists credited in [docs/runbooks/catalog.md](../../../../docs/runbooks/catalog.md) (ats-scrapers), for a spread of employers with offices in the US, the UK and India: software companies, banks and lenders, retailers and restaurants, healthcare, logistics, hotels and members' clubs, energy, schools and charities. Most of the platforms' boards belong to technology employers, and the set leans that way: 28.6% of its rows are IT. **There is no employer column; some titles name the employer or its product as posted** (about 100 rows, such as "… - Paytm Money"), since that is part of the title the classifier reads.

How they were read: 56 requests in all, one at a time, with our own user agent (`JobDeputyBot`), each host's robots.txt first and obeyed, at least 1.5 seconds between two requests to one host, no retries. Only the titles, their places and the source were kept; the downloads were kept outside the repository and deleted.

How the set was made from them:

1. The places of each job were read with the country packs (`readJobPlaces`): the feed's own country code first, then the place text. `country` is that country when it is one of the three, and `unknown` when the packs could not place the job. Jobs placed only in other countries were left out.
2. Identical titles of one employer were kept once.
3. Titles with an email address or a phone number were to be left out (there were none).
4. A sample with a fixed seed: every title placed in the US, the UK or India, and 150 of the `unknown` ones, with no employer giving more than 5% of the 1,361 rows sampled (68 at most). The order of the rows is shuffled; the `id` says nothing about the employer.
5. In review, 4 rows were removed because each points at one identifiable person's post (an assistant to named executives, two "Office of the CEO/COO" roles, a branch named by its street corner): 1,357 rows remain. That leaves the largest employers at 68 of 1,357, 5.01%, a hair over the 5% the sample was drawn to; the downloads are deleted, so which employer cannot be checked now.

**No personal data:** no employer column, board, job ID, link, address or person's name is kept; only the title, the country and the source.

## Changing the set

Add rows only from public postings, in the same way, and label them under `LABELLING.md` before running the classifier on them. Never change a label to make the gate pass: a label changes only when it was a plain mistake under the guide, with the reason in the pull request. The gate's test is `test/classify-gate.test.ts`.

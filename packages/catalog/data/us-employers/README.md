# US IT employers

The data behind the US coverage number (#557). The result is in [docs/studies/us-coverage.md](../../../../docs/studies/us-coverage.md). Nothing here is read at run time, in CI (except by the test that checks the files) or in a Lambda, and nothing here changes what the catalog reads. One list is made from it: the Workday career sites the app links to (#634, `packages/shared/src/workday-employers.ts`).

| File | What it holds |
|---|---|
| `us-it-employers.tsv` | The fixed list: each employer's cleaned name (`key`), its name in the USCIS file, its approved H-1B petitions, the IT part of its filings, and whether that part came from its own `filings` or from its `industry`'s average |
| `lca-names.tsv` | Employers the two government files name differently, matched by hand |
| `findings.tsv` | What was checked by hand: the hiring platform, the address of the job list, the source and the date. Never product data: only `measure-coverage.ts` reads it |
| `match-sample.tsv` | 60 random matches made by code, checked by hand: `right`, `part` (the right employer, but one region or unit of it), `wrong` or `unsure` |
| `workday-links.tsv` | #634: every employer the study puts on Workday: the name its link shows, whether everyone who searches in the US is linked to it (`link`, `yes` or `no`), another of its sites on the open list where the study matched only a part of it (`board`), and why |

"By hand" here means that an AI agent (Claude Opus 5.5) looked at the sources one employer at a time. No person has checked the rows yet.

## The columns of `findings.tsv`

- `employer`: rows with the same name are one employer. A `platform` of `=` means "the same as its other row".
- `platform`: `own` is the employer's own job site; `none` means no public job list was found; `unknown` means it could not be told.
- `how`: `page` (its careers page was opened), `list` (the open list names the board and its address says whose it is; the board was not opened), `search` (a web search) or `repo` (already decided in this repository).
- `why`: `top` (a large employer), `sample` (one of 50 random employers that no board matched) or `match` (a code match the sample showed to be only a part of the employer).

## Sources

| Source | Used for | Licence |
|---|---|---|
| USCIS H-1B Employer Data Hub, fiscal year 2023 (partial file) | employers and approved petitions | US government work, public domain |
| US Department of Labor, LCA disclosure files, fiscal year 2023, quarters 1 to 4 (`dol.gov/agencies/eta/foreign-labor/performance`) | the IT part of each employer's filings. The files also name people; only the employer, occupation code, status and visa class are read, and no person's data is kept | US government work, public domain |
| `kalil0321/ats-scrapers`, commit f2428a56 (2026-12-20) | the open board list, all platforms | MIT |
| The dev catalog's import checks and US snapshots | which boards we hold | ours |

Pages were opened with the client name `careers-page-check/1.0`, after reading the site's robots.txt. A page that refused is marked in its note.

## How to run it again

1. Download the USCIS file, the four LCA files and the open list's CSV files. Copy `catalog/snapshots/v1/us/` from the dev bucket (reading only), and have the last import's `results.jsonl`.
2. Only when the list of employers should change: `pnpm --filter @jobdeputy/catalog coverage:lca <q1.xlsx> … > lca-counts.tsv`, then `pnpm --filter @jobdeputy/catalog coverage:employers <uscis.csv> lca-counts.tsv`.
3. `pnpm --filter @jobdeputy/catalog measure:coverage --uscis <uscis.csv> --lists <folder> --checks <results.jsonl> --snapshots <folder>` prints every table. `--all` adds every employer.
4. After adding findings, draw a new sample with `--sample 60`, check it by hand and replace `match-sample.tsv`. The sample is drawn from the matches of that run, so it changes when the findings do.

## The Workday links (#634)

`measure:coverage … --workday-links` (the same four inputs) writes `packages/shared/src/workday-employers.ts` from the study and `workday-links.tsv`; run `pnpm format` after it. It stops when a Workday employer is not in `workday-links.tsv`, or a row there is no longer one. A site is left out (`no`) when it is `uncertain`, only a `part` of the employer, or its pages `refused` our check. Review by reading these files and the open list only: **never open a Workday site with a program** (#503).

When an adapter, a link or a permission changes, change `PLATFORM_REACH` in `scripts/coverage.ts`.

# Title lists

The classifier ([#376](https://github.com/jobdeputy/jobdeputy/issues/376)) finds a job's occupation by looking its title up in three open lists. This folder holds each list trimmed to what the lookup needs: one line per title, as `code<TAB>kind<TAB>title`. `pnpm --filter @jobdeputy/catalog build:titles` turns the three files into `src/classify/titles.generated.json`, the one file the code reads.

Nothing here is fetched at run time, in CI or in a Lambda.

| File | List | Release | Code | Kinds |
|---|---|---|---|---|
| `onet.tsv` | O\*NET Database: Occupation Data, Job Titles, Sample of Reported Titles | 31.0 | O\*NET-SOC | `o` the occupation's own title, `r` a title people reported, `a1` to `a9` another title, by how many of O\*NET's sources have it |
| `uk-soc.tsv` | UK SOC 2020 Volume 2, the coding index | Version 14, 27 August 2026 | ISCO-08 (the index gives one for every entry) | `d` the default entry for its word, `p` a plain entry, `q` an entry that holds only with a qualifier (an industry or an added term) |
| `esco.tsv` | ESCO occupations, English labels | v1.2.0 | ISCO-08 (the group the occupation belongs to) | `p` the preferred label, `a` an alternative label |

## Licences and credits

Each list may be used and changed, also commercially, when its source is credited. **The credits below must be shown in the product wherever classified jobs are shown or given out** (a credits page linked from the footer is enough). The quoted wording is the publishers' own; do not shorten it. O\*NET also recommends a link to a list of the changes: "What we changed" below is that list. The web app shows them at `/credits` (`apps/web/src/components/public/credits-page.tsx`, words in `copy.creditsPage`), linked from the site footer; a test there checks each credit against this file, so change both together.

### O\*NET

- **Publisher:** U.S. Department of Labor, Employment and Training Administration (USDOL/ETA), through the National Center for O\*NET Development.
- **Source:** <https://www.onetcenter.org/database.html> (the CSV files `job_titles.csv`, `occupation_data.csv` and `sample_of_reported_titles.csv`).
- **Licence:** [Creative Commons Attribution 4.0 International](https://creativecommons.org/licenses/by/4.0/); the terms are at <https://www.onetcenter.org/license_db.html>.
- **Credit:**

  > This page includes information from the [O\*NET 31.0 Database](https://www.onetcenter.org/database.html) by the U.S. Department of Labor, Employment and Training Administration (USDOL/ETA). Used under the [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) license. O\*NET® is a trademark of USDOL/ETA. JobDeputy has modified all or some of this information. USDOL/ETA has not approved, endorsed, or tested these modifications.

### UK SOC 2020 coding index

- **Publisher:** Office for National Statistics (ONS).
- **Source:** <https://www.ons.gov.uk/methodology/classificationsandstandards/standardoccupationalclassificationsoc/soc2020/soc2020volume2codingrulesandconventions> (the zip of CSV files; the index is `SOC2020_volume2_thecodingindexv4.csv`, in Windows-1252).
- **Licence:** [Open Government Licence v3.0](https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/).
- **Credit:**

  > Contains public sector information licensed under the Open Government Licence v3.0.

  Beside it, name the source: Office for National Statistics, SOC 2020 Volume 2, the coding index.

### ESCO

- **Publisher:** European Commission.
- **Source:** the ESCO API, <https://ec.europa.eu/esco/api/resource/occupation> (every occupation of the scheme `http://data.europa.eu/esco/concept-scheme/occupations`, `language=en`, `selectedVersion=v1.2.0`). The importer fetches it when no file is given. The download page asks for an email address, so it is not used.
- **Licence:** free reuse for any purpose under [Commission Decision 2011/833/EU](https://eur-lex.europa.eu/eli/dec/2011/833/oj), on two conditions the Commission states in [ESCO's questions and answers](https://esco.ec.europa.eu/en/about-esco/faq): the statement below is published, and a modified or adapted version is clearly indicated as such.
- **Credit:**

  > This service uses the ESCO classification of the European Commission. JobDeputy uses a part of it (the English occupation labels and their ISCO-08 groups) in a modified form.

## What we changed

- Kept only the titles and their codes; every other column, description and file is left out.
- O\*NET: a title with its short form ("Chief Executive Officer (CEO)") is also listed under the short form.
- UK index: the title is the index's own natural word order column; the kind comes from its `D`, `ADD` and `IND` columns.
- When the table is built: titles are lower-cased, plurals and British spellings are brought to one form, titles of more than eight words and catch-all titles ("…, All Other") are left out, and a title keeps at most three codes of each kind, the likeliest first.

## A new release

1. Download the list's files (the table above) to a folder outside the repo.
2. `pnpm --filter @jobdeputy/catalog import:titles onet <job_titles.csv> <occupation_data.csv> <sample_of_reported_titles.csv>`, `… import:titles uk-soc <the index .csv>`, or `… import:titles esco`.
3. Change the release here, in `src/classify/release.ts`, and in the credit when it names one.
4. `pnpm --filter @jobdeputy/catalog build:titles`, then the tests. A test fails when the generated file is not the one the three lists give.
5. Raise `CLASSIFIER_VERSION` when codes change, so stored jobs are classified again.

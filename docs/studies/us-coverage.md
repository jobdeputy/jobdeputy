# US coverage: how many US IT employers we reach

Measured 2026-12-20 for #557, on the dev catalog. In prod the catalog is off, so there the "read" part is zero.

**JobDeputy reads or links to 2.7% of US IT employers today; weighted by approved H-1B petitions, 7.7%. Using everything already built, it would be 19.0%, or 30.3% weighted. The target is 95%.**

| | Employers | Share | Weighted | With what is built: employers | Share | Weighted |
|---|---|---|---|---|---|---|
| **Read** | 45 | 2.7% | 1.9% | 105 | 6.2% | 3.4% |
| **Link** | 1 (Amazon) | 0.1% | 5.7% | 217 | 12.8% | 26.9% |
| **Ask** permission first | 352 | 20.8% | 29.4% | 136 | 8.0% | 8.2% |
| **Not reached** | 282 | 16.7% | 45.2% | 222 | 13.1% | 43.8% |
| **Unknown** | 1,012 | 59.8% | 17.8% | 1,012 | 59.8% | 17.8% |

"With what is built" means three things: add the boards on the open list for adapters that are on, switch on the reviewed adapters that are off, and show Workday links to everyone. Workday is under "ask" today because its adapter waits for permission (#503) and its link shows only to a person who already has one of its jobs.

Among the 100 largest employers, the share is 2.0% today and 38.0% with what is built.

## What adds the most

| Action | Employers | Adds | Weighted |
|---|---|---|---|
| Show Workday links to everyone (#503) | 216 | 12.8% | 21.2% |
| Build links to the 10 largest own sites, one each | 10 | 0.6% | 19.5% |
| Build a SuccessFactors link (then review terms to read it) | 27 | 1.6% | 5.9% |
| Build an Oracle link (then permission to read it, #507) | 42 | 2.5% | 5.6% |
| Build an Avature link | 13 | 0.8% | 2.8% |
| Build a SmartRecruiters link (then permission to read it, #508) | 90 | 5.3% | 2.4% |
| Build a Phenom link | 11 | 0.7% | 2.4% |
| Build an Eightfold link | 7 | 0.4% | 2.3% |
| Build links to the other 58 own sites, one each | 58 | 3.4% | 5.4% |
| Add the listed boards for adapters that are on | 50 | 3.0% | 1.2% |
| Switch on Zoho Recruit and Pinpoint | 10 | 0.6% | 0.2% |

The 10 largest own sites: Cognizant, Tata Consultancy Services, Infosys, Google, Apple, Meta, Capgemini, IBM, Compunnel, Tech Mahindra.

**95% is not in reach by adapters alone.** If every employer with a known job list were read or linked, we would reach 40.1% of employers, 82.2% weighted. In a random sample of 50 employers that no board matched, 24 had a job list we could find. If the rest are like them, the most we could reach is about 67% of employers, or 89% weighted. Many of the others are small IT staffing firms with a contact page and no job list.

## By hiring platform

| Platform | Our way in today | Employers | Share | Weighted |
|---|---|---|---|---|
| Own site | no adapter, no link | 68 | 4.0% | 25.0% |
| Workday | link checked; shown only to a person who has one of its jobs | 216 | 12.8% | 21.2% |
| SuccessFactors | reader built, terms not reviewed | 27 | 1.6% | 5.9% |
| Amazon | link shown to everyone | 1 | 0.1% | 5.7% |
| Oracle | needs permission (#507) | 42 | 2.5% | 5.6% |
| Avature | no adapter, no link | 13 | 0.8% | 2.8% |
| Greenhouse | on | 73 | 4.3% | 2.5% |
| SmartRecruiters | needs permission (#508) | 90 | 5.3% | 2.4% |
| Phenom | reader built, terms not reviewed | 11 | 0.7% | 2.4% |
| Eightfold | no adapter, no link | 7 | 0.4% | 2.3% |
| iCIMS | reader built, terms not reviewed | 28 | 1.7% | 1.3% |
| TalentBrew | no adapter, no link | 4 | 0.2% | 1.2% |
| Lever | on | 13 | 0.8% | 0.4% |
| Ashby | on | 5 | 0.3% | 0.2% |
| 33 others | mostly no adapter | 80 | 4.7% | 3.3% |
| None found | – | 2 | 0.1% | 0.0% |
| Unknown | – | 1012 | 59.8% | 17.8% |

## How it was measured

1. **The employers.** The USCIS file of approved H-1B petitions (fiscal year 2023) has only a two-digit industry code. That code misses banks and shops with thousands of engineers. So each employer's IT share comes from its own visa filings, which name the occupation (US Department of Labor, 2023). An employer is on the list when its petitions times its IT share is at least 10: 1,772 names, which are 1,692 employers and 107,893 petitions.
2. **The boards.** 193,596 boards of the open list, matched by name with the catalog's own sponsor matcher.
3. **By hand.** "By hand" means that an AI agent (Claude Opus 5.5) looked at the sources one employer at a time; no person has checked its answers yet. 346 employers (20.4%; 73.2% weighted) were checked this way, among them the largest. A careers page was opened, or the open list or a web search gave the address. Each has its source and date in [`findings.tsv`](../../packages/catalog/data/us-employers/findings.tsv). Code matched 393 more (23.2%; 11.6% weighted). No board matched the other 953 (56.3%; 15.1% weighted) and they were not looked up: they count as unknown, never as covered.
4. **How often code is right.** 60 random code matches were checked by hand. For 41 the employer was confirmed, 36 of them fully. The other 5 were a board for one region or unit only (12% of the 41; 95% interval 5% to 26%). None was the wrong employer (at most 9%). For 19 the pages did not settle it.

How to run it again: [`packages/catalog/data/us-employers/README.md`](../../packages/catalog/data/us-employers/README.md).

## What the numbers do not show

- **They count employers, not jobs.** "Read" means the dev catalog holds the employer's board and publishes US jobs from it, not that every job of that employer is there.
- **Only employers who sponsor H-1B visas are on the list.** Employers that never sponsor, most of government and defence, and most small firms are missing.
- **The weighted number leans to outsourcing firms.** 14 large ones hold 19% of the petitions. Petitions are also not openings: many are renewals.
- **The petition file is partial and from 2023.** Some employers have since merged, closed or changed platform.
- **Some own sites can only ever be a link.** Infosys refused our bot (#560), and a refusal is kept: we never read a site that said no, under any client name. Amazon's terms forbid it too.
- **"Link" and "own site" are not tested one by one.** A link needs a checked search address for each platform or site before it can be shown.
- **Many findings rest on the open list, not on opening the board.** Those rows say `list`. Some careers pages refused the check, and their notes say so.
- **"With what is built" is a plan, not a promise.** It needs a larger catalog stage, and a decision on #503.

## The 50 largest employers not covered

"Adds" is the share of petitions; "Total" adds them up from the top. All but PayPal and Elevance Health were checked by hand.

| # | Employer | Petitions | Platform | Action | Adds | Total |
|---|---|---|---|---|---|---|
| 1 | Cognizant | 3,989 | own site | build a link; an adapter would be new work | 3.7% | 3.7% |
| 2 | Tata Consultancy Services | 3,777 | own site | build a link; an adapter would be new work | 3.5% | 7.2% |
| 3 | Infosys | 3,472 | own site | build a link; its site refused our bot (#560), so never read | 3.2% | 10.4% |
| 4 | Google | 2,460 | own site | build a link; an adapter would be new work | 2.3% | 12.7% |
| 5 | Microsoft | 2,066 | Eightfold | build a link; an adapter would be new work | 1.9% | 14.6% |
| 6 | Deloitte | 2,054 | Avature | build a link; an adapter would be new work | 1.9% | 16.5% |
| 7 | Apple | 1,825 | own site | build a link; an adapter would be new work | 1.7% | 18.2% |
| 8 | Meta | 1,537 | own site | build a link; an adapter would be new work | 1.4% | 19.6% |
| 9 | JPMorgan Chase | 1,525 | Oracle | build a link; ask permission to read (#507) | 1.4% | 21.0% |
| 10 | HCLTech | 1,455 | SuccessFactors | build a link; review terms to read | 1.3% | 22.4% |
| 11 | Capgemini | 1,427 | own site | build a link; an adapter would be new work | 1.3% | 23.7% |
| 12 | Walmart | 1,327 | Workday | show its Workday link to everyone (#503) | 1.2% | 24.9% |
| 13 | EY | 1,220 | SuccessFactors | build a link; review terms to read | 1.1% | 26.1% |
| 14 | IBM | 1,131 | own site | build a link; an adapter would be new work | 1.0% | 27.1% |
| 15 | Intel | 1,112 | Workday | show its Workday link to everyone (#503) | 1.0% | 28.2% |
| 16 | LTIMindtree | 1,087 | SuccessFactors | build a link; review terms to read | 1.0% | 29.2% |
| 17 | Oracle | 1,015 | Oracle | build a link; ask permission to read (#507) | 0.9% | 30.1% |
| 18 | Accenture | 998 | Workday | show its Workday link to everyone (#503) | 0.9% | 31.0% |
| 19 | Wipro | 906 | SuccessFactors | build a link; review terms to read | 0.8% | 31.9% |
| 20 | Cisco | 884 | Phenom | build a link; review terms to read | 0.8% | 32.7% |
| 21 | Compunnel | 738 | own site | build a link; an adapter would be new work | 0.7% | 33.4% |
| 22 | Fidelity Investments | 735 | Workday | show its Workday link to everyone (#503) | 0.7% | 34.1% |
| 23 | Qualcomm | 721 | Workday | show its Workday link to everyone (#503) | 0.7% | 34.7% |
| 24 | Tech Mahindra | 716 | own site | build a link; an adapter would be new work | 0.7% | 35.4% |
| 25 | Capital One | 685 | Workday | show its Workday link to everyone (#503) | 0.6% | 36.0% |
| 26 | PwC | 608 | Phenom | build a link; review terms to read | 0.6% | 36.6% |
| 27 | Citi | 587 | Workday | show its Workday link to everyone (#503) | 0.5% | 37.1% |
| 28 | CVS Health | 554 | Workday | show its Workday link to everyone (#503) | 0.5% | 37.6% |
| 29 | Salesforce | 498 | Workday | show its Workday link to everyone (#503) | 0.5% | 38.1% |
| 30 | Tesla | 497 | own site | build a link; an adapter would be new work | 0.5% | 38.6% |
| 31 | ByteDance | 474 | own site | build a link; an adapter would be new work | 0.4% | 39.0% |
| 32 | Mphasis | 434 | RippleHire | build a link; an adapter would be new work | 0.4% | 39.4% |
| 33 | Visa | 420 | Workday | show its Workday link to everyone (#503) | 0.4% | 39.8% |
| 34 | General Motors | 402 | own site | build a link; an adapter would be new work | 0.4% | 40.2% |
| 35 | NVIDIA | 394 | Workday | show its Workday link to everyone (#503) | 0.4% | 40.5% |
| 36 | Virtusa | 387 | Phenom | build a link; review terms to read | 0.4% | 40.9% |
| 37 | Broadcom | 382 | Workday | show its Workday link to everyone (#503) | 0.4% | 41.2% |
| 38 | Eviden (Atos Syntel) | 373 | SuccessFactors | build a link; review terms to read | 0.3% | 41.6% |
| 39 | CGI | 368 | Njoyn | build a link; an adapter would be new work | 0.3% | 41.9% |
| 40 | UnitedHealth Group (Optum) | 361 | TalentBrew | build a link; an adapter would be new work | 0.3% | 42.3% |
| 41 | Charter Communications | 355 | TalentBrew | build a link; an adapter would be new work | 0.3% | 42.6% |
| 42 | PayPal | 332 | Workday | show its Workday link to everyone (#503) | 0.3% | 42.9% |
| 43 | Intuit | 322 | TalentBrew | build a link; an adapter would be new work | 0.3% | 43.2% |
| 44 | Bank of America | 320 | Workday | show its Workday link to everyone (#503) | 0.3% | 43.5% |
| 45 | Elevance Health | 320 | Workday | show its Workday link to everyone (#503) | 0.3% | 43.8% |
| 46 | Barclays | 319 | Workday | show its Workday link to everyone (#503) | 0.3% | 44.1% |
| 47 | eBay | 314 | Workday | show its Workday link to everyone (#503) | 0.3% | 44.4% |
| 48 | Dell Technologies | 309 | Oracle | build a link; ask permission to read (#507) | 0.3% | 44.7% |
| 49 | Hewlett Packard Enterprise | 307 | Workday | show its Workday link to everyone (#503) | 0.3% | 45.0% |
| 50 | Bloomberg | 296 | Avature | build a link; an adapter would be new work | 0.3% | 45.2% |

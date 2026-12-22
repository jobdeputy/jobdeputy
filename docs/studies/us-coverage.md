# US coverage: how many US IT employers we reach

Measured 2026-12-20 for #557, on the dev catalog, and again on 2026-12-21 from the same files with Workday's links shown to everyone (#634). In prod the catalog is off, so there the "read" part is zero.

**JobDeputy reads or links to 14.5% of US IT employers; weighted by approved H-1B petitions, 27.7%. Before #634 it was 2.7%, or 7.7% weighted. Using everything already built, it would be 18.0%, or 29.1% weighted. The target is 95%.**

| | Employers | Share | Weighted | With what is built: employers | Share | Weighted |
|---|---|---|---|---|---|---|
| **Read** | 45 | 2.7% | 1.9% | 105 | 6.2% | 3.4% |
| **Link** (Amazon, and 199 on Workday) | 200 | 11.8% | 25.7% | 200 | 11.8% | 25.7% |
| **Ask** permission first | 153 | 9.0% | 9.4% | 153 | 9.0% | 9.4% |
| **Not reached** | 282 | 16.7% | 45.2% | 222 | 13.1% | 43.8% |
| **Unknown** | 1,012 | 59.8% | 17.8% | 1,012 | 59.8% | 17.8% |

"With what is built" means two things: add the boards on the open list for adapters that are on, and switch on the reviewed adapters that are off. Of the study's 216 employers on Workday, 17 are not linked, because their site could not be confirmed, is for one part of the employer, or refused our check ([`workday-links.tsv`](../../packages/catalog/data/us-employers/workday-links.tsv) says why for each). They count under "ask": reading Workday waits for permission (#503).

Among the 100 largest employers, the share is 36.0% today and 37.0% with what is built.

**After this measurement (2026-12-21):** links to the largest employers' own searches (#636, #653, #657, #660) bring the 100 largest to 93, counting two whose boards the catalog reads once they are added. This is a count by hand; the tables here are not measured again. The other 7: CitiusTech and Mphasis listed no US job that day, Persistent Systems showed no job list, and Mastech Digital, HTC Global Services, Eficens Systems and L&T Technology Services have none we could find. eBay and Verizon are now linked too, so 15 of the study's Workday employers are not.

**2026-12-22: 20 more links checked in a browser (#557).** Atlassian (103), American Airlines (95), Starbucks (89), EPAM (88), Perficient (87), Citizens (81), John Deere (78), KPMG (77), GlobalLogic (74), Akamai (74), Ericsson (69), Netflix (68), KPIT (64), Nokia (62), Collabera (60), Macy's (59), Visionet (58), Fortinet (57), Photon (55) and Verisk (54) are now linked in the US, at their own job search. Together they add a weight of 1,452 (estimated IT petitions, the number in brackets), about 1.3% of the study's 107,893 petitions. Each address was opened one by one in an ordinary browser, at a person's pace, and seen to list US jobs; no JobDeputy server or worker code calls these sites (a guard test keeps their hosts out of it). Some are weaker than a full search: Atlassian's page seemed to ignore the keywords, KPIT's address searches the word "software", and Visionet's the software category in North America. Like the note above, this is a count by hand; the tables are not measured again.

4 more, checked the same way that day: Staples (53), Nutanix (52), NetApp (51) and Delta Air Lines (48), a weight of 204 (about 0.2% of the petitions).

**2026-12-22: the 100 largest reach 97.** Three of the 7 above were opened again in an ordinary browser, a load or two each, and seen to list US jobs: Mastech Digital (146) at its consultant job list (jobs.mastech.com), HTC Global Services (127) at its US job list, and CitiusTech (123), whose job list (33 jobs, mostly in India) had one in Nashville, TN. All three are now linked in the US, a weight of 396; no address takes keywords, so the person searches there. CitiusTech's job list address carries a token, so the link is its careers page, one click from Open Roles. L&T Technology Services is linked too, below. Of the other 3, Persistent Systems' careers site did not load, Eficens Systems' careers page was not found, and Mphasis was not checked again.

6 more, checked the same way that day, at their own job search or board: L&T Technology Services (108; its jobs site, jobs.ltts.com, with the United States; its main careers page refused the browser), Apexon (104, counting Infostretch), ERP Analysts (98), Synopsys (73, counting Ansys; with the United States), Denken Solutions (52) and Infomatics (48), a weight of 483. L&T's search matched the keywords loosely (field and design engineers for "software engineer"). Apexon, ERP Analysts, Denken Solutions and Infomatics list only US jobs, a handful to a few dozen, and their addresses take no keywords. Rechecked and still left out: ZS Associates (site under maintenance), Moody's (its search address gave a content error) and Epsilon (did not load).

## What adds the most

| Action | Employers | Adds | Weighted |
|---|---|---|---|
| Build links to the 10 largest own sites, one each | 10 | 0.6% | 19.5% |
| Build a SuccessFactors link (then review terms to read it) | 27 | 1.6% | 5.9% |
| Build an Oracle link (then permission to read it, #507) | 42 | 2.5% | 5.6% |
| Build an Avature link | 13 | 0.8% | 2.8% |
| Build a SmartRecruiters link (then permission to read it, #508) | 90 | 5.3% | 2.4% |
| Build a Phenom link | 11 | 0.7% | 2.4% |
| Build an Eightfold link | 7 | 0.4% | 2.3% |
| Build links to the other 58 own sites, one each | 58 | 3.4% | 5.4% |
| Add the listed boards for adapters that are on | 50 | 3.0% | 1.2% |
| Check the 17 Workday sites left out, then link them | 17 | 1.0% | 1.2% |
| Switch on Zoho Recruit and Pinpoint | 10 | 0.6% | 0.2% |

The 10 largest own sites: Cognizant, Tata Consultancy Services, Infosys, Google, Apple, Meta, Capgemini, IBM, Compunnel, Tech Mahindra.

**95% is not in reach by adapters alone.** If every employer with a known job list were read or linked, we would reach 40.1% of employers, 82.2% weighted. In a random sample of 50 employers that no board matched, 24 had a job list we could find. If the rest are like them, the most we could reach is about 67% of employers, or 89% weighted. Many of the others are small IT staffing firms with a contact page and no job list.

## By hiring platform

| Platform | Our way in today | Employers | Share | Weighted |
|---|---|---|---|---|
| Own site | no adapter, no link | 68 | 4.0% | 25.0% |
| Workday | link shown to everyone who searches in the US, for 199 of them (#634) | 216 | 12.8% | 21.2% |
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
- **"Link" and "own site" are not tested one by one.** A link needs a checked search address for each platform or site before it can be shown. Workday's was checked on one employer's site, and no request is made to the others, so a Workday site that has moved is not noticed.
- **Many findings rest on the open list, not on opening the board.** Those rows say `list`. Some careers pages refused the check, and their notes say so.
- **"With what is built" is a plan, not a promise.** It needs a larger catalog stage.

## The 50 largest employers not covered

"Adds" is the share of petitions; "Total" adds them up from the top. All were checked by hand.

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
| 12 | EY | 1,220 | SuccessFactors | build a link; review terms to read | 1.1% | 24.8% |
| 13 | IBM | 1,131 | own site | build a link; an adapter would be new work | 1.0% | 25.9% |
| 14 | LTIMindtree | 1,087 | SuccessFactors | build a link; review terms to read | 1.0% | 26.9% |
| 15 | Oracle | 1,015 | Oracle | build a link; ask permission to read (#507) | 0.9% | 27.8% |
| 16 | Wipro | 906 | SuccessFactors | build a link; review terms to read | 0.8% | 28.7% |
| 17 | Cisco | 884 | Phenom | build a link; review terms to read | 0.8% | 29.5% |
| 18 | Compunnel | 738 | own site | build a link; an adapter would be new work | 0.7% | 30.2% |
| 19 | Tech Mahindra | 716 | own site | build a link; an adapter would be new work | 0.7% | 30.8% |
| 20 | PwC | 608 | Phenom | build a link; review terms to read | 0.6% | 31.4% |
| 21 | Tesla | 497 | own site | build a link; an adapter would be new work | 0.5% | 31.9% |
| 22 | ByteDance | 474 | own site | build a link; an adapter would be new work | 0.4% | 32.3% |
| 23 | Mphasis | 434 | RippleHire | build a link; an adapter would be new work | 0.4% | 32.7% |
| 24 | General Motors | 402 | own site | build a link; an adapter would be new work | 0.4% | 33.1% |
| 25 | Virtusa | 387 | Phenom | build a link; review terms to read | 0.4% | 33.4% |
| 26 | Eviden (Atos Syntel) | 373 | SuccessFactors | build a link; review terms to read | 0.3% | 33.8% |
| 27 | CGI | 368 | Njoyn | build a link; an adapter would be new work | 0.3% | 34.1% |
| 28 | UnitedHealth Group (Optum) | 361 | TalentBrew | build a link; an adapter would be new work | 0.3% | 34.5% |
| 29 | Charter Communications | 355 | TalentBrew | build a link; an adapter would be new work | 0.3% | 34.8% |
| 30 | Intuit | 322 | TalentBrew | build a link; an adapter would be new work | 0.3% | 35.1% |
| 31 | eBay | 314 | Workday | check its Workday site by hand, then link it | 0.3% | 35.4% |
| 32 | Dell Technologies | 309 | Oracle | build a link; ask permission to read (#507) | 0.3% | 35.7% |
| 33 | Bloomberg | 296 | Avature | build a link; an adapter would be new work | 0.3% | 35.9% |
| 34 | Goldman Sachs | 290 | Oracle | build a link; ask permission to read (#507) | 0.3% | 36.2% |
| 35 | NTT DATA | 281 | Phenom | build a link; review terms to read | 0.3% | 36.5% |
| 36 | L&T Technology Services | 278 | unknown | look it up by hand | 0.3% | 36.7% |
| 37 | Birlasoft | 277 | SuccessFactors | build a link; review terms to read | 0.3% | 37.0% |
| 38 | UST | 277 | own site | build a link; an adapter would be new work | 0.3% | 37.2% |
| 39 | Hexaware | 268 | Oracle | build a link; ask permission to read (#507) | 0.2% | 37.5% |
| 40 | Ford | 262 | TalentBrew | build a link; an adapter would be new work | 0.2% | 37.7% |
| 41 | LinkedIn | 254 | own site | build a link; an adapter would be new work | 0.2% | 38.0% |
| 42 | Stanford University | 254 | Oracle | build a link; ask permission to read (#507) | 0.2% | 38.2% |
| 43 | Kforce | 253 | own site | build a link; an adapter would be new work | 0.2% | 38.4% |
| 44 | Randstad Digital | 248 | own site | build a link; an adapter would be new work | 0.2% | 38.7% |
| 45 | Cummins | 245 | Oracle | build a link; ask permission to read (#507) | 0.2% | 38.9% |
| 46 | University of Michigan | 233 | own site | build a link; an adapter would be new work | 0.2% | 39.1% |
| 47 | Uber | 207 | Oracle | build a link; ask permission to read (#507) | 0.2% | 39.3% |
| 48 | AMD | 201 | iCIMS | build a link; review terms to read | 0.2% | 39.5% |
| 49 | Charles Schwab | 199 | iCIMS | build a link; review terms to read | 0.2% | 39.7% |
| 50 | American Express | 196 | Oracle | build a link; ask permission to read (#507) | 0.2% | 39.9% |

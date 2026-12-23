# India coverage: the 100 largest IT employers in India

Measured 2026-12-21 for #559. **Before this study JobDeputy reached none of the 100 for someone searching in India**: India is not a launched country in the catalog, and employer links were given only in the US and GB.

**Step 1 is done:** the Workday links already built for the US are shown to people who search in India, under "Large employers in India" (`IN_EMPLOYERS` in `packages/shared/src/employer-countries.ts`; see [catalog.md](../flows/catalog.md#bridge-links-498)). That is 21 of the 100. **Step 2 is done:** 33 India addresses opened in a browser on 2026-12-22 are linked too ([below](#the-links-checked-in-a-browser-on-2026-12-22)), 30 of them among the 100, so 51 of the 100, plus Amazon through its own search link (the Amazon bridge, which already serves IN) now have a link.

## The measure, and its limits

- No open data counts IT staff in India per employer. **Size** is each employer's India headcount from a public source: a results release, an annual report, a company page, or news. The table below names each one. 22 of the 100 have no source and are marked as estimates.
- For Indian IT services firms that report only a global total, India is taken as 85% of it. Several numbers are dated (IBM's is from 2017) or conflict across sources (Barclays). **Rank 40 versus 60 is a judgment, not a measurement.**
- **Headcount is total staff, not IT staff.** Genpact, Amazon, Paytm, Zomato and Movate rank high on size, but much of their staff is in operations or sales.
- **Who is on the list:** 141 candidates named by hand (by AI agents, Claude Opus 5.5; no person has checked the list): Indian IT services and engineering firms, global IT services and consulting firms, the GCCs of US and European banks, retailers and tech firms, and Indian product companies. The 100 largest by estimate were kept. Banks' own Indian IT staff and staffing firms were left out. A different choice would change perhaps 15 to 25 of the 100, mostly in the lower half.
- **No request was made to any careers site or Workday host.** Platforms come from the addresses and snippets web search results showed, or from the US study's findings where the employer's global site serves India too. An address shape (SuccessFactors, Phenom, Avature, TalentBrew) is a strong hint, not a confirmation.

## Classes

| Class | Employers | Who |
|---|---|---|
| Reachable: an adapter exists and the board is known | 3 | Paytm (Lever), PhonePe (Greenhouse), Zoho (Zoho Recruit, off) |
| An adapter we lack | 44 | Oracle 12, SuccessFactors 11, Phenom 5, SmartRecruiters 3, Avature 3, TalentBrew 3, RippleHire 2, Eightfold 2, iCIMS, BrassRing and Njoyn 1 each |
| Workday (reading waits on #503) | 22 | 21 are in our US Workday links and are now linked for India; LSEG's site is not confirmed |
| Own site (a link is possible) | 22 | TCS, Infosys, IBM, Tech Mahindra, Amazon, Jio, Coforge, Bank of America, Persistent, Flipkart and others |
| Unknown | 9 | Standard Chartered, Kyndryl, Publicis Sapient, LTTS, Zomato, Amdocs, Tata Technologies, Philips, Sopra Steria |

## What would add the most

| Action | Employers | Needs |
|---|---|---|
| Show the Workday links in India (done, #559) | 21 | code only: a Workday link filters no country |
| India addresses for the employer links built for the US (`EMPLOYER_SITES`: TCS, Wipro, HCLTech, Capgemini, Deloitte, IBM and others) | 27 | a person opens each in a browser first, as for the US |
| New links (Infosys, Cognizant's India site, HSBC, Mphasis, Jio, Bank of America's own site and others) | 38 | a person opens each first |
| Launch IN in the catalog, switch on Zoho Recruit, add the Paytm, PhonePe and Zoho boards | 3 | the maintainer's yes |
| Oracle reading (#507) | 12 | permission |
| SuccessFactors reading (#396) | 11 | SAP's terms review; the most staff by headcount |

Never given for India, though linked for the US (since 2026-12-22 most of them are linked for India at an address of their own, [below](#the-links-checked-in-a-browser-on-2026-12-22)):

- **Bank of America's Workday site** (`lateral-us`): it is for the US only; India's jobs are on its own site.
- **Every `EMPLOYER_SITES` US link** whose address searches the United States, by a location or country filter (JPMorgan Chase, IBM, Oracle, Wipro, HCLTech, EY, Birlasoft, Hexaware, Dell Technologies, American Express, Ford, Goldman Sachs, Zensar's location facet, UnitedHealth Group for Optum) or by being the US site (Capgemini's `us-en`, PwC's `jobs-us`, Deloitte's US `apply.deloitte.com`). The others among the 100 (TCS, Tech Mahindra, Cisco, Virtusa, NTT DATA, UST, Coforge, CGI, LTIMindtree, SAP) filter no country in their address, but are not yet opened for India: they wait for a person to open an India address.

Uncertain: for Northern Trust and PayPal, that India's jobs are on the same Workday site is not confirmed. Naukri, foundit and Internshala stay never-read; a partnership request is the only way in. Darwinbox and Keka do not appear among the 100; a sample of mid-size Indian employers would show whether either is worth building.

## The links checked in a browser on 2026-12-22

Before this, India had 21 links, all Workday sites whose address filters no country. On 2026-12-22, 51 India addresses were opened one by one in an ordinary browser at a person's pace, each with the keywords "software engineer"; no JobDeputy server or worker code calls these sites, and a guard test keeps their hosts out of it. The 7 Workday employers among the 100 were not opened (no Workday host is opened). Each address was built from the US or UK link's parameters, or found on the employer's own careers page; where a site rewrote the address it was given (Bank of America's `country=India`), the address it wrote is the one linked.

An address counts as **works** when, reopened directly, it listed jobs in India for the keywords (or, for TCS, Infosys and Flipkart, whose addresses take no keywords, India's jobs). 34 work; 33 are now linked for IN (Amazon is left to the Amazon bridge, which already serves India, so it is not shown twice), at the address as it was opened (`abroad.IN` in `packages/shared/src/employer-sites.ts`, or `ABROAD_SITES` for those with no US entry), with the person's own keywords in place of "software engineer"; the US and UK addresses are unchanged. Apple, Meta and ServiceNow are not among the 100 and come after them in `IN_EMPLOYERS` (101 to 103). Bank of America is linked at its own India site, never its US-only Workday site.

| India rank | Employer | Results | Where the address came from |
|---|---|---|---|
| 1 | Tata Consultancy Services | 1208 | its en-IN search; no keywords (as for the UK) |
| 3 | Infosys | 1022 | `countrycode=IN`; no keywords (typed on the page, not in the address) |
| 4 | Cognizant | 291 | its india-en site with the country fields |
| 5 | Wipro | 2840 | `locationsearch=India` |
| 6 | HCLTech | 5333 | the country facet set to India |
| 8 | Deloitte (USI) | 135 | its USI site, India only; keywords in the path |
| 9 | IBM | 1829 | the US link with India |
| 14 | EY GDS | 1532 | the country facet set to IN |
| 15 | JPMorgan Chase | 96 | the US link with India |
| 16 | HSBC | 31 | `locationsearch=India` |
| 18 | NTT DATA | 301 | NTT DATA Inc's SuccessFactors site (not the global Phenom one) |
| 19 | Optum / UnitedHealth Group | 133 | its TalentBrew path with India's ID (the short path does not filter) |
| 21 | Oracle | 257 | the US link with India |
| 25 | Bank of America | 5 | its own site, `searchstring=India` (5 on the first page) |
| 26 | Bosch Global Software Technologies | 677 | jobs.bosch.com, `country=in` |
| 27 | Standard Chartered | 85 | its SuccessFactors site, `locationsearch=India` |
| 28 | Hexaware | 5 | the US link with India (5 jobs, loosely matched) |
| 32 | Publicis Sapient | 65 | `country=India` (without it, the site adds the United States) |
| 34 | Dell Technologies | 49 | the US link with India |
| 37 | Flipkart | 69 | its job list, India only; no keywords |
| 39 | BNY | 69 | its Oracle site with `location=India` |
| 45 | Microsoft | 97 | the UK link with India |
| 46 | SAP Labs India | 77 | its country filter |
| 50 | Ericsson | 53 | its Eightfold site with India |
| 68 | Google | 120 | the UK link with India |
| 73 | PwC Acceleration Centers India | 514 | its AC India page (514 jobs: the keywords may be ignored) |
| 76 | Birlasoft | 106 | the US link with `locationsearch=India` |
| 79 | Goldman Sachs | 45 | the US link with India |
| 80 | Zensar | 26 | its Oracle site with `location=India` |
| 85 | American Express | 10 | the US link with India |
| - | Apple | 183 | its en-in site, `india-INDC` (`india-IND` is Indianapolis) |
| - | Meta | 11 | its office filter, one per city (Bangalore, Hyderabad, Gurgaon, Mumbai) |
| - | ServiceNow | 81 | its country filter |

Infosys refused our bot (#560) and Optum's terms forbid scraping: both are links only, as every one here is. Some counts are loose keyword matches (Wipro 2,840, HCLTech 5,333). Not linked:

- **Wrong country** (no address filters India; the person would pick it on the page): Tech Mahindra, Cisco, Virtusa, CGI, LTIMindtree, UST, Coforge, Quest Global, UBS, GlobalLogic, Kyndryl (Cisco and GlobalLogic were linked later, below).
- **No list found**: Mphasis, Jio Platforms, Persistent Systems, L&T Technology Services, Zomato / Eternal (it hires by referral only).
- **Blocked**: Capgemini (results never loaded; to check in a person's own browser).
- **Workday, not opened**: Accenture, Genpact, DXC Technology, Citi, Deutsche Bank, State Street and Qualcomm, already linked at their Workday sites.

## The 100

"Size" is India's headcount as the source gives it; "Next" is what would reach the employer.

| Rank | Employer | Size | Source | Platform | Next |
|---|---|---|---|---|---|
| 1 | Tata Consultancy Services | 584,519 global; ~85% assumed India | TaxTMI / The Wire, FY26 (Mar 2026) | own | India address |
| 2 | Accenture | ~300,000 in India | techobserver.in (2025) | workday | **linked** |
| 3 | Infosys | 328,594 global; ~87% South Asia | Business Today Apr 2026; Revelio for the split | own | new link |
| 4 | Cognizant | 256,900 in India (of 351,600) | Business Standard, Dec 2025 | phenom | new link |
| 5 | Wipro | 242,156 global; ~85% assumed India | Business Today, Q4 FY26 | successfactors | India address |
| 6 | HCLTech | ~223,000 global; ~85% assumed India | Monster company profile, Mar 2025 | successfactors | India address |
| 7 | Capgemini | ~175,000 in India (mid-2025) | PeopleMatters / BusinessLine, Aug 2025 | successfactors | India address |
| 8 | Deloitte (USI and India) | ~140,000 in India, USI included | Romal Shetty, Jan 2026 (hrkatha, dqindia) | avature | India address |
| 9 | IBM | ~130,000 in India (dated) | Business Standard, 2017 (latest India figure) | own | India address |
| 10 | Tech Mahindra | 147,623 global; ~85% assumed India | Business Today, Q4 FY26 | own | India address |
| 11 | Genpact | ~120,000 in India (estimate) | estimate (Revelio: ~84% of ~147k in South Asia) | workday | **linked** |
| 12 | Amazon | ~120,000 all India; tech share not given | Business Today, 2025 | amazon | browser look |
| 13 | LTIMindtree | 86,447 global; ~85% assumed India | LTIMindtree Q2 FY26 factsheet | successfactors | India address |
| 14 | EY GDS | ~60,000 in India | YourStory, May 2025 | successfactors | India address |
| 15 | JPMorgan Chase | ~55,000 in India | Reuters via ThePrint, 2024 | oracle | India address |
| 16 | HSBC | 47,423 in India (23,000+ in tech) | Business Standard from HSBC annual report, Dec 2025 | successfactors | new link |
| 17 | DXC Technology | 40,200+ in India | DXC press release Jun 2023; India fact sheet | workday | **linked** |
| 18 | NTT DATA | ~40,000 in India | Businessworld 2025/26 | successfactors | India address |
| 19 | Optum / UnitedHealth Group | 34,000+ in India | Optum India brochure (undated) | talentbrew | India address |
| 20 | Citi | ~33,000 in India | VisaVerge, 2025 | workday | **linked** |
| 21 | Oracle | ~28,800-40,000 before 2026 cuts | PeopleMatters 2025; Business Today Mar 2026 (cuts) | oracle | India address |
| 22 | Mphasis | ~31,000 global, mostly India | estimate, no source found | ripplehire | new link |
| 23 | Jio Platforms | 30,000+ tech (estimate) | estimate, no source found | own | new link |
| 24 | Coforge | 34,896 global; ~85% assumed India | Q2 FY26 results coverage | own | India address |
| 25 | Bank of America | ~29,400 (BA Continuum) | businessofgcc.com, Aug 2025 | own | new link |
| 26 | Bosch Global Software Technologies | 27,000+ in India | Bosch careers snippet; Revelio 37,407 (2025) | smartrecruiters | new link |
| 27 | Standard Chartered | 27,000+ in GBS India | sc.com GBS India page (undated) | unknown | browser look |
| 28 | Hexaware | ~32,000 global (estimate) | estimate, no source found | oracle | India address |
| 29 | Paytm | ~25,000 (estimate) | estimate, no source found | lever | board |
| 30 | Kyndryl | 23,725 in India | Great Place to Work India (undated) | unknown | browser look |
| 31 | Persistent Systems | 26,224 global; ~85% assumed India | Persistent Q2 FY26 results | own | new link |
| 32 | Publicis Sapient | ~20,000-25,000 (estimate) | estimate (Revelio 2026 South Asia ~24,676) | unknown | browser look |
| 33 | L&T Technology Services | 24,035 global; ~85% assumed India | SightsinPlus, Q2 FY27 | unknown | browser look |
| 34 | Dell Technologies | ~20,000+ (estimate) | estimate (Business Today 2025: 2nd-largest outside US) | oracle | India address |
| 35 | Deutsche Bank | 20,000+ in India | People Matters, 2025 | workday | **linked** |
| 36 | State Street | ~19,000-22,000 in India | statestreet.com leader bio (undated) | workday | **linked** |
| 37 | Flipkart | ~20,000 (estimate) | estimate (Tracxn 18,938) | own | new link |
| 38 | Virtusa | 18,787 in India | Great Place to Work India (undated) | phenom | India address |
| 39 | BNY | 18,000 in India | Business Standard, CEO interview, May 2025 | oracle | new link |
| 40 | CGI | ~18,000 in India | Tattvam Media 2026; CGI India brochure 2021 | njoyn | India address |
| 41 | Zoho | ~17,856 global, mostly India | 6figr tracker, Aug 2025 | zohorecruit | board |
| 42 | Qualcomm | ~17,000-20,000 (derived) | Hans India / Goodreturns, Nov 2026 (derived) | workday | **linked** |
| 43 | Quest Global | ~20,000 global (estimate) | estimate, no source found | phenom | new link |
| 44 | Zomato / Eternal | 16,375 permanent (group) | Mint / NewsBytes on Eternal FY25 annual report | unknown | browser look |
| 45 | Microsoft | 16,000+ all India | news.microsoft.com, 2021 | eightfold | new link |
| 46 | SAP Labs India | ~15,000 (Labs) | Business Today, Aug 2025 | successfactors | India address |
| 47 | UBS | 15,000+ in India | ubs.com India careers page (2025-26) | brassring | new link |
| 48 | UST | ~15,000+ (dated) | older reports | own | India address |
| 49 | GlobalLogic | ~15,000 in India | Business Standard 2025 | own | new link |
| 50 | Ericsson | ~15,000 (estimate) | estimate, no source found | eightfold | new link |
| 51 | Nokia | ~15,000 (estimate) | estimate, no source found | oracle | new link |
| 52 | Salesforce | ~14,000 in India | Inc42, FY25 | workday | **linked** |
| 53 | Intel | 13,000+ in India | jobs.intel.com India page, 2024 | workday | **linked** |
| 54 | Honeywell | ~13,000 (HTS ~6,200) | honeywell.com/in (undated) | oracle | new link |
| 55 | Shell | ~13,000 all India | shell.in (undated) | talentbrew | new link |
| 56 | Ford Business Solutions | ~12,000 in India | S&P AutoTechInsight; Business Standard 2024 | talentbrew | India address |
| 57 | Movate | ~12,000 global (estimate) | estimate, no source found | own | new link |
| 58 | Tata Communications | ~12,000 global (estimate) | estimate, no source found | successfactors | new link |
| 59 | Amdocs | ~11,000 in India | Tribune India, Sep 2025 | unknown | browser look |
| 60 | KPIT Technologies | ~13,000 global (estimate) | estimate, no source found | own | new link |
| 61 | Synechron | 10,883 in India | Great Place to Work India (undated) | workday | **linked** |
| 62 | Tata Technologies | ~12,500 global (estimate) | estimate, no source found | unknown | browser look |
| 63 | Tata Elxsi | 11,973 global; ~85% assumed India | StockAnalysis (undated) | own | new link |
| 64 | Cyient | 11,884 global; ~85% assumed India | StockAnalysis, Mar 2025 | own | new link |
| 65 | Morgan Stanley | 10,000+ in India | morganstanley.com India careers article (undated) | workday | **linked** |
| 66 | Wells Fargo | ~10,000 in India | YourStory, May 2025 | workday | **linked** |
| 67 | Barclays | ~10,000 (sources conflict) | businessofgcc.com; Barclays 2019 release (19,000) | workday | **linked** |
| 68 | Google | 10,000+ in India | Business Standard, Feb 2025 | own | new link |
| 69 | Cisco | 10,000-12,000 (Bengaluru) | Cisco blog; businessofgcc.com 2023 | phenom | India address |
| 70 | Siemens | ~10,000 (Siemens Technology and Services) | Outlook Business, 2026 | avature | new link |
| 71 | Nagarro | ~10,000 (estimate) | estimate (17,695 global FY2024) | smartrecruiters | new link |
| 72 | EPAM | 10,000+ in India | EPAM newsroom, Apr 2025 | own | new link |
| 73 | PwC Acceleration Centers India | ~10,000 | Business Today, Sep 2026 | phenom | India address |
| 74 | Philips | ~9,000-10,000 | YourStory 2023; BusinessWorld 2024 | unknown | browser look |
| 75 | Fujitsu | ~9,400 (India delivery centre) | Business of GCC; Outlook India Apr 2024 | oracle | new link |
| 76 | Birlasoft | 10,882 global; ~85% assumed India | StockAnalysis, Mar 2025 | successfactors | India address |
| 77 | Societe Generale GSC | 9,000+ (India and Romania) | Societe Generale newsroom (undated) | own | new link |
| 78 | AMD | 9,000+ in India | Financial Express, Nov 2025 | icims | new link |
| 79 | Goldman Sachs | ~9,000 in India | Business Standard, Nov 2025 | oracle | India address |
| 80 | Zensar | 9,975 global; ~85% assumed India | StockAnalysis, Mar 2025 | oracle | India address |
| 81 | CitiusTech | ~9,000 global (estimate) | estimate; AmbitionBox 1k-5k India band | ripplehire | new link |
| 82 | Walmart Global Tech | ~8,000 Bengaluru | Deccan Herald, 2025 | workday | **linked** |
| 83 | Adobe | 8,000+ in India | Deccan Chronicle, 2026 | workday | **linked** |
| 84 | Northern Trust | 8,000+ in India | northerntrust.com Bengaluru and Pune pages | workday | **linked** |
| 85 | American Express | ~8,000 in India | businessofgcc.com (undated) | oracle | India address |
| 86 | ZS Associates | 8,000+ in India | zs.com India page | own | new link |
| 87 | Broadcom / VMware | ~8,000 (estimate) | estimate, no source found | workday | **linked** |
| 88 | LSEG | ~8,000 Bengaluru and Hyderabad | lseg.com Bengaluru page; GPTW 7,690 | workday | browser look |
| 89 | YASH Technologies | 7,500+ | AmbitionBox (undated) | successfactors | new link |
| 90 | Mercedes-Benz R&D India | ~7,000+ | Autocar Pro (undated) | own | new link |
| 91 | PhonePe | ~7,000 (estimate) | estimate, no source found | greenhouse | board |
| 92 | KPMG Global Services | 7,000+ (KGS); ~30,000 all KPMG India | AmbitionBox; LeadIQ Oct 2025 | oracle | new link |
| 93 | Fidelity Investments (FMR India) | ~6,500-7,000 | YourStory 2023 | workday | **linked** |
| 94 | Happiest Minds | 6,548 global | StockAnalysis (undated) | smartrecruiters | new link |
| 95 | PayPal | 6,000+ in India | Business Today, Sep 2026 | workday | **linked** |
| 96 | Mastercard | ~6,000+ | indianstartupnews, Oct 2024 | workday | **linked** |
| 97 | Sopra Steria | ~6,000 (estimate) | estimate, no source found | unknown | browser look |
| 98 | ValueLabs | ~6,000 global (estimate) | estimate, no source found | own | new link |
| 99 | Synopsys | ~6,000 (estimate) | estimate, no source found | avature | new link |
| 100 | Target | ~5,700 in India | YourStory, Aug 2026 | workday | **linked** |

## 2026-12-22: 5 more India addresses

L&T Technology Services (rank 33), Nokia (51), KPIT (60), EPAM (72) and Synopsys (99), all linked in the US already, were opened at an India address the same way, one load each, with "software engineer", and seen to list India's jobs, so India has 59 links:

| Rank | Employer | What it showed | The address |
|---|---|---|---|
| 33 | L&T Technology Services | 9, in Bangalore | its jobs site with `optionsFacetsDD_country=IN` |
| 51 | Nokia | 82, in India | `location=India` |
| 60 | KPIT | jobs in Pune and Bangalore | `country=India`, its word `software` |
| 72 | EPAM | jobs in Hyderabad, Bengaluru and Pune | its `/jobs/india` path |
| 99 | Synopsys | 67 | its search, with "India" after the keywords (no country filter in the address) |

Then Cisco (69) and Siemens (70): neither address has a country filter that works, but their own search finds India's jobs with "India" after the keywords (Cisco: 170 for "software engineer India", all in India by its country filter; Siemens: 252, in Noida and elsewhere). Both are linked that way, so India has 61 links. Cisco's UK search works the same way (20 for "software engineer United Kingdom"), so it is linked for the UK too (UK rank 51).

## 2026-12-22: 4 more India addresses

GlobalLogic (rank 49), Amdocs (59), Fujitsu (75) and Société Générale (77) were opened the same way, each with "software engineer" in the address exactly as JobDeputy builds it, and seen to list India's jobs, so India has 65 links:

| Rank | Employer | What it showed | The address |
|---|---|---|---|
| 49 | GlobalLogic | jobs in Chennai and Hyderabad | its US search with `location[]=india` |
| 59 | Amdocs | 3, all in India | its search with `location=India` |
| 75 | Fujitsu | 42 | its global site, `locationsearch=IN`, as its UK one |
| 77 | Société Générale | 40, in India | its search's India location filter |

Tried again and still not linked: CGI (its list ignores a country in the address; the filter is a form post), Tech Mahindra (its search is a form post), YASH Technologies (its country filter mixes in US jobs), Capgemini (results never load), Cyient and Honeywell (their sites refused the browser), Quest Global (no country filter). Kyndryl is on Workday and was not opened.

Then two lists of India's jobs that take no keywords (each showed the same jobs with any), linked as the UK's GCHQ and CACI UK are, so India has 67 links:

| Rank | Employer | What it showed | The address |
|---|---|---|---|
| 63 | Tata Elxsi | its openings, in Bangalore, Pune, Chennai and Trivandrum | its job openings page |
| 97 | Sopra Steria | 85 jobs, in Noida and elsewhere in India | its India careers site's job list |

Nagarro's job search was opened too, but whether its country filter works could not be read from the page, so it is not linked.


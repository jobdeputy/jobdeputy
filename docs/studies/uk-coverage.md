# UK coverage: the 100 largest UK IT employers

Ranked 2026-12-21 for #558; links checked 2026-12-22. The rank is in `GB_EMPLOYERS` (`packages/shared/src/employer-countries.ts`), and the links are shown under "Large UK employers" (see [catalog.md](../flows/catalog.md#bridge-links-498)).

## The rank

Employers are ordered by their UK headcount band in the gender pay gap service's open data for 2024 and 2025 (UK government, Open Government Licence v3.0), IT and telecom employers first within a band. Inside a band it is not a size order. No careers site was contacted to make the list.

## The links checked in a browser on 2026-12-22

Before this, the UK had 10 links, all Workday sites whose address filters no country (Barclays, Accenture, Citi, Salesforce, HP, FIS, Morgan Stanley, Mastercard, Visa, Expedia). On 2026-12-22, 36 UK addresses were opened one by one in an ordinary browser at a person's pace (no JobDeputy server or worker code ever calls these sites), each with the keywords "software engineer":

- **The UK versions of the US links (28).** Each was built from the US link's parameters or from public search results, then opened. Where the proposed address was global or wrong, the UK filter was picked in the site's own search box and the address it wrote was reopened directly (Bloomberg, Cognizant, TCS, Deloitte, SAP, Wipro, TikTok).
- **UK employers with no US link (10).** Their sites were found by web search, then opened, except the two on Workday (Lloyds, John Lewis), which were not.

An address counts as **works** when, reopened directly, it listed UK jobs for the keywords (or, for TCS and Sky, whose addresses take no keywords, UK tech jobs). 27 work and are now linked for GB:

| UK rank | Employer | Results | Where the address came from |
|---|---|---|---|
| 3 | BT | 57 | web search; `locationsearch=United Kingdom` |
| 5 | PwC | 47 | its UK site, jobs.pwc.co.uk |
| 11 | Marks & Spencer | 28 | `query=` (not `keywords=`) and its country filter |
| 15 | Cognizant | 41 | its UK site needs the country fields as well |
| 16 | Fujitsu | 9 | its global site, `locationsearch=GB` |
| 19 | Sky | 48 | its Product and Technology team; no keywords |
| 22 | Tata Consultancy Services | 42 | its en-GB search; no keywords (the keyword search needs a signed hash) |
| 24 | Deloitte | 56 | its UK Avature site, `/UKCareers/` |
| 25 | EY | 115 | the US link's country facet set to GB |
| 26 | KPMG | 39 | its UK site for experienced hires |
| 27 | Google | 28 | the US link with the United Kingdom |
| 28 | IBM | 54 | the US link with the United Kingdom |
| 29 | JPMorgan Chase | 208 | the US link with the United Kingdom |
| 30 | HSBC | 4 | web search; `locationsearch=GB` (few results: HSBC may list most roles elsewhere) |
| 34 | Bloomberg | 13 | its London location filter |
| 45 | Microsoft | 13 | the US link with the United Kingdom |
| 46 | Apple | 111 | its en-gb site, the whole UK |
| 47 | Meta | 46 | its London office filter |
| 49 | Oracle | 26 | the US link with the United Kingdom |
| 50 | SAP | 38 | its new site's country filter |
| 52 | Dell Technologies | 4 | the US link with the United Kingdom |
| 56 | Eviden (Atos) | 42 | the US link with the United Kingdom |
| 61 | Wipro | 23 | `locationsearch=GB` (the United Kingdom mixes in US jobs) |
| 62 | HCLTech | 99 | the US link's country facet set to the United Kingdom |
| 75 | ServiceNow | 39 | the US link with the United Kingdom |
| 76 | TikTok | 7 | its London location code |
| 91 | Goldman Sachs | 20 | the US link with the United Kingdom |

Each is linked exactly as it was opened, with the person's own keywords in place of "software engineer"; the US addresses are unchanged. Not linked:

- **Wrong country** (no address filters the UK; the person would pick it by hand): Tech Mahindra, CGI, Cisco, NTT DATA, Infosys (its site serves India, China and Manila only).
- **No results today** (the address is right): Uber, Jaguar Land Rover, Virgin Media O2.
- **Blocked**: Capgemini (results never loaded; to check in a normal browser).
- **Workday, not opened**: Lloyds Banking Group, John Lewis Partnership.

## 2026-12-22, batch 3

50 more UK sites were opened the same way, in an ordinary browser, each with "software engineer". 13 work and are now linked for GB, so GB has 50 links:

| UK rank | Employer | Results | The address |
|---|---|---|---|
| 8 | NatWest Group | 9 | its `/in/country/united-kingdom` path (a plain search mixes in India) |
| 21 | Vodafone | 24 | Eightfold, `location=United Kingdom` |
| 38 | BAE Systems | 13 | its "software engineering jobs in the UK" page, a category; no keywords |
| 39 | Rolls-Royce | 7 | `country=United Kingdom` before the keywords |
| 41 | Leonardo UK | 275 | its UK site (the keywords match loosely) |
| 42 | QinetiQ | 232 | `q=` (not `keywords=`) and `locationsearch=United Kingdom` |
| 57 | Avanade | 47 | its en-gb page filters to the UK but ignores the keywords; no keywords (its US link stays its Workday site) |
| 58 | Sopra Steria UK | 34 | its UK site |
| 65 | Kainos | 46 | `qcountry=United Kingdom` |
| 86 | Arm | 337 | `l=United Kingdom` |
| 88 | Just Eat Takeaway | 15 | `qcountry=United Kingdom` |
| 89 | Publicis Sapient | 17 | `country=United Kingdom` (beside its India address) |
| 95 | Standard Chartered | 9 | `locationsearch=United Kingdom` (beside its India address) |

Not linked:

- **On Greenhouse** (they work, but belong in the catalog as boards, not as links): Sony Interactive Entertainment, Monzo, Deliveroo.
- **Already linked**: Amazon (its UK search works: 26 results).
- **Weak** (no UK filter, few or unrelated results, or no keyword in the address): Tesco, Ocado Group, BBC, GCHQ, Thales UK, CACI UK, Version 1, Softcat, Electronic Arts, Rockstar Games, Checkout.com, FDM Group.
- **Keywords ignored**: Sainsbury's, Nationwide Building Society, Wise, UBS.
- **Wrong country** (the country filter is dropped): DXC Technology, Civica, Experian, Revolut, Starling Bank.
- **No results**: Kyndryl, Sage.
- **Blocked** (a bot check, 403 or a page that never loads): Capgemini UK, Capita, Santander UK, Aviva.
- **No search address found**: Legal & General, Computacenter, bet365, Kraken Technologies.
- **Workday, not opened**: The Access Group, Leidos UK.

## 2026-12-22, batch 4

Five of batch 3's "weak" employers were opened again the same way. The US links take an employer's list of US jobs alone, with no keywords (Mastech Digital, HTC Global Services, Apexon), and these are linked on the same terms, so GB has 55 links:

| UK rank | Employer | What it showed | The address |
|---|---|---|---|
| 9 | Tesco | 14 for "software engineer United Kingdom", all but one in London | its search with "United Kingdom" after the keywords (it has no country filter); with no keywords, its whole list |
| 32 | Nationwide Building Society | 120 jobs, UK only | its jobs list; it drops keywords. Not the US Nationwide, an insurer on Workday |
| 37 | GCHQ | its vacancies, in Cheltenham, London and Manchester | its vacancy board; no keywords |
| 64 | CACI UK | jobs in London | its job board; no keywords |
| 78 | Electronic Arts | 7 for "software engineer United Kingdom", all in the UK | as Tesco's |

Softcat was left out: its technical careers page has no list, only a link to search.

Cisco (51), "wrong country" in the first round, is linked too: its search finds the UK's jobs with "United Kingdom" after the keywords (20 for "software engineer United Kingdom"), so GB has 56 links.

## 2026-12-22, batch 5

Batch 3's "weak" and "blocked" employers were opened again the same way. Two now work, so GB has 58 links:

| UK rank | Employer | What it showed | The address |
|---|---|---|---|
| 36 | BBC | 4 for "software engineer", in London, Glasgow, Cardiff and Salford (one also lists its Washington bureau) | its search with `locationsearch=United Kingdom` |
| 40 | Thales UK | 87 for "software engineer United Kingdom", in Reading, Belfast, Glasgow and Crawley | its global search with "United Kingdom" after the keywords, as Cisco's |

Still not linked: Capgemini UK (results never load), CGI (its list ignores a country in the address; the filter is a form post), Tech Mahindra (a form post too), Ocado Group and Version 1 (no results in the address), FDM Group (no list).


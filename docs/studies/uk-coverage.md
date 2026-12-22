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

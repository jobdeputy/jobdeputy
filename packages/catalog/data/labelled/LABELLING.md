# How the titles are labelled

The guide for `labels.tsv` (#379). It was written before any title was labelled, and every label follows it. It says what a reader of the title alone should answer, not what the IT pack does.

**The current labels were made by an AI model (Claude Opus 5.5) following this guide, in one pass, from the title alone, before the classifier was run on the rows. No person has checked them yet;** `README.md` says how a person can spot-check them.

## The question

For each title: **is this an IT job, and which of the IT pack's nine families is it?** The answer is one of:

- `it`, with a family;
- `not`: the job is in another field;
- `unsure`: the title alone does not settle it. Unsure rows are reported on their own and count neither for nor against the gate.

Read only the title. The country and the source are not evidence. Do not guess the employer from the title. Words a title adds about the team, the place, the level, the contract or the shift ("Senior", "II", "(Remote)", "- Payments", "12-month FTC") change nothing unless they name the work.

**An IT job** is one whose main work is building, running, securing, testing or supporting software, data systems or computing infrastructure, or shaping a software product as its product manager, designer or technical programme manager. Working *with* software (most jobs do), selling it, hiring for it, teaching it, writing about it or auditing a company's books with it is not enough.

## The families

| Family | What it holds |
|---|---|
| `software` | Software, web, mobile, embedded and firmware engineers and developers; their engineering managers, heads and directors; CTO and VP Engineering; ERP, CRM and Salesforce developers; quant developers; a bare "Developer" or "Programmer" |
| `data` | Data engineers, analysts and scientists; analytics engineers; BI developers and analysts; machine-learning and AI engineers and researchers; database administrators and engineers; data governance and data quality; product analysts |
| `cloud` | DevOps, site reliability, platform, infrastructure, cloud, systems (IT), network (IT) and data-centre engineers and architects; release engineers, and build engineers of software (a title that says no more is `unclassified`: most build the product, #1180) |
| `security` | Information and cyber security: engineers, analysts, architects, GRC, identity and access, privacy engineers, application security, IT risk and IT audit, the CISO |
| `qa` | Software QA and test: test engineers and analysts, SDETs, test automation |
| `it-support` | IT support, service desk, desktop support, IT technicians, systems administrators, IT operations, IT managers and the CIO; application support; business-systems and SaaS administrators (Salesforce, Workday, NetSuite admins); technical support engineers for a software product; implementation and customer-success engineers |
| `product` | Product managers and owners of software or digital products, their heads and directors, the CPO |
| `design` | Product, UX and UI designers; UX researchers; content designers and UX writers; design managers of these |
| `tpm` | Technical programme and project managers, engineering programme managers, IT project managers, scrum masters and agile delivery managers in a technology team |

Where two families fit, take the one the role noun names ("Data Platform Engineer" is `data`; "Security Software Engineer" is `security`; "Machine Learning Platform Engineer" is `data`; "Salesforce Administrator" is `it-support`, "Salesforce Developer" is `software`).

## The hard cases, decided up front

| Title | Label | Why |
|---|---|---|
| Sales engineer, solutions engineer, solutions consultant, pre-sales engineer or consultant, sales/solutions architect in a sales team | `not` | The job is selling. |
| Solutions architect with nothing else | `it`, `software` | The maintainer's scope ruling on #379 (2026-12-12): solutions architects, and professional-services engineers and architects, are software's. With a cloud word ("AWS Solutions Architect") it is `cloud`; pre-sales ("Pre-Sales Solutions Architect"), support and customer success are `not`; with goods, a plant or a network of wires or radio it is `not` too. |
| Technical recruiter, engineering recruiter, talent partner for tech | `not` | The job is hiring. |
| Engineering manager, head or director of engineering, VP engineering, technical lead, staff/principal engineer, with no other field's word | `it`, `software` | On a job board these name software teams. With another field's word ("Maintenance Engineering Manager", "Director of Manufacturing Engineering") they are `not`. |
| Bare "Engineer", "Senior Engineer", "Staff Engineer" with a software team ("- Payments", "Growth", "Backend") | `it`, `software` | |
| An IT-adjacent manager: IT procurement, IT vendor manager, IT finance, technology recruiter, account manager for a software product, technical account manager | `not` | The work is buying, money, hiring or the customer relationship. |
| IT manager, head of IT, IT director, CIO | `it`, `it-support` | |
| Data entry, data operations associate, data annotation, data labelling, data collection | `not` | Clerical work on data, not building data systems. |
| Engineering with no software word: mechanical, electrical, civil, structural, process, manufacturing, chemical, maintenance, facilities, field service, quality (in a plant), hardware, RF, building services | `not` | The pack holds software and IT only; hardware and electrical engineering are not in it (#377). |
| "Systems Engineer", "Automation Engineer", "Application Engineer", "Architect" with nothing that says software or IT | `unsure` | Each name is used both in IT and in other engineering. |
| "Platform Engineer", "Infrastructure Engineer", "DevOps Engineer", "Site Reliability Engineer" with nothing else | `it`, `cloud` | The IT sense dominates; with a utility, oil, civil or telecoms word they are `not`. |
| Product manager or owner, bare or of an app, platform, API, data, payments, checkout, growth or other software surface | `it`, `product` | |
| Product manager of goods or of an insurance product ("Product Manager, Footwear", "Product Developer"), product marketing, product operations, product specialist | `not` | The product is not software, or the job is marketing or operations. |
| Product manager, owner or director of a financial product ("Product Manager - Trading", "(Lending)", "Flex (Borrowing)", "Business Banking", "Product Manager - Mortgages") | `unsure` | The maintainer's [ruling on #379](https://github.com/jobdeputy/jobdeputy/issues/379#issuecomment-7636638957) (2026-12-11): at a bank or a fintech the product is often the app, and the title alone does not say which. A payments or checkout product is a software surface, `it`, `product`, as above. |
| Customer support, customer service, customer success, member support, support specialist, support associate | `not` | Helping customers of a service, not supporting IT. |
| Technical support engineer, application support, IT support, service desk, helpdesk | `it`, `it-support` | |
| "Support Engineer" with nothing else | `unsure` | It may be IT or a plant's or a device's support. |
| Data analyst, data scientist, BI analyst, analytics engineer, product analyst, "Analytics" roles, even with a business word ("Marketing Data Analyst") | `it`, `data` | The role noun is data work. |
| Financial, credit, risk, fraud, pricing, operations, commercial, insights, marketing, strategy, FP&A, treasury, business analysts and other analysts without a data or systems word | `not` | Analysis in another field. |
| Business systems analyst, IT business analyst, technical business analyst, systems analyst | `it`, `it-support` (`software` when the title says development) | The work is the systems. |
| Bare "Analyst" or "Business Analyst" | `unsure` | The title does not say what is analysed. |
| Graphic, brand, visual, marketing, motion, interior, fashion, packaging, print, store or merchandise designers, creative roles | `not` | Not software design. "Visual Designer" alone is `unsure`. |
| Program or project manager with no technology word | `not` | With "Technical", "Engineering", "IT", "Software", "Data" or "Platform" it is `tpm`. A "Delivery Manager" alone is `unsure`. |
| Security officer, guard, loss prevention, physical security, fraud, financial crime, AML, KYC, trust and safety | `not` | Not information security. |
| Quality assurance or QA in food, a plant, a laboratory, a clinic or a call centre; "QA Analyst" or "QA Specialist" with nothing else | `not` for the former, `unsure` for the bare ones | Software QA needs a software word, or "test", "automation" or "SDET". "QA Engineer" alone is `it`, `qa`. |
| Technical writer, documentation | `not` | Writing about software. |
| Digital marketing, SEO, CRM marketing, web content, e-commerce merchandising | `not` | |
| Web developer, webmaster, Shopify or WordPress developer | `it`, `software` | |
| Quant researcher or analyst | `not`; quant developer `it`, `software` | |
| Research scientist with no field; "Scientist" | `unsure`; with ML, AI or data `it`, `data`; with a lab science `not` | |
| Field technician, service technician, maintenance technician, lab technician | `not`; IT, desktop, computer or data-centre technician `it` (`it-support`; data-centre `cloud`) | |
| Interns, graduates and apprentices | as the role they name | "Software Engineering Intern" is `it`, `software`. |
| Chief data officer `data`; CISO `security`; CPO `product`; CTO `software`; CIO `it-support`; chief digital officer `unsure` | | |
| Digital transformation, technology consultant, "Technology" roles in a bank with no role noun | `unsure` | |

A title that names two roles is labelled by the first role it names, as the title's first part names the role ("Account Executive, Software Tools" is `not`).

### Cases the labels already decided, named here later

These were settled by the labels under the rules above but not named in the table when it was written. They are added in review so that the guide says what the labels do. No label changed.

| Title | Label | Why |
|---|---|---|
| "MI analyst" (management information) as the role | `it`, `data` | Reporting and BI work, as "BI analyst". "Workforce Planning and MI Manager" is `not`: its first role is workforce planning |
| "Decision science", "Risk & Decision Science" | `it`, `data` | Data science by another name |
| Privacy or data-protection analyst, associate, business partner or counsel | `not` | Legal and compliance work on personal data; a privacy *engineer* is `security` |
| "Insights" roles: insights manager or lead, head of customer insights, director of digital insights | `not` | Research and analysis in another field, as the analysts above. "Analytics" in the title makes it `data` |

### The maintainer's rulings (#379, 2026-12-11)

Recorded on the issue: [https://github.com/jobdeputy/jobdeputy/issues/379#issuecomment-7636638957](https://github.com/jobdeputy/jobdeputy/issues/379#issuecomment-7636638957).

- **Product managers of a financial product** are `unsure` (the row above). Four labels changed to match, each `not` before: r0103 "Lead Product Manager - Trading", r0189 "Senior Product Director, Business Banking", r0392 "Senior Product Manager (Lending) - Engine by Starling" and r0912 "Product Director, Flex (Borrowing)". Product *marketing* of a financial product stays `not`.
- **Engineering leadership:** the labels stay as the table says (`it`, `software`). The ruling is about the IT pack, which now names "Engineering Manager" and "Engineering Team Lead" (with its words of engineering that is not software) and still leaves a bare director, head or VP of engineering, a technical lead and a bare staff or principal engineer `unclassified`. Those rows remain the gate's misses.

### The maintainer's scope ruling (#379, 2026-12-12)

Recorded on [#379](https://github.com/jobdeputy/jobdeputy/issues/379): solutions architects, and professional-services engineers and architects, are software's; support and customer-success engineers and architects stay `not`. One label changed to match: r0420 "Senior Solutions Architect", `unsure` before, is `it`, `software`. A solutions architect with a business segment (r0228 "Senior Solution Architect - Engine by Starling") stays `unsure`: the ruling names no segment.

## After the measurement

Each disagreement between a label and the classifier is read once. A label is changed only when it was a plain mistake under this guide (a slip, or a case the guide decides the other way), never to make the gate pass, and every change is listed with its reason in the pull request.

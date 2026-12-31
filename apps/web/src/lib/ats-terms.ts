/**
 * #1290: the skills, tools and certificates the ATS checker knows by name, past the catalog's IT
 * list (`readItFacts`), so a post for a nurse or an accountant has keywords too. Each is the name
 * we show, then the other ways people write it. Written by hand; nothing here claims to be complete:
 * a post's own names (`lib/ats-keywords.ts`) fill the gaps.
 *
 * A name that is also a plain word ("Excel", "Epic") is in `CASED_TERMS`: read only with its
 * capital, and never as a sentence's verb.
 */
const list = (lines: string): string[][] =>
  lines
    .trim()
    .split(/\s*\n\s*/)
    .flatMap((line) => line.split(/\s*;\s*/))
    .filter(Boolean)
    .map((one) => one.split(/\s*=\s*/));

export const TERMS: readonly string[][] = list(`
  Spring Boot; Spring Framework; Hibernate; Django; Flask; FastAPI; Ruby on Rails=RoR; Laravel
  Express.js=expressjs; NestJS=nest.js; Svelte; Redux; Tailwind CSS=tailwindcss; HTML=html5; CSS=css3; Sass=scss
  jQuery; WebSockets; gRPC; REST APIs=rest api=restful api=restful; Microservices=microservice architecture
  RabbitMQ; ActiveMQ; Amazon SQS=sqs; Amazon S3=s3; EC2; AWS Lambda; DynamoDB; Elasticsearch=elastic search; OpenSearch
  Cassandra; Oracle Database=oracle db; SQL Server=mssql; SQLite; MariaDB; Neo4j; BigQuery; Redshift; Firebase
  Prometheus; Grafana; Datadog; New Relic; OpenTelemetry; CloudFormation; Pulumi; Argo CD=argocd; Istio; Nginx
  GitHub Actions; GitLab CI; CircleCI; Azure DevOps; Bitbucket; Bash=shell scripting; PowerShell; Unix; VMware
  Computer vision; Natural language processing=nlp; Deep learning; Generative AI=genai; LangChain; Prompt engineering; MLOps; NumPy; Keras; OpenCV
  Data analysis=data analytics; Data modelling=data modeling; Data warehousing=data warehouse; Data visualisation=data visualization; ETL=elt; Statistics=statistical analysis; A/B testing=ab testing; Qlik=qlikview=qlik sense; SPSS; Stata; MATLAB
  Agile; Scrum; Kanban; Jira; Confluence; Unit testing; Test automation=automated testing; JUnit; Jest; pytest; Appium; Postman; QA testing=quality assurance; Regression testing
  OAuth; Active Directory; Penetration testing=pen testing; Vulnerability management; Incident response; Firewalls=firewall; ISO 27001; SOC 2; GDPR; HIPAA; PCI DSS; Network security; TCP/IP; VPN; Help desk=helpdesk=service desk; Troubleshooting
  Figma; Sketch app; Adobe XD; Photoshop=adobe photoshop; Illustrator=adobe illustrator; InDesign=adobe indesign; After Effects; Premiere Pro; Adobe Creative Suite=adobe creative cloud=creative suite; Wireframing=wireframes; Prototyping=prototypes; User research=ux research; Usability testing; Design systems=design system; Accessibility=wcag; Typography
  SEO=search engine optimization=search engine optimisation; SEM=search engine marketing; PPC=pay per click; Google Analytics=ga4; Google Ads=adwords; Meta Ads=facebook ads; Google Tag Manager; HubSpot; Marketo; Mailchimp; Klaviyo; WordPress; Shopify; Webflow; Canva; Hootsuite
  Email marketing; Content marketing; Content strategy; Copywriting; Social media marketing=social media management=social media; Paid social; Influencer marketing; Affiliate marketing; Marketing automation; Market research; Brand management; Campaign management; Lead generation=lead gen; Conversion rate optimisation=conversion rate optimization=cro; Public relations; Event planning=event management; Demand generation
  Cold calling; Account management; Business development; Pipeline management; Sales forecasting; Negotiation=negotiating; Upselling=upsell; CRM=customer relationship management; B2B; B2C; SaaS; Outreach.io; Zendesk; Intercom; Customer service=customer support; Customer success; Point of sale=pos system; Cash handling; Merchandising; Inventory management=stock control
  Financial modelling=financial modeling; Financial analysis; Financial reporting; Forecasting; Budgeting=budget management; Accounts payable; Accounts receivable; General ledger; Bank reconciliation=reconciliations=reconciliation; Month-end close=month end close; Bookkeeping; Payroll; Audit=auditing; Tax preparation=tax returns; GAAP=us gaap; IFRS; VAT; GST; TDS; Tally=tally erp=tallyprime; QuickBooks; Xero; NetSuite; Oracle Financials; Bloomberg terminal; Valuation=valuations; Risk management; Underwriting; Compliance; KYC; AML=anti-money laundering
  Recruiting=recruitment=talent acquisition; Onboarding; Employee relations; Performance management; Compensation and benefits; HRIS; BambooHR; Employment law=labour law=labor law; Succession planning; Learning and development
  Patient care; Vital signs; Medication administration; Wound care; Phlebotomy=venipuncture; IV therapy; Electronic health records=ehr=electronic medical records; Care planning=care plans; Infection control; Case management; Patient education; Critical care; ICU=intensive care unit=intensive care; Emergency department=emergency room; Med-Surg=medical-surgical; Telemetry; Paediatrics=pediatrics; Geriatrics; Mental health; Medical billing; Medical coding; ICD-10; CPT coding; Medical terminology; Clinical trials; GCP guidelines=good clinical practice; Pharmacology; Radiology; Physical therapy=physiotherapy
  Lesson planning=lesson plans; Classroom management; Curriculum development=curriculum design; Differentiated instruction; Special education=sen; IEP; Student assessment; Safeguarding; Google Classroom; E-learning=elearning; Tutoring
  Supply chain=supply chain management; Procurement=purchasing; Logistics; Warehouse management=wms; Demand planning; Vendor management=supplier management; Six Sigma; Kaizen; 5S; Quality control; Preventive maintenance=preventative maintenance; CNC=cnc machining; Welding; Forklift; Health and safety=osha; HACCP; Food safety; PLC=plc programming; AutoCAD; SolidWorks; Revit; BIM; Civil 3D; CATIA; ANSYS; Electrical wiring; HVAC; Blueprint reading=blueprints; Estimating; Site management; Primavera P6=primavera
  Project management; Program management=programme management; Product management; Stakeholder management; Change management; Process improvement; Business analysis; Requirements gathering; Product roadmap=roadmapping; Microsoft Project=ms project; Microsoft Office=ms office=microsoft 365=office 365; Microsoft Excel; PowerPoint; Google Sheets; Google Workspace; SharePoint; Pivot tables=pivot table; VLOOKUP; VBA; Macros; Data entry; Calendar management; Travel arrangements; Minute taking
  Legal research; Contract drafting; Contract negotiation; Litigation; Westlaw; LexisNexis; Due diligence; Intellectual property
  Menu planning; Food preparation; Housekeeping; Front desk; Reservations; Opera PMS
`);

/** Read only as written here, with their capital: each is also a plain word. */
export const CASED_TERMS: readonly {
  term: string;
  as: RegExp;
  kind?: 'certification';
  /** Never looked up without its capitals: "B.Ed" reads as "bed" once they are gone. */
  only?: true;
}[] = [
  {
    term: 'Go',
    as: /(?:^|[,/(•-]\s*|\b(?:in|with|using|and|or)\s+)Go(?=\s*(?:[,/).;]|$|and\b|or\b))/m,
  },
  { term: 'Swift', as: /\bSwift\b(?!\s+(?:and|response|action|Code))/ },
  { term: 'B.Ed', as: /\bB\.?Ed\b/, kind: 'certification', only: true },
  {
    term: 'Lean manufacturing',
    as: /\b[Ll]ean (?:manufacturing|production|principles|methodolog(?:y|ies)|management|tools)\b|\bLean(?=\s*(?:[,/;)]|$|(?:and |& )?Six Sigma))/m,
    only: true,
  },
  { term: 'Workday', as: /\bWorkday\b(?!\s*(?::|hours|is\b|starts|runs|from|begins))/, only: true },
  {
    term: 'Triage',
    as: /(?<!\b(?:bug|issue|ticket|incident|alert)\s)\b[Tt]riage\b(?!\s+(?:\w+\s+)?(?:bugs?|issues?|tickets?|incidents?|defects?|requests?|alerts?))/,
    only: true,
  },
  {
    term: 'Electronic health records',
    as: /(?<!\b(?:AWS|Amazon|Spark|Hadoop|S3|Redshift|Glue)\b[^\n]*)\bEMRs?\b(?![^\n]*\b(?:AWS|Amazon|Spark|Hadoop|S3|Redshift|Glue|clusters?)\b)/,
  },
  { term: 'Spark', as: /\bSpark\b/ },
  { term: 'Helm', as: /\bHelm\b/ },
  { term: 'Epic', as: /\bEpic\b/ },
  { term: 'Cerner', as: /\bCerner\b/ },
  { term: 'Microsoft Excel', as: /\bExcel\b(?!\s+(?:at|in|as)\b)/ },
  { term: 'Slack', as: /\bSlack\b/ },
  { term: 'Notion', as: /\bNotion\b/ },
  { term: 'Asana', as: /\bAsana\b/ },
  { term: 'Trello', as: /\bTrello\b/ },
  { term: 'R', as: /(?:\bPython\b[,/ ]+(?:or |and )?|[,/]\s*)R(?=\s*(?:[,/).]|$|and\b|or\b))/m },
];

/** Certificates and licences: a job that asks for one means it. */
export const CERTIFICATES: readonly string[][] = list(`
  AWS Certified=aws certification; Azure Certified=microsoft certified; Google Cloud Certified; CKA; CKAD; CISSP; CISM; CISA; CEH
  CompTIA Security+=security+; CompTIA A+; Network+; CCNA; CCNP; ITIL; PMP=project management professional; PRINCE2; CSM=certified scrum master=certified scrummaster; CSPO; Six Sigma Green Belt=green belt; Six Sigma Black Belt=black belt
  CPA=certified public accountant; CFA=chartered financial analyst; CMA; ACCA; Chartered Accountant=ca (icai); Enrolled Agent; FRM
  RN license=registered nurse license=rn licence=rn=registered nurse; LPN=licensed practical nurse; CNA=certified nursing assistant; NMC registration=nmc pin; BLS=basic life support; ACLS=advanced cardiac life support; PALS; CPR=cpr certified; First aid; NCLEX; CCRN
  SHRM-CP; SHRM-SCP; PHR; SPHR; CIPD; Teaching license=teaching licence=teaching certificate=teaching certification; QTS; PGCE
  CDL=commercial driver license=commercial driver's license=cdl class a; Driving licence=driver's license=driver license=driving license; OSHA 10; OSHA 30; ServSafe; CSCS; EPA 608; PE license=professional engineer; LEED; Real estate license; Bar admission=admitted to the bar; Series 7; Series 63
`);

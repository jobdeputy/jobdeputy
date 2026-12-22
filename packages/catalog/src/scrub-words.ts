/**
 * The words the scrubber (`scrub.ts`) tells people from teams, titles and places by.
 */

/** Capitalised words that name a team, a title, a page, an organisation or a place, never a person. */
export const NOT_NAMES = new Set([
  'us',
  'our',
  'the',
  'a',
  'an',
  'me',
  'please',
  'for',
  'if',
  'any',
  'questions',
  'human',
  'resources',
  'people',
  'team',
  'talent',
  'acquisition',
  'recruiting',
  'recruitment',
  'recruiter',
  'hiring',
  'manager',
  'partner',
  'department',
  'equal',
  'employment',
  'opportunity',
  'careers',
  'career',
  'page',
  'site',
  'support',
  'services',
  'office',
  'operations',
  'center',
  'centre',
  'experience',
  'apply',
  'now',
  'here',
  'accommodation',
  'accommodations',
  'disability',
  'hr',
  'information',
  'more',
  'email',
  'phone',
  'with',
  'and',
  'or',
  'to',
  // What follows a title in a process or a requirement, not a name ("Hiring Manager
  // Interview", "Recruiter Screen", "Contact Lens experience").
  'interview',
  'interviews',
  'screen',
  'screening',
  'round',
  'call',
  'chat',
  'conversation',
  'review',
  'stage',
  'step',
  'meeting',
  'panel',
  'assessment',
  'director',
  'lens',
  'lenses',
  'form',
  'details',
  // A heading made of a title's words ("Recruiter Responsibilities", "About Acme").
  'responsibilities',
  'requirements',
  'qualifications',
  'overview',
  'summary',
  'description',
  'duties',
  'skills',
  'benefits',
  'job',
  'role',
  'position',
  'program',
  'programs',
  'training',
  'about',
  'join',
  'why',
  'how',
  'what',
  'who',
  'where',
  'when',
  'meet',
  'life',
  'working',
  'perks',
  'culture',
  'values',
  'mission',
  'vision',
  'location',
  'locations',
  'remote',
  'hybrid',
  'onsite',
  'today',
  // A heading over a contact line ("Get In Touch", "Privacy Notice", "Next Steps").
  'get',
  'touch',
  'next',
  'steps',
  'note',
  'notice',
  'process',
  'request',
  'requests',
  'application',
  'applications',
  'privacy',
  'accessibility',
  'important',
  'policy',
  'statement',
  'inquiries',
  'enquiries',
  'media',
  'press',
  'contact',
  'contacts',
  'in',
  'at',
  'on',
  'by',
  // A team or a role named after a colon ("Hiring Manager: VP Engineering").
  'vp',
  'head',
  'engineering',
  'management',
  'sales',
  'marketing',
  'product',
  'design',
  'finance',
  'legal',
  'security',
  'success',
  'customer',
  'customers',
  'lead',
  'leads',
  'senior',
  'chief',
  'officer',
  'of',
  'tbd',
  // A role the job reports to ("report to Principal Engineer").
  'principal',
  'engineer',
  'engineers',
  'architect',
  'scientist',
  'analyst',
  'specialist',
  'coordinator',
  'administrator',
  'president',
  'founder',
  'cofounder',
  'ceo',
  'cto',
  'cfo',
  'coo',
  'owner',
  'supervisor',
  'staff',
  'junior',
  'associate',
  'technical',
  'developer',
  'consultant',
  'advisor',
  'designer',
  'researcher',
  'general',
  'controller',
  'superintendent',
  'chef',
  'nurse',
  'nursing',
  'pastor',
  'treasurer',
  'foreman',
  'executive',
  'plant',
  'charge',
  'store',
  'regional',
  'area',
  'practice',
  'managing',
  'board',
  'directors',
  // A tool one reports to, or a skill ("report to Power BI", "Email Automation").
  'bi',
  'tableau',
  'looker',
  'power',
  'automation',
  'deliverability',
  'outreach',
  'controls',
  'assurance',
  'control',
  'service',
  'analytics',
  'routing',
  'graduates',
  'veterans',
  'reception',
  'nature',
  // Whom a label addresses that is no one ("Attention: All Applicants", "Supervisor: Night Shift").
  'all',
  'applicants',
  'applicant',
  'night',
  'day',
  'shift',
  // A product or a skill named after "Contact" ("Contact Center AI", "Contact Management").
  'ai',
  'system',
  'systems',
  'software',
  'platform',
  'solutions',
  'data',
  'tools',
  'crm',
  'queue',
  'queues',
  'bus',
  'broker',
  'brokers',
  'templates',
  'campaigns',
  // Whom a role deals with ("reach out to Key Accounts", "contact Enterprise Customers").
  'key',
  'enterprise',
  'accounts',
  'account',
  'clients',
  'client',
  'partners',
  'stakeholders',
  'teams',
  'vendors',
  'candidates',
  'prospects',
  // A CRM's records ("Maintain accurate Contact Records.").
  'records',
  'record',
  'lists',
  'list',
  'leadership',
  'leaders',
  'executives',
  // A product or a company asked about, not a person ("Contact Salesforce.").
  'salesforce',
  'hubspot',
  'workday',
  'microsoft',
  'google',
  'amazon',
  'aws',
  'oracle',
  'sap',
  'linkedin',
  'zendesk',
  // An organisation or a place (#517: "Reach out to Jordan Valley Medical", "Contact: New York,
  // NY", "Contact: Tel Aviv office").
  'new',
  'san',
  'santa',
  'los',
  'las',
  'saint',
  'fort',
  'port',
  'north',
  'south',
  'east',
  'west',
  'city',
  'county',
  'valley',
  'springs',
  'heights',
  'tel',
  'hong',
  'kong',
  'buenos',
  'aires',
  'aviv',
  'abu',
  'dhabi',
  'kuala',
  'lumpur',
  'medical',
  'health',
  'healthcare',
  'hospital',
  'clinic',
  'university',
  'college',
  'school',
  'institute',
  'foundation',
  'bank',
  'group',
  'inc',
  'llc',
  'ltd',
  'corp',
  'corporation',
  'company',
  'labs',
  'technologies',
  'holdings',
  'international',
  'global',
  'national',
  'district',
  'campus',
  'hq',
  'headquarters',
  'branch',
  // Words of a heading or a team that follow a contact word (#517).
  'work',
  'mobile',
  'toll',
  'free',
  'landline',
  'direct',
  'main',
  'weekdays',
  'extension',
  'reference',
  'fax',
  'text',
  'street',
  'avenue',
  'road',
  'boulevard',
  'drive',
  'lane',
  'parkway',
  'square',
  'plaza',
  'tower',
  'building',
  'suite',
  'floor',
  'desk',
  'care',
  'duty',
  'station',
  'employee',
  'employees',
  'relations',
  'payroll',
  'compliance',
  'billing',
  'everyone',
  'recruits',
  'affairs',
  'communications',
  'business',
  'development',
  'research',
  'change',
  'quality',
  'field',
  'manufacturing',
  'warehouse',
  'logistics',
  'administration',
  'council',
  'committee',
  'leader',
  'assistant',
  'deputy',
  'intern',
  'recruiters',
  'sourcing',
  'sourcer',
  'society',
  'association',
  'agency',
  'industries',
  'enterprises',
  'partnership',
  'ventures',
  'capital',
  'insurance',
  'energy',
  'motors',
  'airlines',
  'robotics',
  'bay',
  'greater',
  'metro',
  'disk',
  'production',
  'purpose',
  'part',
  'full',
  'time',
  'cycle',
  'great',
  // Products a text writes to, sends to or is contacted about (#517).
  'apache',
  'kafka',
  'snowflake',
  'redshift',
  'bigquery',
  'databricks',
  'splunk',
  'slack',
  'jira',
  'confluence',
  'github',
  'indeed',
  'glassdoor',
  'greenhouse',
  'ashby',
  'workable',
  'icims',
  'taleo',
  // From dev's real job texts and titles (#517).
  'yourself',
  'yourselves',
  'themselves',
  'ourselves',
  'protecting',
  'scam',
  'fraud',
  'region',
  'territory',
  'license',
  'licensed',
  'licensure',
  'clearance',
  'cleared',
  'required',
  'preferred',
  'infrastructure',
  'network',
  'integration',
  'inference',
  'workflow',
  'framework',
  'backbone',
  'battery',
  'charging',
  'forecasting',
  'contractor',
]);
/** Lowercase words a label may be followed by that name no one ("Contact: see below"). */
export const NOT_LOWERCASE_NAMES = new Set([
  'see',
  'below',
  'above',
  'not',
  'applicable',
  'none',
  'later',
  'soon',
  'online',
  'there',
  'via',
  'your',
  'all',
  'provided',
  'available',
  'upon',
  'request',
  'unknown',
  'same',
  'as',
  'top',
  'yes',
  'no',
  'is',
  'are',
  'will',
  'be',
  'by',
  'in',
  'on',
  'at',
  'from',
  'this',
  'that',
]);

/**
 * Common first names, of many countries, in lowercase. A name that starts with one is taken as a
 * person where the words around it alone do not say so ("Follow Jane Doe", "Jane Doe from HR").
 * Not here: names that are first a place, a month or a verb ("Austin", "April", "Will").
 */
export const FIRST_NAMES: ReadonlySet<string> = new Set(
  `
aaron adwoa birgit heike ilse katerina mokgadi nomvula oluwaseun putu zsolt emeka chinedu ngozi chioma chidi olumide tunde femi ade kwame kofi abena amara thabo sipho lerato thandiwe nomsa zanele tendai wanjiru kamau otieno achieng ondrej jiri petr vaclav zuzana lenka radek marek dagmar zsofia balazs laszlo istvan gabor bogdan ioana mihaela ruxandra oksana taras oleksandr iryna olena dragan goran ivana jelena milica snezana ayse mehmet murat emre elif zeynep burak deniz leyla soraya omid parisa nasrin shirin yousef mahmoud mostafa noura huda layla rania siew hui xin ming hao jing ying yu hiroko kazuo naoko satoshi yoshi haruto minjun jisoo sunghoon hyun thanh huong linh duc nam trang phuong somchai siti nurul putri agus budi dewi farhana nasir tahir zeeshan bilal hamza usman shabnam ananya aditi aditya aarti anusha bhavana chetan darshan gaurav hema jyoti kartik lalitha madhuri nandini padma pallavi rakesh rashmi ravindra rekha sagar shalini shilpa sneha sridhar srinivasan subramanian sushma tejas uma varun venkat vidya yash paolo aline thiago rafaela larissa renato vinicius ximena yesenia alvaro gonzalo ignacia rocio itziar iker nerea aitor maite oriol jordi nguyen tran pham wang zhang liu huang singh patel sharma abdul abdullah abhishek abigail adam adrian adriana agnes agnieszka ahmad ahmed aisha ajay
akash akira alan alana albert alberto alejandra alejandro aleksandr alessandra alessandro alex
alexa alexander alexandra alexandre alexis alfred alfredo ali alice alicia alina alison allison
alyssa amanda amelia amina amir amit amy ana anand anastasia anaïs andre andrea andreas andrei
andres andrew andrzej andré andrés angela angelica angelo anil anita anjali ankit ann anna anne
annette annie anthony antoine anton antonio anya arjun arnold arthur arun ashish ashley ashok
ashwin astrid audrey ayesha barbara bart beata beatrice beatriz becky begoña ben benjamin
bernard bernd beth bethany betty bianca bjorn björn bob boris bradley brandon brenda brendan
brent brett brian bridget brigitte britney bruce bruno bryan caitlin cameron camila camille
carla carlos carmen carol carolina caroline carolyn carsten catarina catherine cathy cecilia
chad chandra charles charlie chen chiara chloe chloé chris christian christina christine
christoph christophe christopher cindy claire clara claudia claudio clemens colin colleen connor
constance corey courtney craig cristian cristina curtis cynthia cécile céline daisuke damian dan
dana daniel daniela danielle danny darren dave david dawid dawn dean debbie deborah debra deepak
deepika denise dennis derek desmond diana diane diego dieter dimitri dinesh divya dmitri dmitry
dominic dominik dominique don donald donna doris dorothy doug douglas duncan dylan ed eddie
edgar eduardo edward edwin eileen elaine eleanor elena eli elias elisa elisabeth elise elizabeth
ella ellen elliot emily emma emmanuel enrico enrique eric erica erik erika erin esther ethan
eugene eva evan evelyn ewa fabian fabio farah farhan fatima felipe felix fernanda fernando filip
fiona flavia florian francesca francesco francis francisco franck frank franz françois françoise
fred frederic frederick friedrich frédéric gabriel gabriela gabriella gareth gary gauri gavin
gemma geoff geoffrey george georgia gerald gerard giovanni gisele giulia giuseppe gloria gordon
grace graham greg gregory greta guido guillaume guillermo gustavo gérard hannah hans harald
harish harold harriet harry harsh hassan heather heidi heinz helen helena helene henrik henry
herbert hiroshi holger holly howard hugo hussein hélène ian ibrahim ignacio igor ilya imran ines
inga ingrid inés irene irina irène isaac isabel isabella isabelle ishaan ivan iñaki jack jackie
jacob jacqueline jacques jaime jakob jakub james jamie jan jana jane janet janice jared jasmine
jason javier jay jean jeanne jeff jeffrey jen jenna jennifer jenny jeremy jerome jerry jesse
jessica jesus jia jill jim jimmy joan joana joanna joanne joao joaquin jochen joe joel johan
johanna johannes john johnny jon jonas jonathan jorge jose josef joseph josephine josh joshua
josé joyce joão juan juanita judith judy julia julian juliana julie julien juliet jun jurgen
justin justyna jérôme jörg jürgen kamal kamil karan karen karim karin karina karl karolina
karthik kasia katarina katarzyna kate katherine kathleen kathryn kathy katie katrin kavita kavya
kayla keith kelly kelsey ken kenji kenneth kenny kerry kevin khalid kim kimberly kiran klaus
krishna kristen kristin kristina krzysztof kumar kunal kurt kyle lakshmi lara larry lars latoya
laura lauren laurence laurent lea leah leila lena leo leon leonard leonardo leslie leticia liam
lily linda lindsay lindsey lisa liz lorenzo lori louis louise luca lucas lucia lucy luis luisa
luiz lukas luke lydia lynn maciej madhu magda magdalena mahesh maja malcolm malgorzata manish
manoj manuel marc marcel marcin marco marcos marcus margaret maria mariam marian mariana marie
marina mario marion marisa mark markus marlène marta martha martin martina martín marvin mary
maryam maría mateo mateusz mathias mathieu matt matteo matthew matthias maureen maurice max maya
małgorzata meera megan mehmet mei melanie melissa mercedes meredith michael michaela michal
michel michele michelle miguel mihai mike mila milan miranda miriam mitchell mohamed mohammad
mohammed mohan mohit monica monika morgan muhammad mukesh murali mustafa mónica nadia nadine
nancy naomi narendra natalia natalie natasha nathalie nathan nathaniel naveen neha neil nicholas
nick nicola nicolas nicole nicolás nigel nikhil nikita nikola nikolai nina nisha nitin noah noel
nora norbert norman nuria olaf oleg olga oliver olivia olivier omar oscar owen pablo pamela
paola paolo patricia patrick paul paula paulina paulo pavel pawel paweł pedro penelope pete
peter petra phil philip philippe phillip pierre pilar piotr pooja prakash pranav prashant pratik
praveen preeti priya priyanka rachel rafael raghav rahul raj raja rajesh rajiv ralf ralph ram
ramesh ramon ramón randy raquel rashid raul ravi raymond raúl rebecca regina reinhard renata
rene renee rené renée reza ricardo riccardo richard rick rita ritu robert roberta roberto robin
rodrigo roger rohan rohit roland roman ronald rosa rosemary ross roxanne roy ruben rupert ruth
ryan sabine sabrina sachin saira salma sam samantha samir samuel sandeep sandra sanjay sanjeev
santosh sara sarah saurabh scott sean sebastian sergei sergey sergio seth shane shannon sharon
shaun shawn sheila shivani shreya siddharth silvia simon simone sneha sofía sonia sonja sophia
sophie srinivas stacey stacy stefan stefania stefano steffen stella stephan stephanie stephen
steve steven stuart stéphane stéphanie sudhir sue sunil suresh susan susanna susanne suzanne
svetlana swati sylvia sylvie sébastien søren takashi tamara tania tanya tara tariq tatiana ted
teresa terry thea theo theodore theresa thierry thomas tiffany tim timothy tina tobias todd tom
tomas tomasz toni tony tracy travis trevor tristan tyler ulrich ulrike umesh ursula usha uwe
valentina valeria valerie vanessa veronica veronique verónica vicky vijay vikas vikram vincent
vinod viola virginie vishal vivek vivian vladimir walter wanda wei wendy werner wilhelm willem
william wojciech wolfgang xavier xiao yan yana yasmin yelena yolanda yuki yuri yusuf yves yvonne
zachary zainab zara zhang zoe zofia zoë élodie émilie óscar łucja łukasz γιώργος δημήτρης ελένη
κώστας μαρία νίκος александр алексей андрей анна владимир дмитрий екатерина елена иван ирина
мария михаил наталья николай ольга павел светлана сергей татьяна юлия
`
    .trim()
    .split(/\s+/),
);

/** First names that are also a word, read as a name only with a capital ("mark", "grace"). */
export const WORDS_TOO: ReadonlySet<string> = new Set(
  `
angel art chad charles chase chen christian colin dan dana dawn dean don drew ed eli frank gene
georgia grace grant guy harry harsh holly iris jack jasmine jay jean jia josh jun ken kim lance
lea leo leslie lily lynn mark max may mei mercedes milan miles miranda norman pat pete pilar raj
raja ram randy regina rich rick rob robin roger roman rosemary roy ruby sam scott seth sonia
stacy stella sue ted terry theo tim tina tom tony travis tyler viola wade wei will yan zara
`
    .trim()
    .split(/\s+/),
);

/** Cities, states and countries of one word that are not also a common first name. */
export const PLACES: ReadonlySet<string> = new Set(
  `
africa alabama alaska america americas amsterdam apac argentina arizona arkansas asia athens
atlanta auckland australia austria bangalore bangkok barcelona beijing belgium bengaluru berlin
birmingham bogota boston brazil brisbane brussels bucharest budapest cairo calgary california
cambridge canada chandigarh chennai chicago chile china cincinnati cleveland cologne colombia
colorado columbus connecticut copenhagen delaware delhi denmark denver detroit dubai dublin
edinburgh egypt emea england europe finland florida france frankfurt geneva germany glasgow
greece gurgaon gurugram hamburg hawaii helsinki houston hyderabad idaho illinois india indiana
indianapolis indonesia iowa ireland israel istanbul italy jakarta japan jerusalem johannesburg
kansas kentucky kenya kolkata korea krakow lagos leeds lisbon liverpool london louisiana
luxembourg lyon madrid maine malaysia malmo manchester manila maryland massachusetts melbourne
memphis mexico miami michigan milwaukee minneapolis minnesota mississippi missouri montana
montreal moscow mumbai munich nairobi nashville nebraska netherlands nevada nigeria noida norway
oakland ohio oklahoma omaha ontario oregon orlando osaka oslo ottawa pakistan pennsylvania peru
philadelphia philippines pittsburgh poland portugal prague pune quebec raleigh reykjavik
richmond riga romania rome rotterdam sacramento scotland seattle seoul shanghai shenzhen
singapore spain st stockholm stuttgart sweden switzerland taipei taiwan tallinn tampa tennessee
texas thailand tokyo toronto tucson turin turkey ukraine utah utrecht vancouver vermont vienna
vietnam vilnius wales warsaw washington wisconsin wyoming zurich αθήνα θεσσαλονίκη казань киев
київ минск москва
`
    .trim()
    .split(/\s+/),
);

/** Places, and companies named like a person, of more than one word, without `&` and `and`. */
export const NOT_PEOPLE: ReadonlySet<string> = new Set([
  'a. o. smith',
  'accenture',
  'adecco',
  'ann arbor',
  'baker hughes',
  'baton rouge',
  'ben jerry',
  'best buy',
  'black veatch',
  'booz allen',
  'booz allen hamilton',
  'burns mcdonnell',
  'c. h. robinson',
  'calvin klein',
  'cape town',
  'capgemini',
  'carnegie mellon',
  'cedars sinai',
  'charles river',
  'charles schwab',
  'christian dior',
  'citadel',
  'cognizant',
  'coral gables',
  'corpus christi',
  'costa rica',
  'council bluffs',
  'cushman wakefield',
  'de shaw',
  'deloitte',
  'des moines',
  'dr pepper',
  'edward jones',
  'el paso',
  'eli lilly',
  'ernst young',
  'estee lauder',
  'fannie mae',
  'freddie mac',
  'general dynamics',
  'general mills',
  'goldman sachs',
  'harley davidson',
  'hays recruitment',
  'hewlett packard',
  'ho chi minh',
  'home depot',
  'hugo boss',
  'infosys',
  'j. crew',
  'j. p. morgan',
  'jack daniels',
  'jack henry',
  'jane street',
  'jimmy choo',
  'john deere',
  'john hancock',
  'john lewis',
  'johns hopkins',
  'johnson johnson',
  'jones lang lasalle',
  'jp morgan',
  'kate spade',
  'kelly services',
  'kraft heinz',
  'levi strauss',
  'lockheed martin',
  'long beach',
  'louis vuitton',
  'm. d. anderson',
  'manpower',
  'marks spencer',
  'marsh mclennan',
  'martin marietta',
  'mayo clinic',
  'menlo park',
  'merrill lynch',
  'mexico city',
  'michael kors',
  'michael page',
  'morgan stanley',
  'mount sinai',
  'mountain view',
  'northrop grumman',
  'palo alto',
  'parker hannifin',
  'philip morris',
  'procter gamble',
  'puerto rico',
  'ralph lauren',
  'randstad',
  'raymond james',
  'red hat',
  'rio janeiro',
  'robert bosch',
  'robert half',
  'robert walters',
  'rolls royce',
  's. c. johnson',
  'sallie mae',
  'sao paulo',
  'siemens',
  'silicon alley',
  'sri lanka',
  'st. louis',
  'st. paul',
  'stanley black decker',
  'são paulo',
  't. rowe price',
  'thomson reuters',
  'tiffany co',
  'tommy hilfiger',
  'trader joe',
  'two sigma',
  'united kingdom',
  'united states',
  'van eck',
  'virginia beach',
  'warner bros',
  'warner brothers',
  'wells fargo',
  'whole foods',
  'wipro',
]);

/** Capitals that are an abbreviation, never a name written in capitals. */
export const ACRONYMS: ReadonlySet<string> = new Set(
  `
ai apac api arr asp atm avp aws bi bpo cad cbo cdn cdo ceo cfo cga chro ci cio ciso cmo cms cnc
coo cpa cpg cpo crm cro cso css cto cvp dba dc dei devops dm dns dod ehr emea emr erp esg etl eu
evp fda fte gcp gdpr gis gl gm hipaa hq hr hrbp hris html ibm ict id ios iot ip isp it jpmc
kpi kyc la latam li llc lms ltd mba md ml mlops mri ms mvp nasa nhs nlp noc npi ny nyc oem
oop ops or osha pa pacu pcb phd php pm pmo pmp po poc pos pr pt qa qc rd rest rfp rn roi rpa rtl
saas sap sdk sdr sem seo sf sla slp smb smc sme soc sox spa sql sre ssn svp swe tax tbd tls tv
uae uat ui uk us usa ux va vat vba vp vpn wms www xml
`
    .trim()
    .split(/\s+/),
);

/** What a label in Chinese, Japanese or Korean is followed by that is no person. */
export const NOT_CJK_NAMES =
  /^(?:未定|なし|以下|東京.*|大阪.*|京都.*|北京.*|上海.*|香港.*|深圳.*|서울.*|부산.*|미정|待定|人事|採用|.*(?:部|課|室|係|チーム|会社|センター|事業|公司|部门|部門|团队|팀|부|회사|센터))$/u;

/** Words of `NOT_NAMES` that are also a surname, read as one after a common first name. */
export const SURNAMES_TOO: ReadonlySet<string> = new Set(
  'an bank banks street road drive lane square tower day days field fields head key keys lead north page port power powers service west work'.split(
    ' ',
  ),
);

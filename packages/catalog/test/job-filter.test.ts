import { describe, expect, it } from 'vitest';
import { createClassifier, FIELD_PACKS, isCountryPlace } from '../src/classify/index.js';
import {
  askedPlace,
  askedPlaces,
  countryInText,
  type FilterJob,
  type FilterProfile,
  type FilterRole,
  type FilterSearch,
  filterJob,
  isInPlace,
  jobFilter,
  levelFit,
  OTHER_NAMES,
  payMeets,
  tokens,
} from '../src/job-filter.js';
import { fill, growth, LINEAR } from './scaling.js';

// Built once, outside a test's own time, as the classifier's tests do: seconds on a slow runner.
const classify = createClassifier({ packs: FIELD_PACKS, isPlace: isCountryPlace });

/** Synthetic profiles and jobs only (never real people or postings). */
const role = (over: Partial<FilterRole> = {}): FilterRole => ({
  roleId: 'R1',
  title: 'Backend Engineer',
  altTitles: [],
  seniority: [],
  exclude: [],
  priority: 50,
  ...over,
});
const search = (over: Partial<FilterSearch> = {}): FilterSearch => ({
  locations: [],
  workplace: [],
  employmentTypes: [],
  seniority: [],
  excludeKeywords: [],
  ...over,
});
const profile = (over: Partial<FilterProfile> = {}): FilterProfile => ({
  roles: [role()],
  skills: [],
  ...over,
});
const job = (title: string, over: Partial<FilterJob> = {}): FilterJob => ({
  title,
  locations: [],
  ...over,
});
const verdict = (j: FilterJob, p: FilterProfile) => {
  const f = filterJob(j, p);
  return [f.state, ...f.reasons].join(' ');
};

describe('tokens', () => {
  // A title is written by strangers. The time must grow with its length, not with its square.
  it('reads a title with a long run of dashes or dots in step with its length', () => {
    for (const mark of ['-', '.']) {
      expect(growth((n) => tokens(`a${fill(mark, n)}b`))).toBeLessThan(LINEAR);
    }
  });

  it('drops dots and dashes around a word, never inside it', () => {
    expect(tokens('--backend-- ..node.js.. -.- ...')).toEqual(['back', 'end', 'node.js']);
  });

  it('normalizes case, accents, punctuation, abbreviations, and word forms', () => {
    expect(tokens('Sr. Software Dev (Back-End)')).toEqual([
      'senior',
      'software',
      'engineer',
      'back',
      'end',
    ]);
    expect(tokens('Développeur Full-Stack')).toEqual(['developpeur', 'full', 'stack']);
    expect(tokens('Frontend Engineering Lead')).toEqual(['front', 'end', 'engineer', 'lead']);
    expect(tokens('C++ / C# / .NET / Node.js developer')).toEqual([
      'c++',
      'c#',
      'net',
      'node.js',
      'engineer',
    ]);
    expect(tokens('ML Engineer')).toEqual(['machine', 'learning', 'engineer']);
  });
});

describe('code filter: titles', () => {
  it.each([
    ['Backend Engineer', 'candidate title_match'],
    ['Senior Backend Engineer', 'candidate title_match'],
    ['Sr. Back-End Developer', 'candidate title_match'],
    ['Backend Software Engineer II', 'candidate title_match'],
    ['Software Engineer, Backend (Payments)', 'candidate title_match'],
    ['BACKEND ENGINEER', 'candidate title_match'],
    ['Frontend Engineer', 'not_relevant title_no_match'],
    ['Engineer', 'not_relevant title_no_match'],
    ['Backend', 'not_relevant title_no_match'],
    ['Account Executive', 'not_relevant title_no_match'],
  ])('%s → %s', (title, expected) => {
    expect(verdict(job(title), profile())).toBe(expected);
  });

  // #693: one job, written several ways.
  it.each([
    ['Software development engineer', 'SDE II'],
    ['Software development engineer', 'Software Engineer'],
    ['Software development engineer', 'Software Developer'],
    ['Software development engineer', 'Software Development Engineer II'],
    ['Software development engineer in test', 'SDET'],
    ['Software engineer', 'SDE-2, Payments'],
    ['Software engineer', 'SDE2'],
    ['Software engineer', 'SWE-III'],
    ['SDE-2', 'Software Engineer 2'],
    ['DevOps engineer', 'Dev Ops Engineer'],
    ['DevOps engineer', 'Dev-Ops Engineer'],
    ['Dev-Ops engineer', 'DevOps Engineer'],
    // #436: a system or systems, a sysadmin, and cyber security.
    ['Systems administrator', 'System Administrator'],
    ['System administrator', 'Sr. Systems Admin'],
    ['Systems administrator', 'Linux Sysadmin'],
    ['Sysadmin', 'IT Systems Administrator'],
    ['Sysadmin', 'Linux Sys-Admin'],
    ['Systems engineer', 'System Engineer II'],
    ['Systems engineer', 'Embedded-Systems Engineer'],
    ['Cybersecurity engineer', 'Cyber Security Engineer'],
    ['Cyber security engineer', 'Cybersecurity Engineer'],
    ['Cyber-security analyst', 'Cybersecurity Analyst'],
    ['DevOps engineer', 'AWS-Dev-Ops Engineer'],
    ['Node.js developer', 'NodeJS Engineer'],
    ['Node developer', 'Sr. Node.js Developer'],
    ['React developer', 'ReactJS Software Engineer'],
    ['React.js developer', 'React Engineer'],
    ['Business development manager', 'Business Development Manager'],
    // #762: short forms, both ways.
    ['Registered nurse', 'Hospice RN Case Manager'],
    ['RN', 'Registered Nurse, Operating Room'],
    ['Nurse', 'Weekend LPN'],
    ['LPN', 'Licensed Practical Nurse'],
    ['Database administrator', 'Cloud DBA'],
    ['DBA', 'Senior Oracle Database Administrator'],
    ['Technical program manager', 'Staff TPM, Vehicle Programs'],
    ['TPM', 'Technical Program Manager, Tooling'],
    ['Business development representative', 'Enterprise BDR'],
    ['Sales development representative', 'Founding SDR - SF Bay Area'],
    ['SDR', 'Sales Development Representative'],
    ['Customer success manager', 'Senior CSM, Media'],
    ['Financial planning & analysis analyst', 'Senior FP&A Analyst'],
    ['FP&A analyst', 'Senior Analyst, Financial Planning and Analysis'],
    ['Research and development engineer', 'R &D Applications Engineer'],
    ['IAM engineer', 'Software Engineer, Identity & Access Management'],
    ['Infrastructure engineer', 'Senior Java Engineer - Core/Infra'],
    ['Business intelligence analyst', 'Senior BI Analyst'],
    ['HR manager', 'Senior Human Resources Manager'],
    ['Human resources manager', 'Field HR Manager'],
    ['Security operations center analyst', 'SOC Analyst'],
    ['Security operations center analyst', 'Analyst, SOC Tier 2'],
    ['Technical program manager', 'Senior TPM, Mathematical Software'],
    ['Human resources manager', 'Payroll/HR Manager'],
    ['Business intelligence developer', 'BI-Developer'],
    ['it manager', 'Information Technology Manager'],
    ['senior it manager', 'Senior Information Technology Manager'],
    ['Technical program manager', 'Staff TPM, Developer Platform'],
    ['Sales development representative', 'SDR - Developer Tools'],
    ['Human resources specialist', 'Tier 1 HR Specialist'],
    ['Human resources intern', '2025 HR Intern'],
    // #764: words written two ways.
    ['Solution architect', 'Senior Solutions Architect, SMB'],
    ['Solutions engineer', 'GIS Solution Engineer'],
    ['Applications engineer', 'Manager, Application Engineering'],
    ['Robotic engineer', 'Senior Robotics Engineer'],
    ['Controls engineer', 'Process Control Engineer'],
    ['Communications manager', 'Communication Manager, LATAM'],
    ['Partnership manager', 'Provider Partnerships Manager'],
    ['Datacenter technician', 'Data Center Technician'],
    ['Data center engineer', 'Datacenter Reliability Engineer'],
    ['Homecare nurse', 'Registered Nurse - Home Care'],
    ['Home care nurse', 'Home Health Care - LPN'],
    ['Help desk technician', 'Helpdesk Technician'],
    ['Golang engineer', 'Staff Backend Engineer (Go)'],
    ['Lawyer', 'Trial Attorney - Trucking'],
    ['Technicians', 'Data Center Technician'],
    ['Operations manager', 'Associate Ops Manager'],
    ['Machine learning operations engineer', 'MLOps Engineer'],
    ['SecOps engineer', 'Senior Security Operations Engineer'],
    ['Generative AI engineer', 'GenAI Security Engineer'],
    ['FDE', 'Staff Forward-Deployed Engineer'],
    ['GRC analyst', 'Governance, Risk & Compliance Analyst'],
    ['Environmental health and safety manager', 'Plant EHS Manager'],
    ['Registered behavior technician', 'RBTs for In Home ABA'],
    ['BCBA', 'Board Certified Behavior Analyst'],
    ['Certified nursing assistant', 'HHA/CNA needed'],
    ['Speech language pathologist', 'Speech Therapist (SLP)'],
    ['Speech-Language Pathologist', 'SLP - Elementary School'],
    ['Forward-Deployed Engineer', 'Technical Operations Engineer (FDE)'],
    ['FDE', 'Forward Deployed Software Engineer'],
    ['Lawyer', 'Litigation Attorneys'],
    ['Datacenter engineer', 'Electrical Engineer, Data Centers'],
    ['Generative AI engineer', 'Gen-AI Engineer'],
    ['Applications analyst', 'Epic Application Analyst'],
    ['EHS manager', 'Environment, Health & Safety Manager'],
    ['CNA', 'Certified Nurse Aide'],
    ['MLOps engineer', 'ML Ops Engineer'],
    ['Go to market manager', 'GTM Strategy Manager'],
    ['go developer', 'Senior Golang Developer'],
    ['Golang engineer', 'Senior Software Engineer - Go/Java'],
    // One needs words written out, and the other the words apart.
    ['Security engineer, IAM', 'Security Operations Engineer, Identity and Access Management'],
    ['IT security analyst', 'Information Technology Security Operations Analyst'],
    ['Human resources assistant', 'Shift 1 - HR Assistant'],
    ['Information technology manager', 'Manager, IT Support'],
    ['Software engineer', 'Software Dev, Ops Tools'],
    ['Software engineer', 'Senior Software Dev - Ops Platform'],
    ['Software development', 'Software Development Engineer'],
    ['Software development manager', 'Software Development Manager'],
  ])('the role %s finds %s', (title, found) => {
    expect(verdict(job(found), profile({ roles: [role({ title })] }))).toBe(
      'candidate title_match',
    );
  });

  it.each([
    ['Business development manager', 'Business Manager'],
    ['Software development manager', 'Software Manager'],
    ['Software development engineer', 'Business Development Engineer'],
    ['DevOps engineer', 'Software Developer'],
    ['Cybersecurity architect', 'Security Architect'],
    ['Systems administrator', 'Office Admin'],
    ['Systems engineer', 'Engineering Manager, Payment System'],
    ['Systems engineer', 'Product Manager, Billing System - Engineering'],
    ['Systems administrator', 'Business Administrator, System Sales'],
    ['Admin', 'Database Administrator'],
    ['Administrator', 'Office Admin'],
    // #762: the same letters for something else.
    ['Sales development representative', 'Electrical Engineer - SDR Hardware'],
    ['Technical program manager', 'Embedded Engineer, TPM'],
    ['Customer success manager', 'Project Manager, CSM, PMP'],
    ['Registered nurse', 'Senior RN Developer'],
    ['Registered nurse', 'Mobile Engineer - RN'],
    ['Business development manager', 'Business Operations Manager, R&D'],
    ['Information technology project manager', 'Project Manager (Non-IT)'],
    ['Human resources manager', 'Store Manager - 30 USD/hr'],
    ['Human resources manager', 'Store Manager, $25 per/hr'],
    ['Business intelligence analyst', 'Data Analyst (bi-annual contract)'],
    ['Human resources manager', 'Kitchen Manager - $30 an hr'],
    ['Human resources manager', 'Store Manager $25+ hr'],
    ['Customer success manager', 'ServiceNow Sr. Developer (CSM)'],
    ['Human resources manager', 'Shift Manager (12 HR)'],
    ['Human resources manager', 'Kitchen Manager - $30/hr'],
    ['Business intelligence analyst', 'Power BI Analyst'],
    ['Business intelligence analyst', 'Analyst (bi-weekly pay)'],
    ['Security operations center nurse', 'Registered Nurse - Weekend SOC'],
    ['Security operations center engineer', 'SoC Engineer'],
    ['Information technology manager', 'Manager who gets it done'],
    ['Product manager', 'Caregiver (PM)'],
    // #764: alike, and another job.
    ['Account manager', 'Accounts Payable Manager'],
    ['Controls engineer', 'Quality Control Engineer'],
    ['Golang engineer', 'GTM Engineer'],
    ['Golang engineer', 'Go-To-Market Engineer'],
    ['Golang engineer', 'Engineer, Grab & Go'],
    ['Golang engineer', 'IT Engineer, Go-Live Support'],
    ['Golang engineer', 'Grab And Go Ops Engineer'],
    ['GenAI engineer', 'AI Engineer, Generative Design'],
    ['Controls engineer', 'Version Control Engineer'],
    ['Controls engineer', 'Quality & Control Engineer'],
    ['Controls engineer', 'Quality Assurance and Control Engineer'],
    ['Controls engineer', 'QA/Control Engineer'],
    ['Operations engineer', 'Engineering Co-Ops (Summer 2027)'],
    ['Operations engineer', 'Dev/Ops Engineer'],
    ['Operations engineer', 'MLOps Engineer'],
    ['Operations engineer', 'SecOps Engineer'],
    ['Data engineer', 'Datacenter Engineer'],
    ['Controls technician', 'Inventory Control Technician'],
    ['Controls engineer', 'Quality-Control Engineer'],
    ['Generative AI engineer', 'Next-Gen AI Platform Engineer'],
    ['Operations engineer', 'Dev Ops Engineer'],
    ['Datacenter manager', 'Data Manager, Center for Health'],
  ])('the role %s does not find %s', (title, other) => {
    expect(verdict(job(other), profile({ roles: [role({ title })] }))).toBe(
      'not_relevant title_no_match',
    );
  });

  // A word every JavaScript object has an entry for: it stopped the filter, and the whole search.
  it('reads a title, a role or an excluded word with "constructor" like any other', () => {
    const software = profile({ roles: [role({ title: 'Software engineer' })] });
    expect(verdict(job('Puzzle Constructor'), software)).toBe('not_relevant title_no_match');
    expect(verdict(job('Senior Constructor, Software Engineer'), software)).toMatch(/^candidate/);
    const puzzles = profile({ roles: [role({ title: 'Constructor' })] });
    expect(verdict(job('Puzzle Constructor'), puzzles)).toBe('candidate title_match');
    // Right after the role's own words, where a grade would be ("Software Engineer II").
    const senior = profile({
      roles: [role({ title: 'Software engineer', seniority: ['senior'] })],
    });
    const after = job('Software Engineer Constructor');
    expect(verdict(after, senior)).toBe(verdict(job('Software Engineer'), senior));
    expect(levelFit(senior)(after, filterJob(after, senior))).toBe('not_said');
    const titled = profile({ roles: [role({ title: 'Senior software engineer' })] });
    expect(levelFit(titled)(after, filterJob(after, titled))).toBe('not_said');
    const none = profile({ roles: [role({ title: 'Constructor', exclude: ['constructor'] })] });
    expect(verdict(job('Puzzle Constructor'), none)).toMatch(/^not_relevant excluded_word/);
  });

  it.each([
    ['Security engineer', 'cyber security', 'Cybersecurity Engineer'],
    ['Security engineer', 'cyber-security', 'Cybersecurity Engineer'],
    ['Security engineer', 'cyber', 'Cybersecurity Engineer'],
    ['Systems administrator', 'sysadmin', 'System Admin'],
    ['Systems administrator', 'sys-admin', 'Sysadmin'],
    ['Human resources manager', 'it', 'HR Manager, IT'],
    ['Nurse', 'lpn', 'Weekend LPN'],
    ['Nurse', 'licensed practical nurse', 'Weekend LPN'],
    ['Financial planning analyst', 'financial planning & analysis', 'FP&A Analyst'],
  ])(
    'the role %s without "%s" does not find %s by its other spelling (#436)',
    (title, exclude, found) => {
      const reason = `not_relevant excluded_word:${exclude}`;
      const own = role({ title, exclude: [exclude] });
      expect(verdict(job(found), profile({ roles: [own] }))).toBe(reason);
      const all = profile({
        roles: [role({ title })],
        search: search({ excludeKeywords: [exclude] }),
      });
      expect(verdict(job(found), all)).toBe(reason);
    },
  );

  it.each([
    ['Systems administrator', 'admin', 'Systems Administrator'],
    ['Cybersecurity engineer', 'security', 'Cybersecurity Engineer'],
    ['System engineer', 'systems', 'System Engineer'],
    ['Salesforce admin', 'administrator', 'Salesforce Admin'],
    ['HR manager', 'human resources', 'HR Manager'],
    // Found by an earlier spelling: a later one's words don't hide it.
    ['Cyber security engineer', 'management', 'Cybersecurity Engineer, IAM'],
  ])(
    'the role %s without "%s" keeps %s, which matches as written (#436)',
    (title, exclude, found) => {
      const p = profile({ roles: [role({ title, exclude: [exclude] })] });
      expect(verdict(job(found), p)).toBe('candidate title_match');
    },
  );

  it('reads the level after a title in its other spelling (#436)', () => {
    const asks = (seniority: FilterRole['seniority']) =>
      profile({ roles: [role({ title: 'Systems administrator', seniority })] });
    for (const title of ['System Admin II', 'Systems Administrator II']) {
      expect(verdict(job(title), asks(['mid']))).toMatch(/^candidate/);
      expect(verdict(job(title), asks(['director']))).toBe('not_relevant seniority');
      const kept = filterJob(job(title), asks(['mid']));
      expect(levelFit(asks(['mid']))(job(title), kept)).toBe('asked');
    }
  });

  it('reads the level of a grade joined to a short form, as when it is apart', () => {
    const p = (seniority: FilterRole['seniority']) =>
      profile({ roles: [role({ title: 'Software engineer', seniority })] });
    for (const title of ['SDE 2', 'SDE-2', 'SDE2', 'SDE-II']) {
      expect(verdict(job(title), p(['mid']))).toMatch(/^candidate/);
      expect(verdict(job(title), p(['director']))).toMatch(/^not_relevant/);
    }
  });

  it('hides an SDE of a grade by the excluded words "software engineer II"', () => {
    const p = profile({
      roles: [role({ title: 'Software engineer' })],
      search: search({ excludeKeywords: ['software engineer II'] }),
    });
    for (const title of ['Software Engineer II', 'SDE II', 'SDE-II']) {
      expect(verdict(job(title), p)).toMatch(/^not_relevant excluded_word/);
    }
    expect(verdict(job('SDE-III'), p)).toBe('candidate title_match');
  });

  it('still hides a job by the excluded words "software development"', () => {
    const p = profile({
      roles: [role({ title: 'Software engineer' })],
      search: search({ excludeKeywords: ['software development'] }),
    });
    expect(verdict(job('Software Development Engineer'), p)).toMatch(/^not_relevant excluded_word/);
  });

  it('matches any of the role titles, and names every matching role', () => {
    const p = profile({
      roles: [
        role({
          roleId: 'R1',
          title: 'Data Engineer',
          altTitles: ['Analytics Engineer'],
          priority: 30,
        }),
        role({ roleId: 'R2', title: 'Machine Learning Engineer', priority: 80 }),
        role({ roleId: 'R3', title: 'Data Scientist' }),
      ],
    });
    expect(filterJob(job('Senior Analytics Engineer'), p)).toMatchObject({
      state: 'candidate',
      roleIds: ['R1'],
      priority: 30,
    });
    expect(filterJob(job('ML Data Engineer'), p)).toMatchObject({
      state: 'candidate',
      roleIds: ['R1', 'R2'],
      priority: 80,
    });
  });

  it('a role title of only level words still has to match', () => {
    expect(verdict(job('Senior Designer'), profile({ roles: [role({ title: 'Senior' })] }))).toBe(
      'candidate title_match',
    );
    expect(verdict(job('Designer'), profile({ roles: [role({ title: 'Senior' })] }))).toBe(
      'not_relevant title_no_match',
    );
  });
});

describe('code filter: level', () => {
  const p = (seniority: FilterRole['seniority'], title = 'Backend Engineer') =>
    profile({ roles: [role({ seniority, title })] });

  it.each([
    ['Senior Backend Engineer', ['senior'], 'candidate title_match'],
    ['Backend Engineer', ['senior'], 'candidate title_match'],
    ['Junior Backend Engineer', ['senior'], 'not_relevant seniority'],
    ['Backend Engineering Intern', ['senior', 'lead'], 'not_relevant seniority'],
    ['Staff Backend Engineer', ['lead'], 'candidate title_match'],
    ['Principal Backend Engineer', ['mid', 'senior'], 'not_relevant seniority'],
    ['Head of Backend Engineering', ['director'], 'candidate title_match'],
    ['Backend Engineer', [], 'candidate title_match'],
  ] as const)('%s with %j → %s', (title, levels, expected) => {
    expect(verdict(job(title), p([...levels]))).toBe(expected);
  });

  it('a word of the role title is not a level ("Product Manager" is not a manager level)', () => {
    expect(verdict(job('Senior Product Manager'), p(['senior'], 'Product Manager'))).toBe(
      'candidate title_match',
    );
    expect(verdict(job('Product Manager'), p(['senior'], 'Product Manager'))).toBe(
      'candidate title_match',
    );
  });

  it.each([
    // #619: a grade right after the role's title is a level.
    ['Backend Engineer II', ['senior'], 'not_relevant seniority'],
    ['Backend Engineer II - Payments', ['senior'], 'not_relevant seniority'],
    ['Backend Engineer 2', ['senior'], 'not_relevant seniority'],
    ['Backend Engineer I', ['senior'], 'not_relevant seniority'],
    ['Backend Engineer II', ['mid'], 'candidate title_match'],
    // A level word wins, III and up differ by company, and a count is no grade.
    ['Senior Backend Engineer II', ['senior'], 'candidate title_match'],
    ['Backend Engineer III', ['senior'], 'candidate title_match'],
    ['Backend Engineer, 2 positions', ['senior'], 'candidate title_match'],
    ['Backend Engineer, Phase II', ['senior'], 'candidate title_match'],
  ] as const)('reads the grade in %s for %j', (title, levels, expected) => {
    expect(verdict(job(title), p([...levels]))).toBe(expected);
  });

  it.each([
    ['Backend engineer', 'Member of Technical Staff (Backend Engineer, Applied AI)', ['mid'], true],
    ['Backend engineer', 'Senior Member of Technical Staff, Backend Engineer', ['mid'], false],
    ['Backend engineer', 'Staff Backend Engineer', ['mid'], false],
    ['Backend engineer', 'Backend Engineer, New Grad (Dec 2026)', ['senior'], false],
    ['Backend engineer', 'Backend Engineer, New Grad (Dec 2026)', ['junior'], true],
    ['Backend engineer', '2027 Early Career Backend Engineer', ['senior'], false],
    ['Backend engineer', 'Backend Engineer, Growth (Early Career)', ['junior'], true],
    ['Backend engineer', 'Winter 2027 Backend Engineer Co-op', ['junior'], false],
    ['Backend engineer', 'Backend Engineer Co-op', ['intern'], true],
    ['Backend engineer', 'Backend Engineering Intern (Grad Year: 2027)', ['junior'], false],
    ['Backend engineer', 'Entry-Level Backend Engineer', ['junior'], true],
    ['Backend engineer', 'Backend Engineer, Re-Entry Vehicles', ['senior'], true],
    ['Engineering manager', 'Senior Engineering Manager', ['manager'], true],
    ['Engineering manager', 'Sr. Manager, IT Systems Engineering', ['manager'], true],
    ['Engineering manager', 'Senior Engineering Manager', ['junior'], false],
    ['Product manager', 'Senior Product Manager', ['manager'], false],
    ['Engineering manager', 'Senior Program Manager, Engineering', ['manager'], false],
    ['Backend engineer', 'Senior Backend Engineer', ['manager'], false],
    ['Accountant', 'Staff Accountant - Cash', ['mid'], true],
    ['Accountant', 'Senior Services Revenue Accountant', ['mid'], false],
    ['Registered nurse', 'Registered Nurse, Senior Living Visits', ['mid'], true],
    ['Project manager', 'Project Manager - Assistant Vice President', ['mid'], true],
    ['Backend engineer', 'Senior Backend Engineer, Intern Programs', ['senior'], true],
    [
      'Backend engineering intern',
      'Backend Engineering Intern (Grad Year: 2027)',
      ['intern'],
      true,
    ],
    ['Backend engineer', 'Backend Engineer (Entry/Mid Level)', ['junior'], true],
    ['Backend engineer', 'Backend Engineer - Entry', ['senior'], false],
    ['Clerk', 'Data Entry Clerk', ['mid'], true],
    ['Community manager', 'Senior Community Manager', ['junior'], false],
    ['Backend engineer', 'Backend Engineer, Member Growth (Staff)', ['mid'], false],
    ['Backend engineer', 'Members of Technical Staff - Backend Engineer', ['mid'], true],
    ['Backend engineer', 'Senior Backend Engineer, Co-op Bank', ['senior'], true],
    ['Backend engineer', 'Senior Backend Engineer - Denver, CO (Ops)', ['senior'], true],
    ['Academic advisor', 'Academic Advisor, Grad Programs', ['mid'], true],
    ['Program manager', 'Program Manager, Apprentice Programs', ['senior'], true],
    ['Backend engineer', 'Backend Engineer, Graduate Program', ['senior'], false],
    ['Backend engineer', 'New Grad Program: Backend Engineer', ['senior'], false],
    ['Backend engineer', 'Backend Engineer, Early Career Program', ['senior'], false],
    ['Program manager', 'Program Manager, Graduate Programs', ['senior'], true],
    ['Engineering manager', 'Engineering Manager, Early Career Programs', ['manager'], true],
    ['Store manager', 'Co-op Store Manager', ['senior'], true],
    ['Store manager', 'Store Manager, Grocery Co-op', ['senior'], true],
    ['Project manager', 'Construction Project Manager Co-Op (2027)', ['senior'], false],
  ] as const)('#767: for a %s, reads the level of %s for %j', (title, found, levels, kept) => {
    expect(verdict(job(found), p([...levels], title))).toBe(
      kept ? 'candidate title_match' : 'not_relevant seniority',
    );
  });

  it.each([
    ['Director of Engineering', 'Senior Director of Engineering', ['director'], true],
    ['Director of Engineering', 'Senior Director of Engineering', ['junior'], false],
    ['Vice President of Engineering', 'Senior Vice President, Engineering', ['executive'], true],
    ['Technical Lead', 'Senior Technical Lead', ['lead'], true],
    ['Engineering Manager', 'Engineering Manager II', ['manager'], true],
    ['Engineering Manager', 'Engineering Manager Intern', ['manager'], false],
    ['Marketing Manager', 'Associate Marketing Manager, New Grad', ['manager'], false],
    ['Head of Engineering', 'Senior Engineer, Robot Head', ['director'], false],
    ['Chief of Staff', 'Chief of Staff Intern', ['executive'], false],
    ['Recruiting Manager', 'Senior Recruiting Manager, Intern Programs', ['manager'], true],
    ['Product Manager', 'Product Manager Internship Program', ['senior'], false],
    [
      'Recruiting Coordinator',
      'Recruiting Coordinator Intern, Program Operations',
      ['senior'],
      false,
    ],
    ['Software Engineer', 'Software Engineer, Intern Program', ['senior'], false],
    ['Program Manager', 'Intern, Program Manager', ['senior'], false],
    ['Software Engineer', 'Software Engineer Internship, Programming', ['senior'], false],
    ['Software Engineer', 'Software Engineer, Early Career Programming', ['senior'], false],
    ['Technical Lead', 'Technical Lead, New Grad', ['lead'], false],
    ['Director of Engineering', 'Associate Director of Engineering', ['director'], true],
    ['Product Manager', 'Product Manager II', ['manager'], false],
    ['Software Engineer', 'Senior Software Engineer', ['director'], false],
  ] as const)('#804: for a %s, reads the level of %s for %j', (title, found, levels, kept) => {
    expect(verdict(job(found), p([...levels], title))).toBe(
      kept ? 'candidate title_match' : 'not_relevant seniority',
    );
  });

  it('ranks a senior manager for a person who asks for senior as asked, as before (#767)', () => {
    const asks = p(['senior'], 'Product Manager');
    const found = job('Senior Product Manager');
    expect(levelFit(asks)(found, filterJob(found, asks))).toBe('asked');
    // For one who asks for manager, a senior one ranks as a manager's title that says no more.
    const manager = p(['manager'], 'Engineering Manager');
    for (const title of ['Senior Engineering Manager', 'Engineering Manager'])
      expect(levelFit(manager)(job(title), filterJob(job(title), manager))).toBe('not_said');
  });

  it("uses the search settings' levels when the role has none", () => {
    const withSearch = profile({ search: search({ seniority: ['junior'] }) });
    expect(verdict(job('Senior Backend Engineer'), withSearch)).toBe('not_relevant seniority');
  });
});

describe('code filter: places', () => {
  const pune = { city: 'Pune', country: 'IN' };
  const at = (...locations: FilterJob['locations']) => job('Backend Engineer', { locations });
  const p = (places: FilterRole['locations'] = [pune]) =>
    profile({ roles: [role({ locations: places })] });

  it.each([
    ['same city', at({ text: 'Pune, IN', city: 'Pune', country: 'IN' }), 'candidate title_match'],
    ['city in text only', at({ text: 'Pune, Maharashtra' }), 'candidate title_match'],
    [
      'other city, same country',
      at({ text: 'Bengaluru, IN', city: 'Bengaluru', country: 'IN' }),
      'not_relevant place',
    ],
    ['other country', at({ text: 'Berlin, Germany' }), 'not_relevant place'],
    ['US state code', at({ text: 'Austin, TX' }), 'not_relevant place'],
    ['unknown place', at({ text: 'Bengaluru' }), 'candidate title_match'],
    ['no place given', at(), 'candidate title_match'],
    [
      'one of several places',
      at({ text: 'London, UK' }, { text: 'Pune, India' }),
      'candidate title_match',
    ],
    ['remote in the country', at({ text: 'Remote - India' }), 'candidate title_match'],
    ['remote elsewhere', at({ text: 'Remote - US' }), 'not_relevant place'],
    ['remote anywhere', at({ text: 'Remote' }), 'candidate title_match'],
  ])('%s', (_name, j, expected) => {
    expect(verdict(j, p())).toBe(expected);
  });

  it('a country-only place fits any city there', () => {
    expect(verdict(at({ text: 'Hyderabad, IN', country: 'IN' }), p([{ country: 'IN' }]))).toBe(
      'candidate title_match',
    );
  });

  it("uses the search settings' places when the role has none; none at all means anywhere", () => {
    const withSearch = profile({ search: search({ locations: [{ country: 'GB' }] }) });
    expect(verdict(at({ text: 'Pune, India' }), withSearch)).toBe('not_relevant place');
    expect(verdict(at({ text: 'Pune, India' }), profile())).toBe('candidate title_match');
  });
});

describe('countryInText', () => {
  it.each([
    ['Berlin, Germany', 'DE'],
    ['London, United Kingdom', 'GB'],
    ['Remote - US', 'US'],
    ['Remote (UK)', 'GB'],
    ['San Francisco, CA', 'US'],
    ['Toronto, ON', 'CA'],
    ['Mumbai, Maharashtra, India', 'IN'],
    ['Bengaluru', undefined],
    ['Work in person', undefined],
  ])('%s → %s', (text, code) => {
    expect(countryInText(text)).toBe(code);
  });
});

describe('code filter: search settings', () => {
  it('drops a stated workplace or job type the user does not want; unstated ones pass', () => {
    const p = profile({
      search: search({ workplace: ['remote'], employmentTypes: ['full_time'] }),
    });
    expect(verdict(job('Backend Engineer', { workplace: 'onsite' }), p)).toBe(
      'not_relevant workplace',
    );
    expect(verdict(job('Backend Engineer', { employmentType: 'contract' }), p)).toBe(
      'not_relevant employment_type',
    );
    expect(
      verdict(job('Backend Engineer', { workplace: 'remote', employmentType: 'full_time' }), p),
    ).toBe('candidate title_match');
    expect(verdict(job('Backend Engineer'), p)).toBe('candidate title_match');
  });

  it('drops a salary whose top is below the minimum, in the same currency, per year', () => {
    const p = profile({
      search: search({ minSalary: { amount: 100_000, currency: 'USD', period: 'year' } }),
    });
    const paid = (
      min: number | undefined,
      max: number | undefined,
      currency = 'USD',
      period = 'year',
    ) =>
      job('Backend Engineer', {
        salary: {
          ...(min !== undefined ? { min } : {}),
          ...(max !== undefined ? { max } : {}),
          currency,
          period,
        },
      });
    expect(verdict(paid(80_000, 95_000), p)).toBe('not_relevant salary_below');
    expect(verdict(paid(80_000, 120_000), p)).toBe('candidate title_match');
    expect(verdict(paid(90_000, undefined), p)).toBe('not_relevant salary_below');
    expect(verdict(paid(40, 45, 'USD', 'hour'), p)).toBe('not_relevant salary_below');
    expect(verdict(paid(50, 60, 'USD', 'hour'), p)).toBe('candidate title_match');
    expect(verdict(paid(9_000, 10_000, 'USD', 'month'), p)).toBe('candidate title_match');
    // Another currency: not compared (no exchange rates), so kept.
    expect(verdict(paid(10, 20, 'INR'), p)).toBe('candidate title_match');
    // #615: no pay stated is kept, and said so.
    expect(verdict(paid(undefined, undefined), p)).toMatch(
      /^candidate title_match.pay_not_stated$/,
    );
  });

  it('#615: keeps a job that states no pay under a minimum, and says so; silent without one', () => {
    const minSalary = { amount: 150_000, currency: 'USD', period: 'year' };
    const wanted = profile({ search: search({ minSalary }) });
    expect(filterJob(job('Backend Engineer'), wanted)).toMatchObject({
      state: 'candidate',
      reasons: ['title_match', 'pay_not_stated'],
    });
    expect(filterJob(job('Backend Engineer'), profile()).reasons).toEqual(['title_match']);
    // Dropped for something else: only why it was dropped.
    expect(filterJob(job('Office Manager'), wanted).reasons).toEqual(['title_no_match']);
  });

  it('excluded words and phrases drop a job by its title only, and say which', () => {
    const p = profile({
      search: search({ excludeKeywords: ['PHP', 'Sales Engineer'] }),
      roles: [role({ exclude: ['crypto'] })],
    });
    expect(verdict(job('Backend Engineer (PHP)'), p)).toBe('not_relevant excluded_word:php');
    expect(verdict(job('Backend Engineer, Crypto'), p)).toBe('not_relevant excluded_word:crypto');
    expect(verdict(job('Backend Engineer, Sales'), p)).toBe('candidate title_match');
    expect(verdict(job('Backend Engineer (PHPUnit tooling)'), p)).toBe('candidate title_match');
  });

  it('reports every reason at once', () => {
    const p = profile({
      search: search({ workplace: ['remote'], excludeKeywords: ['php'] }),
      roles: [role({ locations: [{ country: 'IN' }], seniority: ['senior'] })],
    });
    expect(
      filterJob(
        job('Junior Backend Engineer PHP', {
          workplace: 'onsite',
          locations: [{ text: 'Paris, France' }],
        }),
        p,
      ).reasons,
    ).toEqual(['excluded_word:php', 'workplace', 'seniority', 'place']);
  });

  it('a role excluded word only applies to that role', () => {
    const p = profile({
      roles: [
        role({ roleId: 'R1', exclude: ['payments'] }),
        role({ roleId: 'R2', title: 'Software Engineer' }),
      ],
    });
    expect(filterJob(job('Backend Software Engineer, Payments'), p)).toMatchObject({
      state: 'candidate',
      roleIds: ['R2'],
    });
  });
});

describe('code filter: no active roles', () => {
  it('matches the headline as a title (its first part)', () => {
    const p = profile({ roles: [], headline: 'Backend engineer | Kafka, AWS' });
    expect(verdict(job('Senior Backend Engineer'), p)).toBe('candidate headline_match');
    expect(verdict(job('Office Manager'), p)).toBe('not_relevant title_no_match');
    expect(
      verdict(
        job('Backend Engineer'),
        profile({ roles: [], headline: 'Backend engineer at Acme' }),
      ),
    ).toBe('candidate headline_match');
  });

  it('with a headline, a skill in the title also counts', () => {
    const p = profile({ roles: [], headline: 'Backend Engineer', skills: ['Kafka'] });
    expect(verdict(job('Kafka Platform Specialist'), p)).toBe('candidate skill_in_title');
  });

  it('with skills only, a skill in the title is noted and nothing is dropped for lacking one', () => {
    const p = profile({ roles: [], skills: ['React', 'Go'] });
    expect(verdict(job('React Native Developer'), p)).toBe('candidate skill_in_title');
    expect(verdict(job('Office Manager'), p)).toBe('candidate no_target_roles');
  });

  it('with nothing at all, keeps everything, but the search settings still apply', () => {
    const p = profile({
      roles: [],
      search: search({ excludeKeywords: ['php'], locations: [{ country: 'IN' }] }),
    });
    expect(verdict(job('Anything'), p)).toBe('candidate no_target_roles');
    expect(verdict(job('PHP Developer'), p)).toBe('not_relevant excluded_word:php');
    expect(verdict(job('Anything', { locations: [{ text: 'Berlin, Germany' }] }), p)).toBe(
      'not_relevant place',
    );
  });

  it('an empty or odd title never throws', () => {
    expect(verdict(job(''), profile())).toBe('not_relevant title_no_match');
    expect(verdict(job('!!! ---'), profile())).toBe('not_relevant title_no_match');
    expect(verdict(job('x'.repeat(300)), profile({ roles: [] }))).toBe('candidate no_target_roles');
  });
});

describe('right to work (#417)', () => {
  const us = { text: 'Austin, TX', city: 'Austin', region: 'TX', country: 'US' };
  const refuses = 'Great team. You must be authorized to work in the US; we cannot sponsor visas.';
  const needsUs = profile({ needsSponsorshipIn: ['US'] });

  it('hides a job whose listing refuses sponsorship, for someone who needs it there', () => {
    expect(
      verdict(job('Backend Engineer', { locations: [us], description: refuses }), needsUs),
    ).toBe('not_relevant no_sponsorship');
  });

  it('hides a job that needs a citizen or resident', () => {
    const description = 'Must be a US citizen.';
    expect(verdict(job('Backend Engineer', { locations: [us], description }), needsUs)).toBe(
      'not_relevant no_sponsorship',
    );
  });

  it('keeps a job that offers sponsorship', () => {
    const description = 'We will sponsor H-1B visas for the right candidate.';
    expect(verdict(job('Backend Engineer', { locations: [us], description }), needsUs)).toBe(
      'candidate title_match',
    );
  });

  it('keeps a job that says nothing about sponsorship (most listings)', () => {
    const description = 'Build APIs in TypeScript on AWS.';
    expect(verdict(job('Backend Engineer', { locations: [us], description }), needsUs)).toBe(
      'candidate title_match',
    );
    expect(verdict(job('Backend Engineer', { locations: [us] }), needsUs)).toBe(
      'candidate title_match',
    );
  });

  it('keeps it for someone who doesn’t need sponsorship, or needs it only elsewhere', () => {
    const j = job('Backend Engineer', { locations: [us], description: refuses });
    expect(verdict(j, profile())).toBe('candidate title_match');
    expect(verdict(j, profile({ needsSponsorshipIn: [] }))).toBe('candidate title_match');
    expect(verdict(j, profile({ needsSponsorshipIn: ['GB'] }))).toBe('candidate title_match');
  });

  it('keeps a job with no country (it can’t tell where the work is)', () => {
    const j = job('Backend Engineer', { locations: [{ text: 'Remote' }], description: refuses });
    expect(verdict(j, needsUs)).toBe('candidate title_match');
  });
});

describe('only employers known to sponsor (#615)', () => {
  const on = profile({ search: search({ sponsorsOnly: true }) });
  const record = {
    source: 'uscis_h1b' as const,
    matchedName: 'ACME ROBOTICS INC',
    approvals: 42,
    fiscalYear: 2026,
    asOf: '2026-12-01',
  };
  const offers = 'We will sponsor H-1B visas for the right candidate.';
  const refuses = 'We cannot sponsor visas.';
  const reasons = (over: Partial<FilterJob>, p = on) => filterJob(job('Backend Engineer', over), p);

  it('keeps a job whose text offers sponsorship, and says it was the text', () => {
    for (const over of [{ description: offers }, { sponsorshipText: 'offered' as const }]) {
      expect(reasons(over)).toMatchObject({
        state: 'candidate',
        reasons: ['title_match', 'sponsor_in_text'],
      });
    }
  });

  it('keeps a job whose employer has a record, and says it was the record', () => {
    expect(reasons({ employerSponsor: record, description: 'Build APIs.' })).toMatchObject({
      state: 'candidate',
      reasons: ['title_match', 'sponsor_record'],
    });
    // Both: the job's own text is the one said.
    expect(reasons({ employerSponsor: record, description: offers }).reasons).toContain(
      'sponsor_in_text',
    );
  });

  it('hides a job with nothing known, and one whose text refuses whatever its employer’s record', () => {
    for (const over of [{}, { description: refuses, employerSponsor: record }]) {
      expect(reasons(over)).toMatchObject({
        state: 'not_relevant',
        reasons: ['not_known_sponsor'],
      });
    }
  });

  it('off (the default), hides nothing and says nothing', () => {
    for (const p of [profile(), profile({ search: search({ sponsorsOnly: false }) })]) {
      for (const over of [{}, { employerSponsor: record }, { description: offers }]) {
        expect(reasons(over, p)).toMatchObject({ state: 'candidate', reasons: ['title_match'] });
      }
    }
  });

  it('applies with no target roles too', () => {
    const p = profile({ roles: [], search: search({ sponsorsOnly: true }) });
    expect(reasons({}, p).state).toBe('not_relevant');
    expect(reasons({ employerSponsor: record }, p).reasons).toEqual([
      'no_target_roles',
      'sponsor_record',
    ]);
  });
});

describe('code filter: a saved city (#770)', () => {
  const NYC = ['New York', 'NY'] as const;
  const DC = ['Washington', 'DC'] as const;
  const PORTLAND = ['Portland', 'OR'] as const;
  it.each([
    [['New York City', 'NY'], { text: 'New York, NY' }, true],
    [['NYC', 'NY'], { text: 'New York, New York, United States' }, true],
    [['Brooklyn', 'NY'], { text: 'New York, NY' }, true],
    [NYC, { text: 'New York City' }, true],
    [NYC, { text: 'Bronx, NY', region: 'NY' }, true],
    [NYC, { text: 'Albany, New York', city: 'Albany', region: 'New York' }, false],
    [NYC, { text: 'Albany, New York; New York, NY', city: 'Albany', region: 'NY' }, true],
    [DC, { text: 'Seattle, Washington, United States', city: 'Seattle', region: 'WA' }, false],
    [DC, { text: 'Washington, D.C.' }, true],
    [['Washington, D.C.', 'DC'], { text: 'Washington, DC', city: 'Washington' }, true],
    [DC, { text: 'Washington, D.C.', city: 'Arlington', region: 'Virginia' }, true],
    [DC, { text: 'Washington, United States' }, true],
    [PORTLAND, { text: 'Portland, ME', city: 'Portland', region: 'ME' }, false],
    [PORTLAND, { text: 'Portland, OR', city: 'Portland', region: 'Oregon' }, true],
    [PORTLAND, { text: 'Portland', city: 'Portland' }, true],
    [['Portland', undefined], { text: 'Portland, ME', region: 'ME' }, true],
    [['St. Louis', 'MO'], { text: 'Saint Louis, MO' }, true],
    [['Kansas City', 'MO'], { text: 'Kansas City, KS', region: 'KS' }, true],
    [
      ['Seattle', 'WA'],
      { text: 'Seattle and San Francisco', city: 'San Francisco', region: 'CA' },
      true,
    ],
    [
      ['Seattle', 'WA'],
      { text: 'Seattle & San Francisco', city: 'San Francisco', region: 'CA' },
      true,
    ],
    [['New York', undefined], { text: 'Manhattan, KS' }, false],
    [['New York', undefined], { text: 'Manhattan Beach, CA' }, false],
    [['New York', undefined], { text: 'Brooklyn Park, MN' }, false],
    [['New York', undefined], { text: 'Brooklyn, NY' }, true],
    [['Manhattan', 'KS'], { text: 'Manhattan, KS' }, true],
    [NYC, { text: 'Harlem, New York', city: 'Harlem', region: 'NY' }, true],
    [['Brooklyn', 'NY'], { text: 'Brooklyn NY 11201' }, true],
    [['Brooklyn', 'NY'], { text: 'Downtown Brooklyn, NY' }, true],
    [['Brooklyn', 'NY'], { text: 'US-NY-Brooklyn' }, true],
    [['Washington, D.C.', undefined], { text: 'Seattle, Washington' }, false],
    [['Washington, D.C.', undefined], { text: 'Washington, DC' }, true],
    [['Manhattan Beach', undefined], { text: 'Manhattan Beach, CA' }, true],
  ] as const)('for %j, a job in %j is kept: %s', ([city, region], where, kept) => {
    const wanted = { city, country: 'US', ...(region ? { region } : {}) };
    const found = job('Backend Engineer', { locations: [{ country: 'US', ...where }] });
    expect(verdict(found, profile({ search: search({ locations: [wanted] }) }))).toBe(
      kept ? 'candidate title_match' : 'not_relevant place',
    );
  });

  it.each([
    ['London', 'GB', 'Canary Wharf, London', 'Canary Wharf'],
    ['Bangalore', 'IN', 'Whitefield, Bangalore', 'Whitefield'],
  ])('keeps a part of %s', (city, country, text, part) => {
    const found = job('Backend Engineer', { locations: [{ text, city: part, country }] });
    const p = profile({ search: search({ locations: [{ city, country }] }) });
    expect(verdict(found, p)).toBe('candidate title_match');
  });

  it('reads a place of many spaces as fast as any', () => {
    const text = `Brooklyn${'\t '.repeat(50_000)}and${' '.repeat(50_000)}Queens`;
    const found = job('Backend Engineer', { locations: [{ text, country: 'US' }] });
    const wanted = { city: 'New York', region: 'NY', country: 'US' };
    const p = profile({ search: search({ locations: [wanted] }) });
    const start = performance.now();
    expect(verdict(found, p)).toBe('candidate title_match');
    expect(performance.now() - start).toBeLessThan(1_000);
  });

  it('keeps Chandigarh, the capital of two states, under either', () => {
    const found = job('Backend Engineer', {
      locations: [{ text: 'Chandigarh, Punjab', country: 'IN' }],
    });
    for (const region of ['Chandigarh', 'Haryana', 'Punjab']) {
      const wanted = { city: 'Chandigarh', region, country: 'IN' };
      expect(verdict(found, profile({ search: search({ locations: [wanted] }) }))).toBe(
        'candidate title_match',
      );
    }
  });
});

describe('a saved area (#819)', () => {
  const state = (place: object, city: string, region: string, asRole = false) => {
    const locations = [{ country: 'US', ...place }];
    const search = {
      locations: asRole ? [{ country: 'US', city: 'Miami', region: 'FL' }] : locations,
      workplace: [],
      employmentTypes: [],
      seniority: [],
      excludeKeywords: [],
    };
    const role = {
      roleId: 'r',
      title: 'Data Engineer',
      altTitles: [],
      seniority: [],
      exclude: [],
      priority: 50,
      ...(asRole ? { locations } : {}),
    };
    return jobFilter({ roles: [role], skills: [], search })({
      title: 'Data Engineer',
      locations: [{ text: `${city}, ${region}`, city, region, country: 'US' }],
    }).state;
  };
  it.each([
    [{ city: 'Bay Area', region: 'CA' }, 'San Francisco', 'CA'],
    [{ city: 'San Francisco Bay Area' }, 'Mountain View', 'CA'],
    [{ city: 'Greater Seattle Area' }, 'Bellevue', 'WA'],
    [{ city: 'New York City Metropolitan Area' }, 'New York', 'NY'],
    [{ city: 'Dallas-Fort Worth Metroplex', region: 'TX' }, 'Plano', 'TX'],
    [{ city: 'Washington DC-Baltimore Area' }, 'Arlington', 'VA'],
    [{ city: 'Washington DC-Baltimore Area', region: 'DC' }, 'Baltimore', 'MD'],
    [{ city: 'Washington DC-Baltimore Area', region: 'MD' }, 'Arlington', 'VA'],
    [{ city: 'LA', region: 'CA' }, 'Los Angeles', 'CA'],
    [{ city: 'Northern Virginia', region: 'VA' }, 'Herndon', 'VA'],
    [{ city: 'New England' }, 'Boston', 'MA'],
    [{ city: 'Downtown Seattle', region: 'WA' }, 'Seattle', 'WA'],
  ])('%j keeps a job in %s, %s', (place, city, region) => {
    expect(state(place, city, region)).toBe('candidate');
    expect(state(place, city, region, true)).toBe('candidate');
  });
  it.each([
    [{ city: 'Bay Area', region: 'CA' }, 'Los Angeles', 'CA'],
    [{ city: 'Greater Seattle', region: 'WA' }, 'Spokane', 'WA'],
    [{ city: 'Seattle', region: 'WA' }, 'Bellevue', 'WA'],
    [{ city: 'Washington DC-Baltimore Area' }, 'Seattle', 'WA'],
    [{ city: 'Washington DC-Baltimore Area', region: 'WA' }, 'Baltimore', 'MD'],
  ])('%j drops a job in %s, %s', (place, city, region) => {
    expect(state(place, city, region)).toBe('not_relevant');
    expect(state(place, city, region, true)).toBe('not_relevant');
  });
});

describe('askedPlaces (#811)', () => {
  const finds = (text: string, city: string, region: string) =>
    askedPlaces(text, 'US').some((place) =>
      isInPlace({ text: `${city}, ${region}`, city, region, country: 'US' }, place),
    );
  it.each([
    ['SF', 'San Francisco', 'CA'],
    ['SF, CA', 'San Francisco', 'CA'],
    ['Bay Area', 'San Francisco', 'CA'],
    ['the Bay Area', 'Mountain View', 'CA'],
    ['San Francisco Bay Area, CA', 'Oakland', 'CA'],
    ['Silicon Valley', 'Sunnyvale', 'CA'],
    ['Greater Seattle', 'Bellevue', 'WA'],
    ['Seattle metro area', 'Seattle', 'WA'],
    ['near Seattle, WA', 'Redmond', 'WA'],
    ['in Seattle', 'Seattle', 'WA'],
    ['DFW', 'Plano', 'TX'],
    ['Dallas-Fort Worth area', 'Fort Worth', 'TX'],
    ['RTP', 'Durham', 'NC'],
    ['Greater New York', 'New York', 'NY'],
    ['Atlanta metro', 'Atlanta', 'GA'],
    ['in Texas', 'Austin', 'TX'],
    ['Seattle, WA area', 'Bellevue', 'WA'],
    ['Boston, MA metro area', 'Cambridge', 'MA'],
    ['SF, CA area', 'San Francisco', 'CA'],
    ['LA area', 'Los Angeles', 'CA'],
    ['Greater LA', 'Los Angeles', 'CA'],
    ['NY metro', 'New York', 'NY'],
    ['near LA', 'Los Angeles', 'CA'],
    ['near SF', 'Oakland', 'CA'],
    ['in TX', 'Austin', 'TX'],
    ['in LA', 'New Orleans', 'LA'],
    ['LA, CA', 'Los Angeles', 'CA'],
    ['LA area, CA', 'Los Angeles', 'CA'],
    ['Greater LA, CA', 'Los Angeles', 'CA'],
    ['LA, CA area', 'Los Angeles', 'CA'],
    ['NY metro, NY', 'New York', 'NY'],
    ['near ME', 'Portland', 'ME'],
    ['in LA, CA', 'Los Angeles', 'CA'],
    ['in NY, NY', 'New York', 'NY'],
    ['Seattle, Washington area', 'Bellevue', 'WA'],
    ['Boston, Massachusetts metro area', 'Cambridge', 'MA'],
    ['Austin, Texas area', 'Austin', 'TX'],
    ['Downtown Seattle', 'Seattle', 'WA'],
    ['downtown Austin, TX', 'Austin', 'TX'],
    ['in downtown LA, CA', 'Los Angeles', 'CA'],
    ['downtown LA', 'Los Angeles', 'CA'],
    ['Northern Virginia', 'Herndon', 'VA'],
    ['NoVA', 'Reston', 'VA'],
    ['DMV', 'Washington', 'DC'],
    ['DMV area', 'Bethesda', 'MD'],
    ['DC area', 'Arlington', 'VA'],
    ['Washington DC area', 'McLean', 'VA'],
    ['Washington, DC area', 'Bethesda', 'MD'],
    ['Greater Washington, DC', 'Arlington', 'VA'],
    ['near Washington, D.C.', 'Reston', 'VA'],
    ['Washington D.C. area', 'Arlington', 'VA'],
    ['D.C. area', 'Bethesda', 'MD'],
    ['LA, CA area', 'Long Beach', 'CA'],
    ['Greater LA', 'Long Beach', 'CA'],
    ['Greater Los Angeles', 'El Segundo', 'CA'],
    ['Orange County, CA', 'Irvine', 'CA'],
    ['SoCal', 'San Diego', 'CA'],
    ['Southern California', 'Torrance', 'CA'],
    ['Northern California', 'Sacramento', 'CA'],
    ['South Bay', 'San Jose', 'CA'],
    ['the East Bay', 'Oakland', 'CA'],
    ['South Florida', 'Fort Lauderdale', 'FL'],
    ['Tampa Bay', 'St. Petersburg', 'FL'],
    ['New England', 'Hartford', 'CT'],
    ['the Pacific Northwest', 'Portland', 'OR'],
    ['PNW', 'Seattle', 'WA'],
    ['West Coast', 'Los Angeles', 'CA'],
    ['the Midwest', 'Columbus', 'OH'],
    ['East Coast', 'Atlanta', 'GA'],
  ])('"%s" finds a job in %s, %s', (text, city, region) => {
    expect(finds(text, city, region)).toBe(true);
  });

  it.each([
    ['Seattle', 'Bellevue', 'WA'],
    ['in Seattle', 'Bellevue', 'WA'],
    ['San Francisco', 'Oakland', 'CA'],
    ['Bay Area', 'Newark', 'NJ'],
    ['Bay Area', 'Dublin', 'OH'],
    ['DFW', 'Arlington', 'VA'],
    ['Silicon Valley', 'San Francisco', 'CA'],
    ['Seattle area, OR', 'Seattle', 'WA'],
    ['LA', 'Los Angeles', 'CA'],
    ['near LA', 'New Orleans', 'LA'],
    ['NY metro', 'Buffalo', 'NY'],
    ['NY metro, NY', 'Buffalo', 'NY'],
    ['near me', 'Portland', 'ME'],
    ['around me', 'Portland', 'ME'],
    ['Near Me', 'Portland', 'ME'],
    ['Downtown Seattle', 'Bellevue', 'WA'],
    ['downtown LA', 'New Orleans', 'LA'],
    ['Central Texas', 'Dallas', 'TX'],
    ['Northern Virginia', 'Richmond', 'VA'],
    ['DMV', 'Baltimore', 'MD'],
    ['Orange County, FL', 'Irvine', 'CA'],
    ['Los Angeles', 'Long Beach', 'CA'],
    ['LA, CA', 'Long Beach', 'CA'],
    ['in LA, CA', 'Pasadena', 'CA'],
    ['Washington area, WA', 'Arlington', 'VA'],
    ['Washington, DC', 'Arlington', 'VA'],
    ['SoCal', 'San Francisco', 'CA'],
    ['South Florida', 'Tampa', 'FL'],
    ['Pacific Northwest', 'Boise', 'ID'],
    ['West Coast', 'Las Vegas', 'NV'],
  ])('"%s" finds no job in %s, %s', (text, city, region) => {
    expect(finds(text, city, region)).toBe(false);
  });

  it('reads no street of an office as a city (#831)', () => {
    const inPlace = (place: string, text: string, region: string, city?: string) =>
      askedPlaces(place, 'US').some((one) =>
        isInPlace({ text, region, country: 'US', ...(city ? { city } : {}) }, one),
      );
    const office = 'San Francisco Office (Fremont St)';
    expect(inPlace('East Bay', office, 'California', 'San Francisco')).toBe(false);
    expect(inPlace('San Francisco', office, 'California', 'San Francisco')).toBe(true);
    // The bracket names the city.
    expect(inPlace('East Bay', 'Bay Area Office (Fremont)', 'California', 'Bay Area')).toBe(true);
    expect(inPlace('East Bay', 'HQ (Oakland, 100 Main St)', 'California', 'HQ')).toBe(true);
    expect(inPlace('Boston', 'Main Office (Boston High St)', 'Massachusetts')).toBe(true);
  });

  it('reads any other place as `askedPlace` does, and US areas only in the US', () => {
    for (const text of ['Seattle, WA', 'Texas', 'NYC', 'Austin TX', 'USA'])
      expect(askedPlaces(text, 'US')).toEqual([askedPlace(text, 'US')]);
    expect(askedPlaces('SF', 'GB')).toEqual([askedPlace('SF', 'GB')]);
    expect(askedPlaces('Greater London', 'GB')).toContainEqual({ country: 'GB', city: 'London' });
    // #833
    for (const part of [
      'Central London',
      'City of London',
      'the City of London',
      'East London, UK',
    ])
      expect(askedPlaces(part, 'GB'), part).toContainEqual({ country: 'GB', city: 'London' });
  });
});

describe('askedPlace (#772)', () => {
  it.each([
    ['Seattle, WA, USA', { city: 'Seattle', region: 'WA' }],
    ['Austin TX', { city: 'Austin', region: 'TX' }],
    ['Indianapolis, IN', { city: 'Indianapolis', region: 'IN' }],
    ['Texas', { region: 'TX' }],
    ['Washington state', { region: 'WA' }],
    ['Washington', { city: 'Washington' }],
    ['New York, United States', { city: 'New York' }],
    ['Bay Area', { city: 'Bay Area' }],
    ['USA', {}],
    ['U.S.', {}],
    ['Austin (TX)', { city: 'Austin', region: 'TX' }],
    ['Austin - TX', { city: 'Austin', region: 'TX' }],
    ['Seattle / WA', { city: 'Seattle', region: 'WA' }],
    ['Winston-Salem, NC', { city: 'Winston-Salem', region: 'NC' }],
    ['Remote TX', { city: 'Remote', region: 'TX' }],
    ['Remote US', { city: 'Remote US' }],
    ['Remote (US)', { city: 'Remote' }],
    ['( )', { city: '( )' }],
  ])('reads "%s"', (text, place) => {
    expect(askedPlace(text, 'US')).toEqual({ country: 'US', ...place });
  });

  it('reads other countries, and leaves an unknown one as words', () => {
    expect(askedPlace('Pune, Maharashtra, India', 'IN')).toEqual({
      country: 'IN',
      region: 'Maharashtra',
      city: 'Pune',
    });
    for (const london of ['London, UK', 'London, GB'])
      expect(askedPlace(london, 'GB')).toEqual({ country: 'GB', city: 'London' });
    expect(askedPlace('Pune, IN', 'IN')).toEqual({ country: 'IN', city: 'Pune' });
    expect(askedPlace('Berlin, Germany', 'US')).toEqual({ country: 'US', city: 'Berlin Germany' });
  });
});

describe('code filter: a saved region (#619)', () => {
  const at = (over: Partial<FilterJob> = {}): FilterJob => job('Backend Engineer', over);
  const wants = (region: string, country = 'US') =>
    profile({ search: search({ locations: [{ region, country }] }) });
  const US = (text: string, over: object = {}) =>
    at({ locations: [{ text, country: 'US', ...over }] });

  it.each(['WA', 'wa', 'Washington', 'Washington state', 'State of Washington'])(
    'reads "%s" as the one state, whichever way the job writes it',
    (region) => {
      const p = wants(region);
      for (const near of [
        US('Seattle, WA'),
        US('Seattle', { city: 'Seattle' }),
        US('Redmond office', { region: 'Washington' }),
        US('Redmond office', { region: 'WA' }),
        at({ locations: [{ text: 'Bellevue, Washington, United States' }] }),
      ]) {
        expect(verdict(near, p)).toBe('candidate title_match');
      }
      for (const far of [
        US('Austin, TX'),
        US('Austin'),
        US('HQ', { region: 'Texas' }),
        US('Washington, DC'),
        at({ locations: [{ text: 'Austin, TX' }] }),
        US('Austin, TX; New York, NY'),
      ]) {
        expect(verdict(far, p)).toBe('not_relevant place');
      }
    },
  );

  it.each([
    ['a country alone', US('United States')],
    ['a town of several states', US('Springfield')],
    ['a site’s own name', US('Building 9')],
    ['no place', at()],
    ['a place with no country', at({ locations: [{ text: 'Bengaluru' }] })],
    ['one of its places there', US('Austin, TX; Seattle, WA', { region: 'TX' })],
    ['cities with commas between', US('San Francisco, Seattle')],
    ['a second place unknown', US('Austin, TX; Somewhere')],
    ['one of two places', at({ locations: [{ text: 'Austin, TX' }, { text: 'Seattle, WA' }] })],
    [
      'remote in the country',
      at({
        workplace: 'remote',
        locations: [{ text: 'Austin, TX', country: 'US' }],
      }),
    ],
    [
      'remote, open to the country',
      at({
        workplace: 'remote',
        locations: [{ text: 'Berlin', country: 'DE' }],
        remoteCountries: ['DE', 'US'],
      }),
    ],
  ])('keeps a job with %s', (_what, kept) => {
    expect(verdict(kept, wants('WA'))).toBe('candidate title_match');
  });

  it('drops a remote job open only elsewhere', () => {
    const berlin = at({
      workplace: 'remote',
      locations: [{ text: 'Berlin', country: 'DE' }],
      remoteCountries: ['DE'],
    });
    expect(verdict(berlin, wants('WA'))).toBe('not_relevant place');
  });

  it('a city named keeps its meaning, whatever its region', () => {
    const p = profile({
      search: search({ locations: [{ city: 'Portland', region: 'OR', country: 'US' }] }),
    });
    expect(verdict(US('Portland, ME'), p)).toBe('candidate title_match');
    expect(verdict(US('Salem, OR'), p)).toBe('not_relevant place');
  });

  it('reads the other packs’ regions, and never drops for one it does not know', () => {
    const inIndia = (text: string) => at({ locations: [{ text, country: 'IN' }] });
    expect(verdict(inIndia('Bengaluru, Karnataka'), wants('KA', 'IN'))).toMatch(/^candidate/);
    expect(verdict(inIndia('Pune, Maharashtra'), wants('Karnataka', 'IN'))).toMatch(/place$/);
    // No pack for Canada, and no such US state.
    const toronto = at({ locations: [{ text: 'Toronto, ON', country: 'CA', region: 'ON' }] });
    expect(verdict(toronto, wants('British Columbia', 'CA'))).toMatch(/^candidate/);
    expect(verdict(US('Austin, TX'), wants('Pacific Northwest'))).toMatch(/^candidate/);
  });
});

describe('a hyphen in a word to leave out (#807)', () => {
  it.each([
    ['part-time', 'Behavior Technician, Part Time', true],
    ['part-time', 'Part-Time Behavior Technician', true],
    ['part time', 'Part-Time Behavior Technician', true],
    ['on-site', 'DevOps Engineer (100% Onsite)', true],
    ['on-site', 'DevOps Engineer (On Site)', true],
    ['co-op', 'Software Engineer Co-op', true],
    ['senior part-time nurse', 'Senior Part-Time Nurse', true],
    ['senior part-time nurse', 'Senior Part Time Nurse', true],
    ['non-profit part-time', 'Non-Profit Part-Time Coordinator', true],
    ['part-time', 'Engineer, Real Time Parts', false],
    ['on-site', 'Site Reliability Engineer', false],
  ])('leaving out %j hides %j: %s', (word, title, hidden) => {
    const p = profile({ roles: [], search: search({ excludeKeywords: [word] }) });
    expect(filterJob(job(title), p).state).toBe(hidden ? 'not_relevant' : 'candidate');
  });

  it('reads a role’s own words to leave out the same way, and names the word as saved', () => {
    const p = profile({ roles: [role({ exclude: ['Part-Time'] })] });
    expect(verdict(job('Backend Engineer, Part Time'), p)).toBe(
      'not_relevant excluded_word:part-time',
    );
  });
});

describe('a role’s other names (#794)', () => {
  const asked = (title: string, over: Partial<FilterRole> = {}) =>
    profile({ roles: [role({ title, ...over })] });

  it.each([
    ['DevOps Engineer', 'Senior Site Reliability Engineer', true],
    ['Senior Dev Ops Engineer', 'SRE, Payments', true],
    ['Site Reliability Engineer', 'DevOps Engineer', true],
    ['Mobile Developer', 'Staff iOS Engineer', true],
    ['iOS Engineer', 'Android Engineer', false],
    ['QA Engineer', 'SDET', true],
    ['UX Designer', 'Senior Product Designer', true],
    ['Data Analyst', 'BI Analyst', true],
    ['UX/UI Designer', 'Product Designer', true],
    ['Cyber Security Engineer', 'Application Security Engineer', true],
    ['Security Engineer', 'Cybersecurity Engineer', true],
    ['Cybersecurity Analyst', 'Security Analyst', true],
    ['SOC Analyst', 'Security Analyst', true],
    ['AI/ML Engineer', 'Senior Machine Learning Engineer', true],
    ['ML/AI Engineer', 'AI Engineer', true],
    ['Machine Learning Engineer', 'AI Engineer', false],
    ['Data Science', 'Data Scientist', true],
    ['Data Science Manager', 'Data Scientist', false],
    ['Product Management', 'Product Manager', true],
    ['Program Management', 'Technical Program Manager', true],
    // #843
    ['Software Development', 'Senior Software Engineer', true],
    ['Senior Software Development', 'Senior Software Engineer', true],
    ['Software Development Manager', 'Software Engineer', false],
    ['Business Development', 'Software Developer', false],
    ['Full-Stack Development', 'Full Stack Engineer', true],
    ['Front End Development', 'Frontend Engineer', true],
    ['Backend Development', 'Back-end Developer', true],
    ['Web Development', 'Web Developer', true],
    ['Mobile Development', 'iOS Engineer', true],
    ['UX Design', 'Senior Product Designer', true],
    ['UI/UX Design', 'UX Designer', true],
    ['Product Design', 'Product Designer', true],
    ['Project Management', 'IT Project Manager', true],
    ['Risk Management', 'Project Manager', false],
    ['Data Analysis', 'Data Analyst', true],
    ['Business Analysis', 'Business Analyst', true],
    ['System Administration', 'Systems Administrator', true],
    ['Systems Administration', 'System Administrator', true],
    ['Database Administration', 'Database Administrator', true],
    ['Network Administration', 'Network Administrator', true],
    // #860
    ['Help Desk Technician', 'IT Support Specialist II', true],
    ['IT Support Specialist', 'Helpdesk Technician', true],
    ['Helpdesk Technician', 'IT Support Specialist', true],
    ['IT Helpdesk Technician', 'IT Support Specialist', true],
    ['Business Intelligence Developer', 'BI Analyst', true],
    ['Service Desk Analyst', 'IT Support Technician', true],
    ['Desktop Support', 'IT Support Engineer', true],
    ['Desktop Support Technician', 'Help Desk Analyst', true],
    ['Help Desk Technician', 'Network Technician', false],
    ['IT Support Engineer', 'Customer Support Engineer', false],
    ['QA Tester', 'Senior QA Engineer', true],
    ['QA Analyst', 'QA Engineer', true],
    ['Software Tester', 'QA Engineer', true],
    ['QA Tester', 'Software Engineer, Test Platforms', false],
    ['Manual Tester', 'QA Tester', true],
    ['Manual Tester', 'Test Automation Engineer', false],
    // #953
    ['Software Testing', 'QA Engineer', true],
    ['Manual Testing', 'QA Analyst', true],
    ['Manual Testing', 'Test Automation Engineer', false],
    ['Automation Testing', 'Test Automation Engineer', true],
    ['AWS DevOps Engineer', 'DevOps Engineer', true],
    ['DevOps Engineer', 'AWS Engineer', false],
    ['Automation Tester', 'Test Automation Engineer', true],
    ['QA Automation Engineer', 'Senior Test Automation Engineer', true],
    ['Information Security Analyst', 'Security Analyst', true],
    ['Penetration Tester', 'Offensive Security Engineer', true],
    ['Pentester', 'Offensive Security Engineer', true],
    ['Front End Web Developer', 'Senior Frontend Engineer', true],
    ['BI Developer', 'Business Intelligence Analyst', true],
    ['Power BI Developer', 'BI Engineer', true],
    // #867
    ['Program Manager', 'Programme Manager', true],
    ['Programme Manager', 'Senior Technical Program Manager', true],
    ['Programme Management', 'Program Manager', true],
    ['Programme Manager', 'Project Manager', false],
    ['Data Center Technician', 'Data Centre Technician', true],
    ['Data Centre Engineer', 'Data Center Engineer', true],
    ['Data Modeler', 'Senior Data Modeller', true],
    ['Data Modeller', 'Data Modeler', true],
    ['Optimization Scientist', 'Optimisation Scientist', true],
    ['Service Desk Analyst', 'Service Desk Engineer', true],
    // #872
    ['MTS', 'Member of Technical Staff, Sandbox', true],
    ['Member of Technical Staff', 'Senior MTS, Inference', true],
    ['Embedded Software Engineer', 'Senior Firmware Engineer', true],
    ['Embedded Engineer', 'Firmware Engineer', true],
    ['Firmware Engineer', 'Embedded Software Engineer', true],
    ['Firmware Engineer', 'Senior Embedded Engineer', true],
    ['MTS', 'Technical Program Manager, Member Experience', false],
    ['MTS', 'Technical Staff Assistant', false],
    ['Firmware Engineer', 'Software Engineer', false],
    // #881
    ['Data Entry', 'Senior Data Engineer', false],
    ['Data Entry', 'Data Entry Clerk', true],
    ['Data Entry Clerk', 'Data Entry Clerk II', true],
    ['Entry Level Data Engineer', 'Data Engineer', true],
    ['Data Entry Level Analyst', 'Data Analyst', true],
    ['Incident Responder', 'Sr. Incident Response Engineer', true],
    ['Incident Responder', 'Incident Response Analyst Senior', true],
    ['Incident Responder', 'Security Engineer', false],
    ['Developer Advocate', 'Head of Developer Relations', true],
    ['Developer Relations', 'Senior Developer Advocate', true],
    ['Developer Advocate', 'Software Developer', false],
    ['Developer Advocate', 'Employee Relations Partner, Engineering', false],
    ['Developer Relations', 'Employee Relations Partner, Engineering', false],
    ['Developer Relations Engineer', 'Investor Relations Engineer', false],
    ['Developer Relations', 'Dev Relations Manager', true],
    ['Developer Relations Manager', 'Manager, Developer Relations - Open Source', true],
    ['DevRel', 'Head of Developer Relations', true],
    ['Engineering Manager', 'DevRel Manager', false],
    ['MLOps Engineer', 'Senior Machine Learning Platform Engineer', true],
    ['MLOps Engineer', 'Machine Learning Engineer', false],
    // #897
    ['Mobile App Developer', 'Senior iOS Engineer', true],
    ['Mobile Developer', 'Flutter Developer', false],
    ['Swift Developer', 'iOS Engineer', true],
    ['AWS Engineer', 'Senior Cloud Engineer', true],
    ['Cloud Engineer', 'Sales Engineer, AWS', false],
    ['ETL Engineer', 'Data Engineer II', true],
    ['Decision Scientist', 'Data Scientist', true],
    ['Ethical Hacker', 'Penetration Tester', true],
    ['Interaction Designer', 'Senior Product Designer', true],
    ['IT Technician', 'Help Desk Technician', true],
    ['Agile Coach', 'Scrum Master', true],
    ['Pre-Sales Engineer', 'Solutions Engineer', true],
    ['SFDC Developer', 'Salesforce Engineer', true],
    ['Service Now Developer', 'ServiceNow Developer', true],
    ['SFDC Admin', 'Salesforce Administrator', true],
    ['Service Now Administrator', 'ServiceNow Admin', true],
    ['Technical Business Analyst', 'Business Analyst', true],
    // #886
    ['SW Engineer', 'Senior Software Engineer', true],
    ['S/W Engineer', 'Software Engineer II', true],
    ['Software Engineer', 'HW/SW Engineer', true],
    ['Software Engg', 'Software Engineer', true],
    ['Software Region Manager', 'SW Region Manager', false],
    ['Tech Support Engineer', 'Senior Technical Support Engineer', true],
    ['Customer Support Engineer', 'Technical Support Engineer', true],
    ['Information Security Engineer', 'Senior Security Engineer', true],
    ['InfoSec Engineer', 'Senior Security Engineer', true],
    ['Networking Engineer', 'Network Engineer', true],
    ['Software Development Manager', 'Manager, Software Engineering', true],
    ['Software Development Manager', 'Mechanical Engineering Manager', false],
    ['SQA Engineer', 'QA Engineer', true],
    ['Software QA Engineer', 'Software Engineer in Test', true],
    // #884
    ['Graduate Software Engineer', 'Software Engineer - New Grad (2027 Start) - London', true],
    ['New Grad Software Engineer', 'Graduate Software Engineer', true],
    ['New Grad Software Engineer', "New Graduate Engineer, Software - '26/'27", true],
    ['Graduate Software Engineer', 'Software Engineer', false],
    ['Graduate Software Engineer', 'Software Engineer Intern (Grad Year: 2027)', false],
    ['Graduate Software Engineer', 'New Software Engineer', false],
    ['1st Line Support', 'Service Desk Analyst', true],
    ['2nd Line Support Engineer', 'IT Support Technician', true],
    ['Second-Line Engineer', 'Help Desk Analyst II', true],
    ['1st Line Support', 'First Line Support Engineer', true],
    ['First Line Support', '1st/2nd Line Support Engineer', true],
    ['2nd Line Support', '1st / 2nd Line Support Engineer', true],
    ['2nd Line Support', '1st, 2nd & 3rd Line Support', true],
    ['1st/2nd Line Support Engineer', 'Service Desk Analyst', true],
    ['1st and 2nd Line Support', 'Service Desk Analyst', true],
    ['2nd/3rd Line Engineer', 'IT Support Engineer', true],
    ['1st, 2nd and 3rd Line Support', 'IT Support Engineer', true],
    ['3rd Line Support', 'Service Desk Analyst', false],
    ['1st Line Support', '3rd Line Support Engineer', false],
    ['1st Line Support', 'Production Line Support Engineer', false],
    ['ML Ops Engineer', 'Machine Learning Infrastructure Engineer', true],
    ['Machine Learning Operations Engineer', 'ML Platform Engineer', true],
    ['Computer Engineer', 'Software Engineer', false],
    ['DevOps Engineer', 'Platform Engineer', false],
    ['AWS DevOps Engineer', 'Site Reliability Engineer', false],
  ])('%j finds %j: %s', (title, posted, found) => {
    expect(filterJob(job(posted), asked(title)).state).toBe(found ? 'candidate' : 'not_relevant');
  });

  it('reads the grade after another name of the role (#860)', () => {
    const senior = asked('IT Support Specialist', { seniority: ['senior'] });
    for (const title of [
      'IT Support Technician I',
      'Desktop Support Technician I',
      'Desktop Support Analyst I',
    ])
      expect(filterJob(job(title), senior).reasons, title).toEqual(['seniority']);
    expect(filterJob(job('Senior Desktop Support Technician'), senior).state).toBe('candidate');
  });

  it('finds a role as employers write it (#829)', () => {
    for (const [title, posted] of [
      ['Dot Net Developer', 'Senior .NET Developer'],
      ['Dotnet Developer', '.NET Developer'],
      ['Pentester', 'Penetration Tester'],
      ['DevRel', 'Developer Relations'],
      ['Database Admin', 'SQL Database Administrator'],
      ['Database Admins', 'Database Administrator'],
      ['Network Administrator', 'Network Admin'],
    ] as const) {
      const found = filterJob(job(posted), asked(title));
      expect(found.state, title).toBe('candidate');
      expect(found.wordsOnly, title).toBeUndefined();
    }
    expect(filterJob(job('Network Engineer'), asked('Network Admin')).state).toBe('not_relevant');
    expect(filterJob(job('Database Administrator'), asked('Admin Assistant')).state).toBe(
      'not_relevant',
    );
    for (const title of ['Admin', 'Senior Admin', 'Admins'])
      expect(filterJob(job('Database Administrator'), asked(title)).state, title).toBe(
        'not_relevant',
      );
    // An excluded "admin" hides no administrator.
    expect(
      filterJob(job('Database Administrator'), {
        ...asked('Database Admin'),
        roles: asked('Database Admin').roles.map((r) => ({ ...r, exclude: ['admin'] })),
      }).state,
    ).toBe('candidate');
  });

  it('keeps for "Nurses" what it keeps for "Nurse" (#825)', () => {
    for (const [title, posted] of [
      ['Registered Nurses', 'Registered Nurse'],
      ['Solutions Architects', 'Solution Architect, Retail'],
      ['Account Executives', 'Account Executive'],
      ['Registered Nurses jobs', 'Registered Nurse'],
      ['Sales representatives', 'Sales Representative'],
      ['QA Testers', 'QA Tester'],
      ['Registered Nurses', 'Registered Nurses, Night Shift'],
    ] as const) {
      const found = filterJob(job(posted), asked(title));
      expect(found.state, title).toBe('candidate');
      expect(found.wordsOnly, title).toBeUndefined();
    }
    for (const [title, posted] of [
      ['Sales Operations', 'Sales Operation Clerk'],
      ['Team Leads', 'Team Member'],
      ['Registered Nurses', 'Nurse Recruiter'],
    ] as const)
      expect(filterJob(job(posted), asked(title)).state, title).toBe('not_relevant');
    // What the person leaves out is read as they wrote it.
    expect(
      filterJob(job('Data Recruiter'), {
        ...asked('Data Recruiter'),
        roles: asked('Data Recruiter').roles.map((r) => ({ ...r, exclude: ['recruiters'] })),
      }).state,
    ).toBe('candidate');
  });

  it('reads "jobs" or "roles" at the end of a saved role as no part of it (#821)', () => {
    for (const title of [
      'Data Engineer jobs',
      'Data Engineer Roles',
      'data engineer job openings',
    ]) {
      const found = filterJob(job('Data Engineer'), asked(title));
      expect(found.state, title).toBe('candidate');
      expect(found.wordsOnly, title).toBeUndefined();
    }
    expect(filterJob(job('Agile Coach'), asked('Job Coach')).state).toBe('not_relevant');
    expect(filterJob(job('Job Coach'), asked('Job Coach')).state).toBe('candidate');
    // No job is named: not every job at that level, or of that kind.
    for (const words of [
      'Senior',
      'Entry-level',
      'Mid level',
      'Lead',
      'Graduate',
      'Intern',
      'Director',
      'VP',
      'Early career',
      'Co-op',
      'Remote',
      'Work from home',
      'Part-time',
      'Full time',
      'Remote contract',
      'New grad',
      'Summer',
    ])
      expect(filterJob(job(`Accountant, ${words}`), asked(`${words} jobs`)).state, words).toBe(
        'not_relevant',
      );
    expect(filterJob(job('Hospice Nurse'), asked('Nurse jobs')).state).toBe('candidate');
    expect(filterJob(job('Product Manager'), asked('Product Manager roles')).state).toBe(
      'candidate',
    );
    expect(filterJob(job('Data Engineer'), asked('Remote data engineer jobs')).state).toBe(
      filterJob(job('Data Engineer'), asked('Remote data engineer')).state,
    );
    // The level at its end is still read.
    const fit = (title: string, posted: string) =>
      levelFit(asked(title))(job(posted), filterJob(job(posted), asked(title)));
    for (const posted of ['Software Engineer II', 'Senior Software Engineer'])
      expect(fit('Software Engineer 2 jobs', posted), posted).toBe(
        fit('Software Engineer 2', posted),
      );
    expect(fit('Software Engineer 2 jobs', 'Senior Software Engineer')).not.toBe('asked');
  });

  it('puts a job with the role’s own name first', () => {
    const p = asked('DevOps Engineer');
    expect(filterJob(job('DevOps Engineer'), p).wordsOnly).toBeUndefined();
    expect(filterJob(job('Site Reliability Engineer'), p).wordsOnly).toBe(true);
  });

  it('leaves them out for a person who excludes the word', () => {
    const p = asked('DevOps Engineer', { exclude: ['site reliability'] });
    expect(filterJob(job('Site Reliability Engineer'), p).state).toBe('not_relevant');
  });

  it('names only jobs of the role’s own family, whose files the daily picks read', () => {
    // Each title is read once: many are in several rows.
    const read = new Map<string, string>();
    const at = (title: string) => {
      const known = read.get(title);
      if (known !== undefined) return known;
      const { field, family } = classify({ title });
      read.set(title, `${field} ${family}`);
      return `${field} ${family}`;
    };
    for (const [title, others] of OTHER_NAMES) {
      // A title of no known family has every launched file read (`poolParts`): none is missed.
      if (at(title) === 'unclassified undefined') continue;
      expect(others.map(at), title).toEqual(others.map(() => at(title)));
    }
  });
});

describe('phrases left out beside developer relations (#881)', () => {
  it.each([
    ['relations manager', 'Developer Relations Manager'],
    ['senior developer', 'Senior Developer Relations Lead'],
    ['developer relations', 'Dev Relations Manager'],
  ])('%j leaves out %j', (words, title) => {
    const wanted = profile({ roles: [role({ title: 'Developer Relations', exclude: [words] })] });
    expect(filterJob(job(title), wanted).state).not.toBe('candidate');
    const other = profile({ roles: [role({ title: 'Developer Relations' })] });
    expect(filterJob(job(title), other).state).toBe('candidate');
  });

  it('ranks a title that names the role with those that do', () => {
    const wanted = profile({ roles: [role({ title: 'Developer Relations' })] });
    const found = filterJob(job('Developer Relations Specialist'), wanted);
    expect(found.state).toBe('candidate');
    expect(found.wordsOnly).toBeUndefined();
  });

  it('reads a grade after them', () => {
    const junior = profile({
      roles: [role({ title: 'Developer Relations', seniority: ['senior'] })],
    });
    expect(filterJob(job('Developer Relations I'), junior).reasons).toEqual(['seniority']);
  });
});

describe('an entry level beside data entry (#881)', () => {
  const at = (title: string, seniority: FilterRole['seniority'], asked = 'Data Entry Clerk') =>
    filterJob(job(title), profile({ roles: [role({ title: asked, seniority })] }));

  it('reads the level, and none in the work’s own name', () => {
    expect(at('Entry Level Data Entry Clerk', ['senior']).reasons).toEqual(['seniority']);
    expect(at('Data Entry Clerk (Entry-Level)', ['senior']).reasons).toEqual(['seniority']);
    expect(at('Entry Level Data Entry Clerk', ['junior']).state).toBe('candidate');
    expect(at('Data Entry Clerk', ['senior']).state).toBe('candidate');
    const manager = 'Entry Level Data Entry Manager';
    expect(at(manager, ['manager'], 'Data Entry Manager').reasons).toEqual(['seniority']);
    expect(at('Data Entry Manager', ['manager'], 'Data Entry Manager').state).toBe('candidate');
  });
});

describe('a level with a plus sign (#792)', () => {
  const at = (title: string, seniority: FilterRole['seniority'], asked = 'Software Engineer') =>
    filterJob(job(title), profile({ roles: [role({ title: asked, seniority })] }));

  it.each(['Staff+ Software Engineer, Observability', 'Senior/Staff+ Software Engineer'])(
    'reads the level in %j',
    (title) => {
      expect(at(title, ['junior']).reasons).toEqual(['seniority']);
      expect(at(title, ['senior']).state).toBe('candidate');
    },
  );

  it.each(['Senior+ Software Engineer', 'Software Engineer II+'])(
    'reads no level in %j, which means more than its word',
    (title) => {
      expect(at(title, ['principal']).state).toBe('candidate');
      expect(at(title, ['senior']).state).toBe('candidate');
    },
  );

  it('hides it for a person who excludes the word', () => {
    const p = profile({ roles: [], search: search({ excludeKeywords: ['staff'] }) });
    expect(filterJob(job('Staff+ Software Engineer'), p).state).toBe('not_relevant');
  });

  it('finds "Staff" jobs for a role saved with the plus sign', () => {
    expect(at('Staff Software Engineer', [], 'Staff+ Software Engineer').state).toBe('candidate');
  });

  it('leaves the plus signs of other words', () => {
    expect(tokens('C++ and R+ Engineer')).toEqual(['c++', 'and', 'r+', 'engineer']);
  });
});

describe('a remote place beside the workplace (#784)', () => {
  const HOME = [{ country: 'US' }];
  it.each([
    ['hybrid', ['San Francisco, CA', 'Remote (US)'], ['remote'], true],
    ['onsite', ['New York, NY', 'U.S. Remote'], ['remote'], true],
    ['hybrid', ['San Francisco, CA', 'Remote'], ['remote'], true],
    ['hybrid', ['San Francisco, CA', 'Remote (US)'], ['hybrid'], true],
    ['hybrid', ['San Francisco, CA', 'Remote (US)'], ['onsite'], false],
    ['hybrid', ['San Francisco, CA', 'Remote (Canada)'], ['remote'], false],
    ['hybrid', ['San Francisco, CA'], ['remote'], false],
    ['hybrid', ['Austin, TX', 'Work from home (US)'], ['remote'], true],
    ['hybrid', ['Hybrid Remote, Austin, TX'], ['remote'], false],
    ['onsite', ['Austin, TX (Non-remote)'], ['remote'], false],
    ['onsite', ['Anywhere, USA'], ['remote'], false],
    ['hybrid', ['Remote (US); Toronto, Canada'], ['remote'], true],
    ['hybrid', ['Remote (Canada); Austin, TX'], ['remote'], false],
    ['hybrid', ['San Francisco (Hybrid); Remote (US)'], ['remote'], true],
  ] as const)('typed %s at %j, for %j: kept %s', (workplace, places, wanted, kept) => {
    const found = job('Engineer', { workplace, locations: places.map((text) => ({ text })) });
    const p = profile({ roles: [], search: search({ workplace: [...wanted], locations: HOME }) });
    expect(filterJob(found, p).state).toBe(kept ? 'candidate' : 'not_relevant');
  });
});

describe('the countries a job is open to remotely (#784)', () => {
  const at = (remoteCountries: string[]) =>
    job('Backend Engineer', {
      workplace: 'hybrid',
      locations: [{ text: 'San Francisco', country: 'US' }],
      remoteCountries,
    });
  const wants = (own: string | undefined, shared: string | undefined) =>
    profile({
      roles: [
        role({ title: 'Backend Engineer', ...(own ? { locations: [{ country: own }] } : {}) }),
      ],
      search: search({ workplace: ['remote'], locations: shared ? [{ country: shared }] : [] }),
    });

  it('counts them, though no place says remote', () => {
    expect(verdict(at(['US']), wants(undefined, 'US'))).toBe('candidate title_match');
    expect(verdict(at(['CA']), wants(undefined, 'US'))).toBe('not_relevant workplace');
  });

  it('asks it of the role the job matches, not of another role', () => {
    const p = profile({
      roles: [
        role({ title: 'Backend Engineer', locations: [{ country: 'US' }] }),
        role({ roleId: 'r2', title: 'Data Analyst', locations: [{ country: 'CA' }] }),
      ],
      search: search({ workplace: ['remote'] }),
    });
    expect(verdict(at(['CA']), p)).toBe('not_relevant workplace');
    expect(verdict(at(['US']), p)).toBe('candidate title_match');
  });

  it('reads a role’s own places before the settings’', () => {
    expect(verdict(at(['CA', 'US']), wants('CA', 'US'))).not.toContain('workplace');
    expect(verdict(at(['CA']), wants('US', undefined))).toBe('not_relevant workplace');
    expect(verdict(at(['CA']), wants(undefined, undefined))).toBe('candidate title_match');
  });
});

describe('the job type a title says (#780)', () => {
  it.each([
    ['Engineer, PRN', undefined, 'full_time', false],
    ['Engineer (Per Diem)', undefined, 'part_time', true],
    ['Per Diem Engineer', undefined, 'contract', true],
    ['Engineer, PRN', undefined, 'internship', false],
    ['Engineer, Full Time or PRN', undefined, 'full_time', true],
    ['Part-Time Engineer', undefined, 'full_time', false],
    ['Engineering Intern', 'full_time', 'internship', true],
    ['Engineering Intern', 'full_time', 'full_time', true],
    ['Engineering Intern', 'full_time', 'contract', false],
    ['Engineer, Full-Time or Part-Time', 'full_time', 'part_time', true],
    ['Engineer, Intern Program Manager', 'full_time', 'internship', false],
    ['Engineer, Internal Tools', 'full_time', 'internship', false],
    ['Engineer, Internships', undefined, 'full_time', true],
    ['Contract Engineer', undefined, 'full_time', true],
    ['Engineering Intern (Part-Time)', undefined, 'internship', true],
    ['Temporary Full-Time Engineer', undefined, 'temporary', true],
    ['Engineer (Full-Time Contract)', undefined, 'contract', true],
    ['Engineer (Contract)', 'full_time', 'contract', true],
    ['Contract Specialist, Engineer', 'full_time', 'contract', false],
    ['Engineer, Internship Recruitment', 'full_time', 'internship', false],
    ['Engineer Intern - Recruiting', 'full_time', 'internship', true],
    ['Director, Part-Time MBA Program', undefined, 'full_time', true],
    ['Part-Time Behavior Technician', undefined, 'full_time', false],
    ['Senior Full Stack Engineer - Full or Part Time', undefined, 'full_time', true],
    ['Engineer (Full/Part-Time)', undefined, 'full_time', true],
    ['Engineer, Full- & Part-Time', undefined, 'part_time', true],
    ['Engineer, Part or Full Time', undefined, 'part_time', true],
    ['Engineer', undefined, 'part_time', true],
  ] as const)('"%s" typed %s, for %s: kept %s', (title, employmentType, wanted, kept) => {
    const found = job(title, employmentType ? { employmentType } : {});
    const p = profile({ roles: [], search: search({ employmentTypes: [wanted] }) });
    expect(filterJob(found, p).state).toBe(kept ? 'candidate' : 'not_relevant');
  });
});

describe('a yearly pay too low to be one (#777)', () => {
  const salary = (max: number, period: 'year' | 'hour' = 'year') => ({
    max,
    currency: 'USD',
    period,
  });
  const p = profile({
    search: search({ minSalary: { amount: 100_000, currency: 'USD', period: 'year' } }),
  });

  it.each([330, 25])('keeps a job that states %s a year', (max) => {
    expect(verdict(job('Backend Engineer', { salary: salary(max) }), p)).toBe(
      'candidate title_match',
    );
  });

  it('still hides one that states a low pay', () => {
    for (const low of [salary(4_300), salary(25, 'hour')])
      expect(verdict(job('Backend Engineer', { salary: low }), p)).toBe(
        'not_relevant salary_below',
      );
  });
});

describe('payMeets (#619)', () => {
  const min = { amount: 150_000, currency: 'USD', period: 'year' };
  it.each([
    [{ min: 120_000, max: 160_000, currency: 'USD', period: 'year' }, true],
    [{ min: 80, currency: 'USD', period: 'hour' }, true],
    [{ max: 100_000, currency: 'USD', period: 'year' }, false],
    [{ max: 200_000, currency: 'EUR', period: 'year' }, undefined],
    [undefined, undefined],
  ])('%j → %s', (salary, expected) => {
    expect(payMeets({ salary }, min)).toBe(expected);
  });
});

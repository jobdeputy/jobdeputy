import { describe, expect, it } from 'vitest';
import { cleanTitle } from '../src/classify/clean.js';

const JOINS = new Map([['front end', 'frontend']]);
const clean = (title: string, options = {}) => cleanTitle(title, { joins: JOINS, ...options });
const role = (title: string, options = {}) =>
  clean(title, options)
    .parts.map((part) => part.join(' '))
    .join(' | ');

describe('cleaning a job title (#376, step 1)', () => {
  it('keeps the words that name the role, part by part', () => {
    expect(role('Senior Software Engineer (Backend) - Payments')).toBe(
      'software engineer | payment | backend',
    );
    expect(clean('Software Engineer').words).toEqual(['software', 'engineer']);
  });

  it('drops the job’s own places, a region and the employer’s name', () => {
    const locations = [{ text: 'London, UK', city: 'London', country: 'GB' }];
    expect(role('Software Engineer - London', { locations })).toBe('software engineer');
    expect(role('Software Engineer, Payments (London, UK)', { locations })).toBe(
      'software engineer | payment',
    );
    expect(role('Account Executive in London', { locations })).toBe('account executive');
    expect(role('VP of Sales, EMEA')).toBe('sale vice president');
    expect(role('Software Engineer at Acme', { employer: 'Acme' })).toBe('software engineer');
    expect(role('Acme - Software Engineer', { employer: 'Acme' })).toBe('software engineer');
    expect(role('Software Engineer at Acme', { employer: 'Acme, Inc.' })).toBe('software engineer');
    expect(role('Software Engineer at Acme Corp', { employer: 'Acme Corp' })).toBe(
      'software engineer',
    );
    // A short code that starts the title names the role, not the job's state.
    const pittsburgh = { locations: [{ city: 'Pittsburgh', region: 'PA' }] };
    // Alone the letters are the role; before another part they are the job's state.
    expect(role('PA', pittsburgh)).toBe('pa');
    expect(role('PA - Pharmacist - Night Shift', pittsburgh)).toBe('pharmacist | night shift');
    expect(role('PA - Director, Human Resources', pittsburgh)).toBe('human resource director');
    // Not when the code went as a region: the role is the first part again.
    expect(clean('US - Recruiter - Product', { locations: [{ country: 'US' }] })).toEqual({
      words: ['recruiter', 'product'],
      parts: [['recruiter'], ['product']],
    });
    expect(role('Software Engineer - PA', pittsburgh)).toBe('software engineer');
    // The role's own letters stay beside a place of several words.
    expect(
      role('Surgical PA', { locations: [{ text: 'Pittsburgh, PA, United States', region: 'PA' }] }),
    ).toBe('surgical pa');
    // After the city without a comma.
    expect(
      role('Store Manager Pittsburgh PA', {
        locations: [{ text: 'Pittsburgh, PA', city: 'Pittsburgh', region: 'PA' }],
      }),
    ).toBe('store manager');
    // The employer's words are the role's own when they are not set apart.
    expect(role('Head of Software', { employer: 'Software AG' })).toBe('software head');
    expect(role('Director of Public Health', { employer: 'SA Health' })).toBe(
      'public health director',
    );
    expect(role('Sous Chef', { employer: 'Private Chef Co' })).toBe('sous chef');
    // A place name that is the role's own word stays: a "Mobile Developer" in Mobile.
    expect(role('Mobile Developer', { locations: [{ city: 'Mobile' }] })).toBe('mobile developer');
    // A two-letter code is a place only when it stands alone.
    expect(role('IT Technician (IT)', { locations: [{ country: 'IT' }] })).toBe('it technician');
  });

  it('asks a country pack whether a part is a place', () => {
    const isPlace = (text: string) => text === 'Bengaluru';
    expect(role('Data Analyst - Bengaluru', { isPlace })).toBe('data analyst');
  });

  it('drops requisition numbers, years and gender notes', () => {
    expect(role('Tech Lead | R-102934')).toBe('tech lead');
    expect(role('Nurse (Req ID: 8841)')).toBe('nurse');
    expect(role('Software Engineer #4411')).toBe('software engineer');
    expect(role('Graduate Analyst 2027')).toBe('analyst');
    expect(role('Softwareentwickler (m/w/d)')).toBe('softwareentwickler');
    expect(role('Softwareentwickler (m/w/divers)')).toBe('softwareentwickler');
    expect(role('Software Engineer (m/w/d/x)')).toBe('software engineer');
    expect(role('Software Engineer (f/m/div)')).toBe('software engineer');
    expect(role('Software Engineer m/w - Berlin')).toBe('software engineer | berlin');
    expect(role('Engineer (remote, m/f)')).toBe('engineer');
    expect(role('Sales Manager m/f Germany')).toBe('sale manager germany');
    expect(role('Senior F/W Development Engineer')).toBe('f w development engineer');
    expect(role('Cashier $15/hr')).toBe('cashier');
    expect(role('Cook - $18 per hour')).toBe('cook');
    // Money is no step and no part of the role.
    expect(clean('Registered Nurse - $5,000 Sign-On Bonus')).toEqual({
      words: ['registered', 'nurse', 'sign', 'bonus'],
      parts: [
        ['registered', 'nurse'],
        ['sign', 'bonus'],
      ],
    });
    // The letters of a role are no gender note.
    expect(role('F/X Artist')).toBe('f x artist');
    expect(role('Nurse 12345BR')).toBe('nurse');
    expect(role('Developer f/m/x - all genders')).toBe('developer');
    // Numbers that belong to the role stay.
    expect(role('Dynamics 365 Consultant')).toBe('dynamics 365 consultant');
    expect(role('911 Dispatcher')).toBe('911 dispatcher');
  });

  it('reads the workplace from the title', () => {
    expect(clean('Software Engineer (Remote - US)')).toMatchObject({
      words: ['software', 'engineer'],
      workplace: 'remote',
    });
    expect(clean('Hybrid Account Manager').workplace).toBe('hybrid');
    expect(clean('Hybrid Systems Engineer')).toMatchObject({
      words: ['system', 'engineer'],
      workplace: 'hybrid',
    });
    // A hybrid cloud is no workplace.
    expect(clean('Hybrid Cloud Architect')).toEqual({
      words: ['hybrid', 'cloud', 'architect'],
      parts: [['hybrid', 'cloud', 'architect']],
    });
    expect(clean('On-Site Property Manager')).toMatchObject({
      words: ['property', 'manager'],
      workplace: 'onsite',
    });
    expect(clean('Work From Home Customer Service Agent').workplace).toBe('remote');
    // A remote sensing scientist is not a remote job.
    expect(clean('Remote Sensing Scientist')).toEqual({
      words: ['remote', 'sensing', 'scientist'],
      parts: [['remote', 'sensing', 'scientist']],
    });
  });

  it('reads the job type from the title', () => {
    expect(clean('Data Entry Clerk - Part-Time')).toMatchObject({
      words: ['data', 'entry', 'clerk'],
      employmentType: 'part_time',
    });
    expect(clean('Contract Software Engineer')).toMatchObject({
      words: ['software', 'engineer'],
      employmentType: 'contract',
    });
    expect(clean('Software Engineer (6 month contract)').employmentType).toBe('contract');
    expect(clean('Temporary Warehouse Operative').employmentType).toBe('temporary');
    expect(clean('Permanent Night Nurse').employmentType).toBe('full_time');
    // "Contract" before these is the role.
    expect(clean('Contract Manager')).toEqual({
      words: ['contract', 'manager'],
      parts: [['contract', 'manager']],
    });
    expect(clean('Senior Contracts Administrator').employmentType).toBeUndefined();
    // Who runs the interns' programme is no intern.
    expect(clean('Director, Internship Programs')).toEqual({
      words: ['internship', 'program', 'director'],
      parts: [['internship', 'program', 'director']],
      level: 'director',
    });
    expect(clean('Intern Program Coordinator').employmentType).toBeUndefined();
    expect(clean('Apprenticeship Program Manager')).toEqual({
      words: ['apprenticeship', 'program', 'manager'],
      parts: [['apprenticeship', 'program', 'manager']],
    });
    expect(clean('Trainee Program Manager').level).toBeUndefined();
    expect(clean('Director of Apprentice Programs').level).toBe('director');
    expect(clean('Trainee Manager').level).toBe('intern');
    expect(clean('Trainee Recruiter')).toMatchObject({ words: ['recruiter'], level: 'intern' });
    // A trainee or an intern is one, whatever role they train for.
    expect(clean('Store Manager Trainee')).toMatchObject({
      words: ['store', 'manager'],
      level: 'intern',
    });
    expect(clean('Marketing Manager Intern')).toMatchObject({
      level: 'intern',
      employmentType: 'internship',
    });
  });

  it('reads the level from the words around the role', () => {
    const level = (title: string) => clean(title).level;
    expect(level('Software Engineer')).toBeUndefined();
    expect(level('Software Engineering Intern - Summer 2027')).toBe('intern');
    expect(level('Apprentice Electrician')).toBe('intern');
    expect(level('Junior Developer')).toBe('junior');
    expect(level('Entry-Level Analyst')).toBe('junior');
    expect(level('Associate Software Engineer')).toBe('junior');
    expect(level('Mid-Level Designer')).toBe('mid');
    expect(level('Sr. Software Engineer')).toBe('senior');
    expect(level('Lead Software Engineer')).toBe('lead');
    expect(level('Tech Lead')).toBe('lead');
    expect(level('Team Leader')).toBe('lead');
    expect(level('Principal Engineer')).toBe('principal');
    expect(level('Software Engineer, Principal')).toBe('principal');
    expect(level('Engineering Manager')).toBe('manager');
    expect(level('Senior Engineering Manager')).toBe('manager');
    expect(level('Manager, Software Engineering')).toBe('manager');
    expect(level('Director of Engineering')).toBe('director');
    expect(level('Head of Data')).toBe('director');
    expect(level('VP of Sales')).toBe('executive');
    expect(level('Chief Technology Officer')).toBe('executive');
    expect(level('CTO')).toBe('executive');
    expect(level('CFO and Co-Founder')).toBe('executive');
    expect(level('Chief of Staff')).toBe('executive');
  });

  it('does not make an executive of a job that serves or mentions one', () => {
    const level = (title: string) => clean(title).level;
    expect(level('Executive Assistant to the CEO')).toBeUndefined();
    expect(level('Assistant to the President')).toBeUndefined();
    // Conversion rate optimisation, and a ship's or a plant's chief engineer.
    expect(level('CRO Specialist')).toBeUndefined();
    expect(level('Chief Engineer')).toBeUndefined();
    // Nor a manager or a director of who assists one.
    expect(level('Assistant to the General Manager')).toBeUndefined();
    expect(level('Executive Assistant to the Managing Director')).toBeUndefined();
    expect(level('PA to Director')).toBeUndefined();
    expect(level('Executive Assistant, CEO')).toBeUndefined();
    expect(level('Executive Assistant (CEO)')).toBeUndefined();
    expect(level('Assistant - Director of Nursing')).toBeUndefined();
    expect(level('Security - Engineering Manager')).toBe('manager');
    // Only who assists: an advisor's or a professor's later part is read.
    expect(level('Financial Advisor - Branch Manager')).toBe('manager');
    expect(level('Assistant Professor, Department Head')).toBe('director');
    expect(level('Executive Assistant to the CEO, CFO')).toBeUndefined();
    expect(role('Executive Assistant to CEO')).toBe('ceo executive assistant');
    expect(role('Procure to Pay Analyst')).toBe('procure pay analyst');
    // A lead of the team that finds leads.
    expect(level('Lead Generation Lead')).toBe('lead');
    expect(level('Lead Generation Specialist')).toBeUndefined();
    expect(level('Assistant Manager')).toBe('manager');
    expect(level('Office Manager')).toBe('manager');
  });

  it('reads the level before the table joins two words into one', () => {
    const joins = new Map([['team leader', 'teamleader']]);
    expect(cleanTitle('Team Leader', { joins })).toEqual({
      words: ['teamleader'],
      parts: [['teamleader']],
      level: 'lead',
    });
    expect(cleanTitle('Sales Team Leader', { joins }).level).toBe('lead');
  });

  it('does not take a role’s own word for a level', () => {
    const level = (title: string) => clean(title).level;
    // A product manager manages no people: the other words say the level.
    expect(level('Product Manager')).toBeUndefined();
    expect(level('Senior Product Manager')).toBe('senior');
    expect(level('Associate Product Manager')).toBe('junior');
    expect(level('Customer Success Manager')).toBeUndefined();
    expect(clean('Data Entry Clerk')).toEqual({
      words: ['data', 'entry', 'clerk'],
      parts: [['data', 'entry', 'clerk']],
    });
    expect(clean('Senior Living Advisor').level).toBeUndefined();
    expect(clean('Senior Home Care Aide').level).toBeUndefined();
    // "Senior" before a general word is still the level.
    expect(clean('Senior Service Technician')).toMatchObject({
      words: ['service', 'technician'],
      level: 'senior',
    });
    expect(level('Senior Community Manager')).toBe('senior');
    expect(level('Senior Housing Officer')).toBe('senior');
    // Words that are a level elsewhere and the role's own here.
    expect(clean('Mid-Market Account Executive')).toEqual({
      words: ['account', 'executive'],
      parts: [['account', 'executive']],
    });
    expect(clean('Junior High Math Teacher').level).toBeUndefined();
    expect(clean('Graduate Admissions Counselor').level).toBeUndefined();
    expect(level('Graduate Software Engineer')).toBe('junior');
    expect(clean('Lead Generation Specialist').level).toBeUndefined();
    expect(clean('Sales Associate')).toEqual({
      words: ['sale', 'associate'],
      parts: [['sale', 'associate']],
    });
    expect(level('Associate Director')).toBe('director');
    expect(level('Art Director')).toBeUndefined();
    expect(level('Head Chef')).toBeUndefined();
    expect(level('School Principal')).toBeUndefined();
    // A school's principal first, and the role of a title that is an engineer's after it.
    expect(clean('Principal - Elementary School')).toEqual({
      words: ['principal', 'elementary', 'school'],
      parts: [['principal'], ['elementary', 'school']],
    });
    expect(clean('Principal, Software Engineering')).toMatchObject({
      words: ['software', 'engineer'],
      level: 'principal',
    });
    expect(level('Principal Investigator')).toBeUndefined();
    // A title that is nothing but such a word is the role.
    expect(clean('Principal')).toEqual({ words: ['principal'], parts: [['principal']] });
  });

  it('keeps the sector’s grade beside the level', () => {
    expect(clean('Software Engineer II')).toMatchObject({
      words: ['software', 'engineer'],
      level: 'mid',
      grade: 'II',
    });
    expect(clean('Technician 1')).toMatchObject({ level: 'junior', grade: '1' });
    // A range, as written; the level of its lower step.
    expect(clean('Software Engineer I/II')).toEqual({
      words: ['software', 'engineer'],
      parts: [['software', 'engineer']],
      level: 'junior',
      grade: 'I/II',
    });
    // A step that stands alone after the role.
    expect(clean('Software Engineer - II')).toMatchObject({
      words: ['software', 'engineer'],
      grade: 'II',
    });
    expect(clean('Software Engineer (III)')).toMatchObject({ level: 'senior', grade: 'III' });
    // A range after a grade word, as it is written.
    expect(clean('Band 5/6 Occupational Therapist')).toEqual({
      words: ['occupational', 'therapist'],
      parts: [['occupational', 'therapist']],
      grade: 'Band 5/6',
    });
    expect(clean('Help Desk Technician Tier 1/2/3')).toMatchObject({ grade: 'Tier 1/2/3' });
    expect(clean('Help Desk Technician Tier 1/2/3').level).toBeUndefined();
    expect(clean('Occupational Therapist (Band 5/6)')).toEqual({
      words: ['occupational', 'therapist'],
      parts: [['occupational', 'therapist']],
      grade: 'Band 5/6',
    });
    // Not what merely follows the grade.
    expect(clean('Teaching Assistant Level 3 30 hours').grade).toBe('Level 3');
    expect(clean('Level 3 I&E Technician').grade).toBe('Level 3');
    expect(clean('Level 3 I&E Technician').words).toContain('e');
    // Wherever the role stands.
    expect(clean('Security - Software Engineer II')).toMatchObject({
      parts: [['security'], ['software', 'engineer']],
      level: 'mid',
      grade: 'II',
    });
    expect(clean('Engineer - Software II')).toMatchObject({
      words: ['software', 'engineer'],
      grade: 'II',
    });
    expect(clean('Security - Software Engineer 2')).toMatchObject({ level: 'mid', grade: '2' });
    // After a long first part only when the tables know the words before it.
    const known = {
      isTitle: (words: readonly string[]) => words.join(' ') === 'software engineer',
    };
    expect(clean('Acme Cloud - Software Engineer 2', known)).toMatchObject({
      level: 'mid',
      grade: '2',
    });
    expect(clean('Software Engineer - Python 3', known)).toEqual({
      words: ['software', 'engineer', 'python'],
      parts: [['software', 'engineer'], ['python']],
    });
    // A number after a later part's words counts a tool or a site.
    for (const title of [
      'Software Engineer - Python 3',
      'Firefighter - Station 4',
      'Teacher - Title I',
      'Registered Nurse - ICU 2',
      'IV / PICC Nurse',
    ]) {
      expect(clean(title).grade, title).toBeUndefined();
      expect(clean(title).level, title).toBeUndefined();
    }
    // A number that counts something else is no step.
    for (const title of [
      'Forklift Driver - Shift 2',
      'Registered Nurse (Shift 3)',
      'Elementary Teacher (Grades 3-5)',
      'Software Engineer - Team 4',
      'Head of Year 5',
    ]) {
      expect(clean(title).grade, title).toBeUndefined();
    }
    expect(clean('Forklift Driver - Shift 2').level).toBeUndefined();
    // A word every object has a property for is a word like any other.
    expect(clean('Road Constructor')).toEqual({
      words: ['road', 'constructor'],
      parts: [['road', 'constructor']],
    });
    expect(clean('Engineer IV')).toMatchObject({ level: 'senior', grade: 'IV' });
    // A word says more than a number.
    expect(clean('Senior Engineer I')).toMatchObject({ level: 'senior', grade: 'I' });
    // Ladders of one employer or sector: the grade, and no guess at the level.
    expect(clean('Software Engineer L5')).toEqual({
      words: ['software', 'engineer'],
      parts: [['software', 'engineer']],
      grade: 'L5',
    });
    expect(clean('Band 6 Staff Nurse')).toMatchObject({
      words: ['staff', 'nurse'],
      grade: 'Band 6',
    });
    expect(clean('Level 2 Support Engineer').grade).toBe('Level 2');
  });

  it('puts the role’s name last when a bare role comes first', () => {
    expect(role('Manager, Software Engineering')).toBe('software engineer manager');
    expect(role('Engineer (Software)')).toBe('software engineer');
    expect(role('Analyst - Data Science')).toBe('data science analyst');
    // Not when the first part already names a role.
    expect(role('Software Engineer, Backend')).toBe('software engineer | backend');
    // "Engineering" alone is the department, not the bare role "Engineer".
    expect(role('Engineering - Data Analyst')).toBe('data analyst');
    expect(role('Technical Sourcer - Engineering')).toBe('technical sourcer');
    expect(role('Engineering | Software Engineer')).toBe('software engineer');
    expect(role('Engineering')).toBe('engineer');
    expect(role('Engineering - Director')).toBe('engineer director');
    expect(role('Engineering - Executive Assistant')).toBe('executive assistant');
    // A role of one word stays beside it, for the tables to say if the two are one title.
    expect(clean('Engineering - Architect').parts).toEqual([['engineer'], ['architect']]);
    expect(clean('Engineering - Security')).toMatchObject({ parts: [['security']], team: true });
    // The role first is no team's name.
    expect(clean('Recruiter - Engineering').team).toBeUndefined();
    // Very many places cost nothing either.
    const many = performance.now();
    clean('PA - Nurse', { locations: [{ text: 'PA,'.repeat(20_000) }] });
    expect(performance.now() - many).toBeLessThan(500);
    // Spaces do not count towards what is read of a title.
    expect(role(`${' '.repeat(400)}Software Engineer`)).toBe('software engineer');
    // A long run of spaces or dots costs nothing.
    const started = performance.now();
    clean(`Engineer${' '.repeat(50_000)}req${'.'.repeat(50_000)}`);
    expect(performance.now() - started).toBeLessThan(500);
    // Not a team or a place: the department says nothing of the job.
    expect(clean('Engineering - Payments').parts).toEqual([['payment']]);
    // A department of several words and who heads it, in either order.
    expect(role('Software Engineering - Director')).toBe(role('Director, Software Engineering'));
    expect(clean('Engineering: Senior Manager')).toMatchObject({
      words: ['engineer', 'manager'],
      level: 'manager',
    });
    // Who heads the department keeps it.
    expect(role('Director, Engineering')).toBe('engineer director');
    expect(clean('Senior Manager, Engineering')).toMatchObject({
      words: ['engineer', 'manager'],
      level: 'manager',
    });
    expect(role('VP, Engineering')).toBe('engineer vice president');
    expect(clean('Lead, Engineering')).toMatchObject({ words: ['engineer'], level: 'lead' });
    expect(clean('Associate, Software Engineering')).toMatchObject({
      words: ['software', 'engineer'],
      level: 'junior',
    });
  });

  it('gives no words for a title that has none', () => {
    expect(clean('')).toEqual({ words: [], parts: [] });
    expect(clean(' - (Remote) ')).toEqual({
      words: ['remote'],
      parts: [['remote']],
      workplace: 'remote',
    });
  });
});

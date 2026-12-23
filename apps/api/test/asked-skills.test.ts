import { describe, expect, it } from 'vitest';
import { ANY_CLEARANCE, askedSkills } from '../src/asked-skills.js';

describe('askedSkills (#909)', () => {
  it.each([
    ['python developer', ['Python'], 'developer'],
    ['Senior Python developer', ['Python'], 'Senior developer'],
    ['python and aws engineer', ['Python', 'AWS'], 'engineer'],
    ['data engineer, snowflake/dbt', ['Snowflake', 'dbt'], 'data engineer'],
    ['react native developer', ['React Native'], 'developer'],
    ['c++ engineer', ['C++'], 'engineer'],
    ['.net developer', ['.NET'], 'developer'],
    ['node.js developer', ['Node.js'], 'developer'],
    ['scikit-learn', ['scikit-learn'], ''],
    ['go developer', ['Go'], 'developer'],
    ['terraform', ['Terraform'], ''],
    ['python jobs', ['Python'], ''],
    ['jobs in python', ['Python'], ''],
    ['jobs with python and sql', ['Python', 'SQL'], ''],
    ['developer with python experience', ['Python'], 'developer'],
    ['react js developer', ['React'], 'developer'],
    ['react and node developer', ['React', 'Node.js'], 'developer'],
    ['full stack developer react node', ['React', 'Node.js'], 'full stack developer'],
    ['node engineer', ['Node.js'], 'engineer'],
    ['ts/sci', ['TS/SCI'], ''],
    ['TS/SCI cleared software engineer', ['TS/SCI'], 'software engineer'],
    ['software engineer with TS/SCI clearance', ['TS/SCI'], 'software engineer'],
    ['software engineer top secret', ['Top Secret'], 'software engineer'],
    ['active secret clearance python developer', ['Secret', 'Python'], 'developer'],
    ['security clearance software engineer', [ANY_CLEARANCE], 'software engineer'],
    ['software engineer, security clearance required', [ANY_CLEARANCE], 'software engineer'],
    ['cleared data engineer', [ANY_CLEARANCE], 'data engineer'],
    ['clearance jobs', [ANY_CLEARANCE], ''],
    ['clearance required jobs', [ANY_CLEARANCE], ''],
    ['ts/sci required software engineer', ['TS/SCI'], 'software engineer'],
    ['software engineer, python required', ['Python'], 'software engineer'],
    ['security clearance required software engineer', [ANY_CLEARANCE], 'software engineer'],
    ['ts/sci clearance required software engineer', ['TS/SCI'], 'software engineer'],
    ['DoD secret clearance software engineer', ['Secret'], 'software engineer'],
    ['active DoD top secret clearance software engineer', ['Top Secret'], 'software engineer'],
    ['dod secret software engineer', ['Secret'], 'software engineer'],
    ['dod top secret software engineer', ['Top Secret'], 'software engineer'],
    ['angular.js developer', ['Angular'], 'developer'],
    ['python developer with python experience', ['Python'], 'developer'],
    ['developer with experience in python', ['Python'], 'developer'],
    ['python skills and experience', ['Python'], ''],
    ['experience with python', ['Python'], ''],
    ['python experience designer', ['Python'], 'experience designer'],
    ['asp.net core developer', ['.NET'], 'developer'],
    ['.net core developer', ['.NET'], 'developer'],
    ['python vacancies', ['Python'], ''],
    ['node js developer', ['Node.js'], 'developer'],
    ['python developer at Snowflake', ['Python'], 'developer at Snowflake'],
    ['python jobs at Stripe', ['Python'], 'at Stripe'],
  ])('reads "%s"', (query, skills, rest) => {
    const asked = askedSkills(query);
    expect([...(asked?.skills ?? [])].sort()).toEqual([...skills].sort());
    expect(asked?.rest).toBe(rest);
  });

  it.each([
    'software engineer',
    'machine learning engineer',
    'ios developer',
    'salesforce admin',
    'go to market manager',
    'php or python developer',
    'pythonista',
    'network node',
    'customs clearance specialist',
    'customs clearance jobs',
    'software engineer no clearance',
    'developer security clearance not required',
    'engineer no TS/SCI',
    'engineer not cleared for top secret',
    'software engineer no security clearance required',
    'engineer at Databricks',
    'javascripting',
  ])('names no skill in "%s"', (query) => {
    expect(askedSkills(query)).toBeUndefined();
  });
});

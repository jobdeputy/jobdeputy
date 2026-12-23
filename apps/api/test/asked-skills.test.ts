import { describe, expect, it } from 'vitest';
import { askedSkills } from '../src/asked-skills.js';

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
    'engineer at Databricks',
    'javascripting',
  ])('names no skill in "%s"', (query) => {
    expect(askedSkills(query)).toBeUndefined();
  });
});

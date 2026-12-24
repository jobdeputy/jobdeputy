import { describe, expect, it } from 'vitest';
import { placesRespelled, respelled } from '../src/respell.js';

describe('respelled (#902)', () => {
  it.each([
    ['sofware engineer', 'software engineer'],
    ['Software Enginer', 'Software engineer'],
    ['sofware enginer', 'software engineer'],
    ['data anlyst', 'data analyst'],
    ['pyhton developer', 'python developer'],
    ['softwaree engineer', 'software engineer'],
    ['softwere enginers', 'software engineers'],
    ['remote prodcut manager in Seattle', 'remote product manager in Seattle'],
  ])('reads "%s" as "%s"', (typed, right) => {
    expect(respelled(typed)).toBe(right);
  });

  it.each([
    'software engineers',
    'business analysis',
    'sensor engineer',
    'active directory',
    'robotic systems',
    'stripe',
    'strpe',
    'data',
    'softwear',
  ])('leaves "%s" as it is', (typed) => {
    expect(respelled(typed)).toBeUndefined();
  });
});

describe('placesRespelled (#1033)', () => {
  it.each([
    ['software engineer in san fransisco', 'software engineer in San Francisco'],
    ['san fransico java', 'San Francisco java'],
    ['java in san fransisco, ca', 'java in San Francisco, ca'],
    ['java (seatle)', 'java (Seattle)'],
    ['java in seatle/austin', 'java in Seattle/austin'],
    ['java in austin / seatle', 'java in austin/Seattle'],
    ['java in sanfrancisco', 'java in San Francisco'],
    ['losangeles java', 'Los Angeles java'],
    ['java in new yrok', 'java in New York'],
    ['java in Seatle', 'java in Seattle'],
    ['java in chigaco', 'java in Chicago'],
    ['java in philidelphia', 'java in Philadelphia'],
    ['java in bostan or seatle', 'java in Boston or Seattle'],
    ['java in banglore', 'java in Bangalore'],
    ['java in hydrabad', 'java in Hyderabad'],
    ['developer in londen', 'developer in London'],
  ])('reads "%s" as "%s"', (typed, right) => {
    expect(placesRespelled(typed)).toBe(right);
  });

  it.each([
    'java in Seattle',
    'java in New York',
    // Places, names and words of their own.
    'java in Bolton',
    'java in Newark',
    'British Columbia java',
    'editor at The New Yorker',
    'Delphi developer',
    'analyst taxes',
    'java in Kirkland',
    'java in Poland',
    'Virgin Media engineer',
    'java in Brookline',
    'java in Santiago',
    'nurse in Orland Park',
    'New Port Richey',
    // What is written around a place is no slip.
    'engineer (Miami or San Francisco)',
    'New Jersey: engineer',
    'software engineer',
    'server engineer',
    // One slip in a short name, no more, and never its first letter.
    'java in bastan',
    'java in Justin',
    'java',
    '',
    Array(17).fill('bostan').join(' '),
  ])('leaves "%s" as it is', (typed) => {
    expect(placesRespelled(typed)).toBeUndefined();
  });
});

describe('words written as one, and slips by name (#1054)', () => {
  it.each([
    ['softwareengineer', 'software engineer'],
    ['SoftwareEngineers in Austin', 'software engineers in Austin'],
    ['fullstackdeveloper', 'fullstack developer'],
    ['machinelearningengineer', 'machine learning engineer'],
    ['frontenddeveloper', 'frontend developer'],
    ['dataanalytics', 'data analytics'],
    ['businessoperations', 'business operations'],
    ['softwer engineer', 'software engineer'],
    ['phyton developers', 'python developers'],
    ['full stak developer', 'full stack developer'],
    ['engeneers', 'engineers'],
  ])('puts "%s" right', (typed, right) => {
    expect(respelled(typed)).toBe(right);
  });

  it.each([
    'webhook tester',
    'database administration',
    'datadog',
    'testing',
    'javascript',
    'backlog specialist',
    'superintendent',
    'stake holder',
    'frontier developer',
    // Endless ways to take it apart.
    `${'frontend'.repeat(24)}x`,
  ])('leaves "%s" as typed', (typed) => {
    expect(respelled(typed)).toBeUndefined();
  });
});

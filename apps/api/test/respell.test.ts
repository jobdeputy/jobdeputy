import { describe, expect, it } from 'vitest';
import { respelled } from '../src/respell.js';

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

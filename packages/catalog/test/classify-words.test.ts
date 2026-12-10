import { describe, expect, it } from 'vitest';
import { rawWords, titleKey, titleWords } from '../src/classify/words.js';

describe('the words of a title (#376)', () => {
  it('reads a title in lower case, without accents or punctuation', () => {
    expect(rawWords('Attaché, Chef’s  Assistant')).toEqual(['attache', 'chefs', 'assistant']);
    expect(rawWords('R&D Engineer')).toEqual(['r', 'and', 'd', 'engineer']);
  });

  it('keeps what names a technology', () => {
    expect(rawWords('C++ / C# and Node.js Developer (.NET)')).toEqual(
      expect.arrayContaining(['c++', 'c#', 'node.js', 'net']),
    );
  });

  it('writes short forms and British spellings one way', () => {
    expect(rawWords('Sr. Mgr, Eng.')).toEqual(['senior', 'manager', 'engineer']);
    expect(rawWords('VP Engineering')).toEqual(['vice', 'president', 'engineer']);
    expect(titleWords('Programme Organiser')).toEqual(titleWords('Program Organizer'));
  });

  it('is not fooled by a word that is also a property of every object', () => {
    expect(rawWords('Constructor toString valueOf')).toEqual([
      'constructor',
      'tostring',
      'valueof',
    ]);
  });

  it('drops filler words, makes plurals singular and puts the role’s name last', () => {
    expect(titleWords('Director of Engineering')).toEqual(['engineer', 'director']);
    expect(titleWords('Head of People Operations')).toEqual(['people', 'operation', 'head']);
    // Not every -ies is the plural of a -y.
    expect(titleWords('Securities Analyst')).toEqual(['securities', 'analyst']);
    expect(titleWords('Facilities Manager')).toEqual(['facility', 'manager']);
    expect(titleWords('Analysts and Testers for the Systems')).toEqual([
      'analyst',
      'tester',
      'system',
    ]);
    // Not every final s is a plural.
    expect(titleWords('Logistics Class Analysis on iOS')).toEqual([
      'logistics',
      'class',
      'analysis',
      'ios',
    ]);
    expect(titleWords('Of Counsel')).toEqual(['counsel']);
    // Whom a role serves comes first too; "to" alone names the work.
    expect(titleWords('Executive Assistant to the CEO')).toEqual(['ceo', 'executive', 'assistant']);
    expect(titleWords('Chief of Staff to the President')).toEqual(['president', 'staff', 'chief']);
    expect(titleWords('Procure to Pay Specialist')).toEqual(['procure', 'pay', 'specialist']);
  });

  it('joins two words the table also knows as one', () => {
    const joins = new Map([['front end', 'frontend']]);
    expect(titleWords('Front-End Developer', joins)).toEqual(['frontend', 'developer']);
    expect(titleWords('Front End Developer', joins)).toEqual(
      titleWords('Frontend Developer', joins),
    );
    expect(titleWords('End Front Developer', joins)).toEqual(['end', 'front', 'developer']);
  });

  it('reads a field pack’s own spellings as the words they stand for', () => {
    const spellings = new Map([['swe', ['software', 'engineer']]]);
    expect(titleKey(titleWords('SWE II', undefined, spellings))).toBe('software engineer ii');
  });
});

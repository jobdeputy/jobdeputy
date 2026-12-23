import { describe, expect, it } from 'vitest';
import {
  FIND_MAX_CHARS,
  type Found,
  recognise,
  replaced,
  withScheme,
} from '../src/components/jobs/find-input.ts';

const POSTING = `Senior Backend Engineer
Acme · Pune, India

About the role
Build the robots that sort parcels. Five years of TypeScript, some Rust.
Read more at https://acme.example.com/life`;
const LONG_LINE = 'We build the robots that sort parcels all over the world. '.repeat(6).trim();
const LINKEDIN = 'https://www.linkedin.com/jobs/view/4100000001/?trk=public_jobs';

const page = (link: string, list = false): Found => ({ kind: 'page', link, list });
const unsure: Found = { kind: 'unclear', why: 'unsure' };
const links: Found = { kind: 'unclear', why: 'links' };
const role: Found = { kind: 'role' };

describe('what is in the box, told apart by plain rules (#851)', () => {
  it.each<[string, string, Found]>([
    // One link: read, exactly as typed (the check of its address comes when it is sent).
    [
      'a careers page',
      'https://acme.example.com/careers',
      page('https://acme.example.com/careers'),
    ],
    ['a board without its scheme', 'boards.greenhouse.io/acme', page('boards.greenhouse.io/acme')],
    ['a Lever board', 'https://jobs.lever.co/acme', page('https://jobs.lever.co/acme')],
    ['an Ashby board', 'jobs.ashbyhq.com/acme', page('jobs.ashbyhq.com/acme')],
    [
      'one public posting',
      'https://boards.greenhouse.io/acme/jobs/4100001?gh_jid=4100001',
      page('https://boards.greenhouse.io/acme/jobs/4100001?gh_jid=4100001'),
    ],
    [
      'a Workday page (the API answers for it)',
      'nvidia.wd5.myworkdayjobs.com/en-US/Site',
      page('nvidia.wd5.myworkdayjobs.com/en-US/Site'),
    ],
    ['a bare domain', 'acme.com', page('acme.com')],
    ['a bare domain in capitals', 'ACME.co.uk', page('ACME.co.uk')],
    ['a domain in another script', 'bücher.example', page('bücher.example')],
    ['a link with space around it', '  acme.com/jobs \n', page('acme.com/jobs')],
    ['the same link twice', 'acme.com/jobs acme.com/jobs', page('acme.com/jobs')],
    ['a GitHub list', 'github.com/acme/new-grad', page('github.com/acme/new-grad', true)],
    [
      'a GitHub list’s branch',
      'https://github.com/acme/new-grad/tree/dev',
      page('https://github.com/acme/new-grad/tree/dev', true),
    ],
    ['a GitHub profile', 'https://github.com/acme', page('https://github.com/acme')],
    // Links the address check turns down, with its own words, when sent.
    ['a private address', 'http://localhost/jobs', page('http://localhost/jobs')],
    ['an IP address', '192.168.0.1/jobs', page('192.168.0.1/jobs')],
    ['another scheme', 'ftp://acme.com', page('ftp://acme.com')],
    // LinkedIn: kept with the job, never opened.
    [
      'a LinkedIn job',
      LINKEDIN,
      { kind: 'job', unreadable: true, parts: { link: LINKEDIN, text: '' } },
    ],
    [
      'a LinkedIn company',
      'linkedin.com/company/acme/jobs',
      {
        kind: 'job',
        unreadable: true,
        parts: { link: 'linkedin.com/company/acme/jobs', text: '' },
      },
    ],
    [
      'a LinkedIn short link',
      'https://lnkd.in/abc',
      { kind: 'job', unreadable: true, parts: { link: 'https://lnkd.in/abc', text: '' } },
    ],
    // A posting's text.
    [
      'a posting, its title first (a link inside it stays in it)',
      POSTING,
      {
        kind: 'job',
        unreadable: false,
        parts: { title: 'Senior Backend Engineer', text: POSTING },
      },
    ],
    [
      'one long line (a sentence is no title)',
      LONG_LINE,
      { kind: 'job', unreadable: false, parts: { text: LONG_LINE } },
    ],
    [
      'a posting that starts with a heading, or one word',
      'Acme\nEngineer wanted\nPune\nApply now',
      {
        kind: 'job',
        unreadable: false,
        parts: { text: 'Acme\nEngineer wanted\nPune\nApply now' },
      },
    ],
    [
      'a link, then the posting',
      `${LINKEDIN}\n\nData Engineer\nMove data for a living, with care.`,
      {
        kind: 'job',
        unreadable: false,
        parts: {
          title: 'Data Engineer',
          link: LINKEDIN,
          text: 'Data Engineer\nMove data for a living, with care.',
        },
      },
    ],
    [
      'a link and a few words on one line: a title, its text still to ask for',
      'Data Engineer at Acme https://acme.example.com/jobs/7.',
      {
        kind: 'job',
        unreadable: false,
        parts: {
          title: 'Data Engineer at Acme',
          link: 'https://acme.example.com/jobs/7',
          text: '',
        },
      },
    ],
    [
      'text with HTML and a script in it: kept as text, no title guessed from it',
      `<script>alert(1)</script>\n<b>Engineer role</b>\n${LONG_LINE}`,
      {
        kind: 'job',
        unreadable: false,
        parts: { text: `<script>alert(1)</script>\n<b>Engineer role</b>\n${LONG_LINE}` },
      },
    ],
    // A role.
    ['a few words', 'senior backend engineer', role],
    ['one word', 'nurse', role],
    ['words with a slash', 'UI/UX designer', role],
    ['a tool that looks like a site', 'Node.js', role],
    ['such a tool in a role', 'ASP.NET/C# developer', role],
    ['another alphabet', 'データエンジニア', role],
    // #890: a whole wish in one line.
    ['a level in it', 'entry level data analyst', role],
    ['how and where', 'remote software engineer in Seattle', role],
    ['a place with its state', 'data engineer in Austin, TX', role],
    ['sponsorship', 'software engineer that sponsors visas', role],
    [
      'all of them',
      'remote entry level software engineer in San Francisco with visa sponsorship',
      role,
    ],
    // #919: twelve words.
    [
      'all of them, and pay',
      'hybrid mid level contract data analyst in Seattle with visa sponsorship $150k',
      role,
    ],
    ['fourteen short words', 'a b c d e f g h i j k l m n', role],
    // Not clear.
    ['fifteen words', 'a b c d e f g h i j k l m n o', unsure],
    ['few words, over 80 characters', `${'engineering '.repeat(6)}engineers`, unsure],
    ['two links', 'acme.com/jobs https://globex.example.com', links],
    ['two links on two lines', 'https://a.example.com\nhttps://b.example.com', links],
    ['two links and a few words', 'https://a.example.com or https://b.example.com', links],
    ['a site among words', 'acme.com careers', unsure],
    [
      'a sentence too long for a role',
      'I would really like a job that is near my home and that pays well',
      unsure,
    ],
    ['two short lines', 'Engineer\nAcme', unsure],
    ['a short script', '<script>alert(1)</script>', unsure],
    ['a script address', 'javascript:alert(1)', unsure],
    ['an email address', 'jobs@acme.com', unsure],
    ['numbers alone', '12345', unsure],
    // Nothing.
    ['empty', '', { kind: 'empty' }],
    ['only space', ' \n\t ', { kind: 'empty' }],
  ])('%s', (_what, typed, found) => {
    expect(recognise(typed)).toEqual(found);
  });

  it('takes very long input quickly, and keeps no more of a job’s text than the API does', () => {
    const started = performance.now();
    for (const text of ['a'.repeat(FIND_MAX_CHARS), ')'.repeat(FIND_MAX_CHARS - 1).concat('x')]) {
      const found = recognise(text);
      expect(found.kind === 'job' && found.parts.text.length).toBe(32_000);
    }
    const words = recognise('engineer '.repeat(FIND_MAX_CHARS / 9));
    expect(words.kind).toBe('job');
    recognise('a.'.repeat(1000));
    expect(performance.now() - started).toBeLessThan(2000);
  });
});

describe('what the person says it is (#851)', () => {
  it('a careers page: its link, wherever it stands', () => {
    expect(recognise('acme.com careers', 'page')).toEqual(page('acme.com'));
    expect(recognise(`${LINKEDIN}`, 'page')).toEqual(page(LINKEDIN));
    // No link: as typed, for the address check to say what is wrong.
    expect(recognise('not a link', 'page')).toEqual(page('not a link'));
  });

  it('a job’s text: what can be read off it', () => {
    expect(recognise('acme.com/jobs/1', 'job')).toEqual({
      kind: 'job',
      // Not a site the deputy never opens: the person wants this one job.
      unreadable: false,
      parts: { link: 'acme.com/jobs/1', text: '' },
    });
    expect(recognise('Senior engineer', 'job')).toEqual({
      kind: 'job',
      unreadable: false,
      parts: { title: 'Senior engineer', text: '' },
    });
  });

  it('a role; and an empty box is empty whatever was said', () => {
    expect(recognise(POSTING, 'role')).toEqual(role);
    expect(recognise(' ', 'job')).toEqual({ kind: 'empty' });
  });
});

describe('replaced (#851)', () => {
  it('tells an edit from another paste', () => {
    expect(replaced('backend engineer', 'backend engineers')).toBe(false);
    expect(replaced(POSTING, POSTING.replace('Five', 'Six'))).toBe(false);
    expect(replaced('', 'a')).toBe(false);
    expect(replaced(LINKEDIN, POSTING)).toBe(true);
  });
});

describe('withScheme', () => {
  it('adds https:// only when a link has no scheme', () => {
    expect(withScheme('acme.com/jobs')).toBe('https://acme.com/jobs');
    expect(withScheme('http://acme.com')).toBe('http://acme.com');
    expect(withScheme('HTTPS://acme.com')).toBe('HTTPS://acme.com');
    expect(withScheme('ftp://acme.com')).toBe('ftp://acme.com');
  });
});

import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AtsCheckerPage } from '@/components/public/ats-checker-page.tsx';
import { AtsDesk, AtsPlan } from '@/components/public/ats-desk.tsx';
import { atsReport, usedAtsChecks } from '@/lib/ats-check.ts';
import { findingsOf, planScore } from '@/lib/ats-desk.ts';
import { markKeywords } from '@/lib/ats-keywords.ts';
import { fixesOf, formattingOf, pageScore, sectionsOf } from '@/lib/ats-view.ts';

// Reduced motion: his work shows at once.
vi.mock('@/lib/use-reduced-motion.ts', () => ({ useReducedMotion: () => true }));

/** #1290: the deputy's desk, through the made-up sample anyone can watch. */
describe('the deputy’s desk', () => {
  beforeEach(() => localStorage.clear());
  afterEach(cleanup);

  const watch = async () => {
    render(<AtsCheckerPage signedIn={false} />);
    fireEvent.click(screen.getByRole('button', { name: 'Watch a sample check' }));
    await screen.findByRole('heading', { name: 'Here’s what I found' });
  };
  const plan = () => within(screen.getByRole('region', { name: 'Your plan' }));

  it('shows the sample check without using a free one', async () => {
    await watch();
    expect(usedAtsChecks()).toBe(0);
    expect(screen.getByRole('region', { name: 'As an ATS reads it' }).textContent).toContain(
      'Alex Example',
    );
  });

  it('asks one keyword at a time: a yes joins the plan, a no does not', async () => {
    await watch();
    const asked = () =>
      /for (.+)\. Is that/.exec(
        screen.getByText(/^The job asks for .+\. Is that/).textContent ?? '',
      )?.[1];
    const first = asked() as string;
    fireEvent.click(screen.getByRole('button', { name: 'Yes, I have it' }));
    expect(plan().getByText(`Add “${first}”.`)).toBeTruthy();
    const second = asked() as string;
    expect(second).not.toBe(first);
    fireEvent.click(screen.getByRole('button', { name: 'No' }));
    expect(plan().queryByText(`Add “${second}”.`)).toBeNull();
    // Taken back: out of the plan, and asked again.
    fireEvent.click(
      screen.getByRole('button', { name: `${first}: Yes, I have it. Change my answer` }),
    );
    expect(plan().queryByText(`Add “${first}”.`)).toBeNull();
    expect(asked()).toBe(first);
  });

  it('stops asking when told to', async () => {
    await watch();
    fireEvent.click(screen.getByRole('button', { name: 'Skip the rest' }));
    expect(screen.queryByRole('button', { name: 'Yes, I have it' })).toBeNull();
    expect(screen.getByText('Thanks, that’s all I needed. Your plan is below.')).toBeTruthy();
  });

  it('shows a finding on its own line of the résumé', async () => {
    await watch();
    const [show] = screen.getAllByRole('button', { name: /^Show me finding/ });
    fireEvent.click(show as HTMLElement);
    expect(document.querySelector('[data-line].outline-2')?.textContent).toContain(
      'Responsible for',
    );
  });

  it('asks again when an answer is taken back after skipping', async () => {
    await watch();
    fireEvent.click(screen.getByRole('button', { name: 'No' }));
    fireEvent.click(screen.getByRole('button', { name: 'Skip the rest' }));
    fireEvent.click(screen.getByRole('button', { name: /: No\. Change my answer$/ }));
    expect(screen.getByRole('button', { name: 'Yes, I have it' })).toBeTruthy();
  });

  it('gives back the post a person had pasted before the sample', async () => {
    render(<AtsCheckerPage signedIn={false} />);
    fireEvent.change(screen.getByLabelText(/The job post/), { target: { value: 'My own post' } });
    fireEvent.click(screen.getByRole('button', { name: 'Watch a sample check' }));
    await screen.findByRole('heading', { name: 'Here’s what I found' });
    fireEvent.click(screen.getByRole('button', { name: 'Check another version' }));
    expect((screen.getByLabelText(/The job post/) as HTMLTextAreaElement).value).toBe(
      'My own post',
    );
  });

  it('never calls a résumé ready while the job’s skills are missing', () => {
    render(<AtsPlan score={40} after={40} steps={[]} empty="Say yes above" actions={null} />);
    expect(screen.getByText('Say yes above')).toBeTruthy();
    expect(screen.queryByText('Nothing to fix. It’s ready to send.')).toBeNull();
  });

  it('goes back to the text to show a finding from the file’s own view', () => {
    const report = atsReport('Sam Example\nExperience\nEngineer', '');
    const finding = { kind: 'dates', id: 'd', example: 'Engineer', line: 2 } as const;
    render(
      <AtsDesk
        resume={{
          name: 'r.pdf',
          pdf: true,
          bytes: new Uint8Array(),
          layout: [],
          text: 'Sam Example\nExperience\nEngineer',
        }}
        report={report}
        steps={[]}
        still
        moment="mid"
        score={50}
        withJob={false}
        details={null}
        findings={[finding]}
        words={() => ['No dates', 'Add them']}
        asked={[]}
        have={new Set()}
        declined={new Set()}
        onAnswer={() => {}}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Your file' }));
    expect(document.querySelector('[data-line="2"]')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /^Show me finding/ }));
    expect(document.querySelector('[data-line="2"]')?.className).toContain('outline-2');
  });

  it('clears the sample and its post for the person’s own', async () => {
    await watch();
    fireEvent.click(screen.getByRole('button', { name: 'Check another version' }));
    expect((screen.getByLabelText(/The job post/) as HTMLTextAreaElement).value).toBe('');
    expect(screen.getByRole('button', { name: 'Watch a sample check' })).toBeTruthy();
  });
});

describe('what the desk works out', () => {
  const RESUME = `Sam Example
sam@example.com
Experience
Engineer, Example Ltd
01/19 - 03/21
- Built 3 services in Java
Expertise
Java, SQL`;
  const JOB = 'Engineer\nRequirements\nJava, SQL, Docker, Kafka';
  const report = atsReport(RESUME, JOB);
  const sections = sectionsOf(RESUME);
  const formatting = formattingOf(['tables'], false, true, sections);

  it('puts each finding on its line, numbered down the page', () => {
    const fixes = fixesOf(report, formatting, sections, RESUME, new Set(), 99);
    const found = findingsOf(report, fixes, RESUME);
    expect(found.find((f) => f.kind === 'oddDate')?.line).toBe(4);
    expect(found.find((f) => f.kind === 'fix' && f.fix.kind === 'unusual')?.line).toBe(6);
    const lines = found.map((f) => f.line ?? -1);
    expect(lines).toEqual([...lines].sort((a, b) => a - b));
  });

  it('scores the plan higher, and higher still with each keyword they have', () => {
    const now = pageScore(report, formatting, sections);
    const fixed = planScore(report, formatting, sections, new Set());
    const more = planScore(report, formatting, sections, new Set(['Docker']));
    expect(fixed).toBeGreaterThan(now);
    expect(more).toBeGreaterThan(fixed);
    expect(planScore(report, formatting, sections, new Set(['Docker', 'Kafka']))).toBe(100);
  });

  it('marks whole words only, however they are written', () => {
    const hits = (line: string, terms: string[]) =>
      markKeywords(line, terms).flatMap((p) => (p.hit ? [p.text] : []));
    expect(hits('Java and JavaScript, java', ['Java'])).toEqual(['Java', 'java']);
    expect(hits('C++ and C', ['C++'])).toEqual(['C++']);
    expect(hits('Ran the ICU', ['ICU'])).toEqual(['ICU']);
    expect(markKeywords('Plain line', [])).toEqual([{ text: 'Plain line', hit: false, at: 0 }]);
  });
});

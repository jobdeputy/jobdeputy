import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CoverLetterPage } from '../src/components/public/cover-letter-page.tsx';
import { COVER_LETTER_FAQ, coverLetterCopy } from '../src/components/public/cover-letter-text.ts';
import { gapsIn } from '../src/lib/cover-letter-draft.ts';

const text = coverLetterCopy;
const POST = 'Globex is hiring a Data Analyst.\nRequirements: SQL and Python.';

beforeEach(() => {
  // Reduced motion: the letter shows at once, instead of after the deputy's log.
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: query.includes('reduce'),
    addEventListener() {},
    removeEventListener() {},
  }));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  localStorage.clear();
});

const editor = () =>
  screen.getByRole<HTMLTextAreaElement>('textbox', { name: new RegExp(`^${text.editLabel}`) });
const type = (box: HTMLElement, value: string) => fireEvent.change(box, { target: { value } });
const tone = (name: string) =>
  screen.getByRole<HTMLInputElement>('radio', { name: new RegExp(`^${name}`) });
const question = () => screen.queryByRole('alertdialog', { name: text.replace.title });

async function write() {
  render(<CoverLetterPage signedIn={false} />);
  type(screen.getByRole('textbox', { name: new RegExp(text.stepJob) }), POST);
  fireEvent.click(screen.getByRole('button', { name: text.make }));
  await screen.findByRole('heading', { level: 2, name: text.previewLabel });
}
const MINE = 'I have used your maps since March.';
const addMine = () => type(editor(), `${editor().value}\n\n${MINE}`);

describe('what the person typed is kept (#943)', () => {
  it('when the company changes', async () => {
    await write();
    addMine();
    type(screen.getByLabelText(text.companyLabel), 'Acme');
    expect(editor().value).toContain(MINE);
    expect(editor().value).toContain('at Acme');
    expect(editor().value).not.toContain('Globex');
  });

  it('when the role changes, and through a name emptied on the way', async () => {
    await write();
    addMine();
    const box = screen.getByLabelText(text.roleLabel);
    type(box, '');
    expect(editor().value).toContain(text.gaps.role);
    fireEvent.blur(box);
    type(box, 'Statistician');
    fireEvent.blur(box);
    expect(editor().value).toContain('the Statistician position');
    expect(editor().value).toContain(MINE);
  });

  it('a new tone writes at once while nothing was typed, new names included', async () => {
    await write();
    type(screen.getByLabelText(text.companyLabel), 'Acme');
    fireEvent.click(tone('Warm'));
    expect(question()).toBeNull();
    expect(editor().value).toContain('I was excited to see the Data Analyst role at Acme');
  });

  it('a new tone asks first once something was typed: keep, then replace', async () => {
    await write();
    addMine();
    const before = editor().value;
    fireEvent.click(tone('Warm'));
    fireEvent.click(
      within(question() as HTMLElement).getByRole('button', { name: text.replace.keep }),
    );
    expect(question()).toBeNull();
    expect(editor().value).toBe(before);
    expect(tone('Formal').checked).toBe(true);
    fireEvent.click(tone('Warm'));
    fireEvent.click(
      within(question() as HTMLElement).getByRole('button', { name: text.replace.confirm }),
    );
    expect(editor().value).toContain('I was excited');
    expect(editor().value).not.toContain(MINE);
    expect(tone('Warm').checked).toBe(true);
  });

  it('writing it again asks first too, and spends no free letter until answered', async () => {
    await write();
    addMine();
    const left = localStorage.getItem('jd.coverLetters');
    fireEvent.click(screen.getByRole('button', { name: text.make }));
    expect(question()).not.toBeNull();
    expect(localStorage.getItem('jd.coverLetters')).toBe(left);
  });

  it('the free letters’ limit leaves the letter on the page', async () => {
    localStorage.setItem('jd.coverLetters', '2');
    await write();
    addMine();
    fireEvent.click(screen.getByRole('button', { name: text.make }));
    expect(screen.getByRole('heading', { name: text.limitTitle })).toBeTruthy();
    expect(editor().value).toContain(MINE);
  });
});

describe('the check beside the letter (#943)', () => {
  const row = (id: string) =>
    screen.getByTestId('letter-check').querySelector(`[data-finding="${id}"]`);

  it('follows the typing', async () => {
    await write();
    expect(row('blanks')?.getAttribute('data-state')).toBe('left');
    expect(row('number')?.getAttribute('data-state')).toBe('none');
    type(editor(), 'For the Data Analyst role at Globex: I cut a SQL report by 40% with Python.');
    expect(row('number')?.getAttribute('data-state')).toBe('ok');
    expect(row('skills')?.getAttribute('data-state')).toBe('ok');
    expect(row('names')?.getAttribute('data-state')).toBe('ok');
    // The name is still a blank: no résumé gave one.
    expect(row('blanks')?.textContent).toContain('1 left');
    expect(row('length')?.getAttribute('data-state')).toBe('short');
  });

  it('sends nothing and keeps nothing but the count', async () => {
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    await write();
    addMine();
    expect(fetch).not.toHaveBeenCalled();
    expect(Object.keys(localStorage)).toEqual(['jd.coverLetters']);
  });
});

describe('the sections under the letter (#943)', () => {
  it('are one “how it works”, the lines, the stories and the questions, in order', () => {
    render(<CoverLetterPage signedIn={false} />);
    const titles = screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent);
    expect(titles).toEqual([
      text.galleryLabel,
      text.thinkTitle,
      text.linesTitle,
      text.storiesTitle,
      text.moreTitle,
      text.faqTitle,
    ]);
    expect(screen.getAllByText('How it works')).toHaveLength(1);
  });

  it('shows four lines both ways, the stronger with blanks for the person’s own facts', () => {
    render(<CoverLetterPage signedIn={false} />);
    expect(text.lines).toHaveLength(4);
    for (const line of text.lines) {
      const card = screen.getByRole('heading', { level: 3, name: line.title }).closest('li');
      expect(card?.textContent).toContain(line.weak);
      expect(card?.textContent).toContain(line.stronger);
      expect(gapsIn([line.stronger]).length).toBeGreaterThan(0);
      // No made-up result for someone to copy.
      expect(line.stronger).not.toMatch(/\d/);
    }
  });

  it('copies the paragraph of the story chosen, blanks and all, and says so', async () => {
    const writeText = vi.fn(async () => {});
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
    render(<CoverLetterPage signedIn={false} />);
    for (const story of text.stories) {
      expect(gapsIn([story.paragraph]).length).toBeGreaterThan(2);
      fireEvent.click(screen.getByRole('button', { name: new RegExp(story.title) }));
      expect(writeText).toHaveBeenLastCalledWith(story.paragraph);
    }
    expect((await screen.findAllByRole('button', { name: /^Copied/ })).length).toBeGreaterThan(0);
  });

  it('carries its questions as structured data while it is open', () => {
    const { unmount } = render(<CoverLetterPage signedIn={false} />);
    const data = () => document.querySelectorAll('head script[type="application/ld+json"]');
    expect(data()).toHaveLength(1);
    expect(JSON.parse(data()[0]?.textContent ?? '').mainEntity).toHaveLength(
      COVER_LETTER_FAQ.length,
    );
    unmount();
    expect(data()).toHaveLength(0);
  });
});

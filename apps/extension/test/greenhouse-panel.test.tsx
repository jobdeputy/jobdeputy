import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Progress } from '../src/greenhouse/fill.ts';
import { Panel } from '../src/greenhouse/panel.tsx';
import { type Outcome, runFill } from '../src/greenhouse/run.ts';
import { fillData } from './greenhouse-data.ts';

afterEach(() => {
  cleanup();
  document.body.innerHTML = '';
});

const filled: Outcome = {
  ok: true,
  report: {
    filled: ['First Name', 'Last Name', 'Email'],
    total: 40,
    answered: 12,
    left: [
      { id: 'question_4', label: 'Have you previously worked at Acme?', required: true },
      { id: 'cover_letter', label: 'Cover Letter', required: false },
    ],
    files: { resume: 'attached', cover_letter: 'empty' },
  },
  resume: 'tailored',
  coverLetter: false,
  unread: ['voluntary'],
};

describe('the panel on a Greenhouse form (#54 PR C)', () => {
  it('fills on request, then says what it did and lists what is left, required first', async () => {
    const fillForm = vi.fn(async () => filled);
    const goTo = vi.fn();
    render(<Panel fillForm={fillForm} goTo={goTo} />);
    expect(screen.getByRole('heading', { name: 'JobDeputy' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Fill this application' }));
    expect(await screen.findByText('12 of 40 questions answered')).toBeTruthy();
    const bar = screen.getByRole('progressbar', { name: 'Questions answered' });
    expect(bar.getAttribute('aria-valuenow')).toBe('12');
    expect(bar.getAttribute('aria-valuemax')).toBe('40');
    expect(screen.getByText('JobDeputy filled 3 fields.')).toBeTruthy();
    expect(screen.getByText('Attached your résumé tailored for this company.')).toBeTruthy();
    expect(screen.getByText(/Couldn’t read all your self-ID answers/)).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Left for you (1)' })).toBeTruthy();
    expect(screen.getByText('1 optional field is empty.')).toBeTruthy();
    expect(screen.getByText('Check every answer, then click Submit yourself.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Have you previously worked at Acme?' }));
    expect(goTo).toHaveBeenCalledWith('question_4');
    // Filling again is a quieter action once it has run.
    fireEvent.click(screen.getByRole('button', { name: 'Fill again' }));
    await waitFor(() => expect(fillForm).toHaveBeenCalledTimes(2));
  });

  it('says before the fill that a site receives the résumé at once, only where it does', () => {
    const note = 'This site receives your résumé as soon as it’s added, before you submit.';
    const { rerender } = render(<Panel fillForm={async () => filled} goTo={() => {}} />);
    expect(screen.queryByText(note)).toBeNull();
    rerender(<Panel fillForm={async () => filled} goTo={() => {}} sendsFile />);
    expect(screen.getByText(note)).toBeTruthy();
  });

  it('keeps the count and what is left true as the person answers after the fill', async () => {
    let push: ((now: Progress) => void) | undefined;
    const stop = vi.fn();
    render(
      <Panel
        fillForm={async () => filled}
        goTo={() => {}}
        watchProgress={(onChange) => {
          push = onChange;
          return stop;
        }}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Fill this application' }));
    expect(await screen.findByText('12 of 40 questions answered')).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Left for you (1)' })).toBeTruthy();
    // The summary watches the form once it is drawn (an effect, a moment after the count shows).
    await waitFor(() => expect(push).toBeDefined());
    // The person answers the rest: the count, the bar and the list follow.
    act(() => push?.({ total: 40, answered: 40, left: [] }));
    expect(screen.getByText('40 of 40 questions answered')).toBeTruthy();
    expect(screen.getByRole('progressbar').getAttribute('aria-valuenow')).toBe('40');
    expect(screen.queryByRole('heading', { name: /Left for you/ })).toBeNull();
    // What JobDeputy filled stays a fact about the fill, whatever happened since.
    act(() => push?.({ total: 40, answered: 0, left: filled.report.left }));
    expect(screen.getByText('JobDeputy filled 3 fields.')).toBeTruthy();
    expect(screen.queryByText(/Nothing to fill/)).toBeNull();
    cleanup();
    expect(stop).toHaveBeenCalled();
  });

  it('shows no count or bar on a form with no questions', async () => {
    render(
      <Panel
        fillForm={async () => ({
          ...filled,
          report: { ...filled.report, total: 0, answered: 0, filled: [] },
        })}
        goTo={() => {}}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Fill this application' }));
    // Shown, and said once to screen readers.
    expect(await screen.findAllByText(/Nothing to fill/)).toHaveLength(2);
    expect(screen.queryByText(/questions answered/)).toBeNull();
    expect(screen.queryByRole('progressbar')).toBeNull();
  });

  it('says why it could not fill: signed out, offline, or failed', async () => {
    for (const [reason, words] of [
      ['signed-out', /Sign in from the JobDeputy button in your toolbar/],
      ['offline', /Check your connection/],
      ['failed', /Couldn’t get your answers/],
    ] as const) {
      render(<Panel fillForm={async () => ({ ok: false, reason })} goTo={() => {}} />);
      fireEvent.click(screen.getByRole('button', { name: 'Fill this application' }));
      expect((await screen.findByRole('alert')).textContent).toMatch(words);
      cleanup();
    }
  });

  it('says when the page did not take the résumé', async () => {
    render(
      <Panel
        fillForm={async () => ({ ...filled, resume: 'failed', unread: [] })}
        goTo={() => {}}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Fill this application' }));
    expect(await screen.findByText(/didn’t take your résumé: attach it yourself/)).toBeTruthy();
  });

  it('says when no résumé was attached, and hides to a small button', async () => {
    render(
      <Panel fillForm={async () => ({ ...filled, resume: null, unread: [] })} goTo={() => {}} />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Fill this application' }));
    expect(await screen.findByText(/No résumé attached/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Hide JobDeputy' }));
    expect(screen.queryByRole('heading', { name: 'JobDeputy' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'JobDeputy' }));
    expect(screen.getByRole('heading', { name: 'JobDeputy' })).toBeTruthy();
  });
});

describe('runFill (#54 PR C)', () => {
  function form() {
    document.body.innerHTML = `<form id="application-form"><div class="field-wrapper">
      <label id="first_name-label" for="first_name">First Name</label>
      <input id="first_name" type="text" aria-required="true"></div></form>`;
    return document.getElementById('application-form') as HTMLElement;
  }

  it('fills from the worker’s answers and keeps only a summary, never the answers', async () => {
    const send = vi.fn(async () => ({ ok: true, body: fillData() }));
    const outcome = await runFill(form(), send);
    expect(send).toHaveBeenCalledWith({ type: 'fill-data' });
    expect(outcome).toEqual({
      ok: true,
      report: { filled: ['First Name'], total: 1, answered: 1, left: [], files: {} },
      // This form asks for no résumé: nothing to say about one.
      resume: 'kept',
      coverLetter: false,
      unread: [],
    });
    // Nothing of the self-ID or other answers is kept in what the panel shows.
    const kept = JSON.stringify(outcome);
    for (const answer of ['asian', 'not_protected', 'sam@example.com', 'linkedin']) {
      expect(kept).not.toContain(answer);
    }
  });

  it('says a résumé was attached only when it was, and nothing when the person had one there', async () => {
    const withResume = () => {
      document.body.innerHTML = `<form id="application-form"><div class="field-wrapper">
        <div id="upload-label-resume">Resume/CV</div><input id="resume" type="file"></div></form>`;
      return document.getElementById('application-form') as HTMLElement;
    };
    const send = async () => ({ ok: true, body: fillData() });
    expect(await runFill(withResume(), send)).toMatchObject({ resume: 'tailored' });
    const own = withResume();
    const input = document.getElementById('resume') as HTMLInputElement;
    const transfer = new DataTransfer();
    transfer.items.add(new File(['mine'], 'Mine.pdf', { type: 'application/pdf' }));
    input.files = transfer.files;
    expect(await runFill(own, send)).toMatchObject({
      resume: 'kept',
      report: { files: { resume: 'kept' } },
    });
    expect(input.files?.[0]?.name).toBe('Mine.pdf');
    const none = await runFill(withResume(), async () => ({
      ok: true,
      body: fillData({ resume: null }),
    }));
    expect(none).toMatchObject({ resume: null });
    // The page refused the file (its uploader took nothing): said as such, not "add one".
    const refusing = withResume();
    Object.defineProperty(document.getElementById('resume'), 'files', {
      get: () => null,
      set: () => {},
    });
    expect(await runFill(refusing, send)).toMatchObject({ resume: 'failed' });
  });

  it('passes on why the worker could not answer, and fails safe when it says nothing', async () => {
    expect(await runFill(form(), async () => ({ ok: false, reason: 'signed-out' }))).toEqual({
      ok: false,
      reason: 'signed-out',
    });
    expect(await runFill(form(), async () => null)).toEqual({ ok: false, reason: 'failed' });
    expect(await runFill(form(), () => Promise.reject(new Error('gone')))).toEqual({
      ok: false,
      reason: 'failed',
    });
  });
});

describe('Auto apply on the form (#54 PR D)', () => {
  it('fills at once when Auto apply opened the tab, asking only once', async () => {
    const fillForm = vi.fn(async () => filled);
    const autoFill = vi.fn(async () => true);
    const { rerender } = render(<Panel fillForm={fillForm} goTo={vi.fn()} autoFill={autoFill} />);
    expect(await screen.findByText('12 of 40 questions answered')).toBeTruthy();
    rerender(<Panel fillForm={fillForm} goTo={vi.fn()} autoFill={autoFill} />);
    expect(autoFill).toHaveBeenCalledTimes(1);
    expect(fillForm).toHaveBeenCalledTimes(1);
  });

  it('otherwise waits for the button', async () => {
    const fillForm = vi.fn(async () => filled);
    const autoFill = vi.fn(async () => false);
    render(<Panel fillForm={fillForm} goTo={vi.fn()} autoFill={autoFill} />);
    await waitFor(() => expect(autoFill).toHaveBeenCalled());
    expect(fillForm).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Fill this application' })).toBeTruthy();
  });

  it('a click while the ask is pending fills once, not twice', async () => {
    let answerAsk: (yes: boolean) => void = () => {};
    let finish: (outcome: Outcome) => void = () => {};
    const fillForm = vi.fn(
      () =>
        new Promise<Outcome>((resolve) => {
          finish = resolve;
        }),
    );
    const autoFill = vi.fn(
      () =>
        new Promise<boolean>((resolve) => {
          answerAsk = resolve;
        }),
    );
    render(<Panel fillForm={fillForm} goTo={vi.fn()} autoFill={autoFill} />);
    fireEvent.click(screen.getByRole('button', { name: 'Fill this application' }));
    await act(async () => answerAsk(true));
    expect(fillForm).toHaveBeenCalledTimes(1);
    await act(async () => finish(filled));
    expect(await screen.findByText('12 of 40 questions answered')).toBeTruthy();
    // The ask answered after the person's own fill: no second one.
    expect(fillForm).toHaveBeenCalledTimes(1);
  });

  it('a failed ask is the same as no', async () => {
    const fillForm = vi.fn(async () => filled);
    render(
      <Panel
        fillForm={fillForm}
        goTo={vi.fn()}
        autoFill={vi.fn(async () => Promise.reject(new Error('gone')))}
      />,
    );
    await act(async () => {});
    expect(fillForm).not.toHaveBeenCalled();
  });
});

describe('AI drafts in the panel (#160)', () => {
  it('offers to draft the open questions, then says what it drafted and what needs the person', async () => {
    let open = 2;
    const run = vi.fn(async () => {
      open = 0;
      return { ok: true as const, placed: 1, none: 1, retry: 0, asked: true };
    });
    render(
      <Panel fillForm={async () => filled} goTo={() => {}} drafts={{ count: () => open, run }} />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Fill this application' }));
    const draft = await screen.findByRole('button', { name: 'Draft 2 answers with AI' });
    expect(screen.getByText(/Uses 1 AI run/)).toBeTruthy();
    fireEvent.click(draft);
    // Shown, and said once to a screen reader.
    expect(
      await screen.findAllByText(
        /Drafted 1 answer from your résumé\. It’s outlined: read it and make it yours\. 1 needs your own words/,
      ),
    ).toHaveLength(2);
    expect(run).toHaveBeenCalledTimes(1);
    // Nothing open any more: no button.
    expect(screen.queryByRole('button', { name: /Draft .* with AI/ })).toBeNull();
  });

  it('says why drafting couldn’t run, and offers it again', async () => {
    const run = vi.fn(async () => ({ ok: false as const, reason: 'ai-runs' as const }));
    render(
      <Panel fillForm={async () => filled} goTo={() => {}} drafts={{ count: () => 1, run }} />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Fill this application' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Draft 1 answer with AI' }));
    expect((await screen.findByRole('alert')).textContent).toMatch(/free AI runs are used/);
    expect(screen.getByRole('button', { name: 'Draft 1 answer with AI' })).toBeTruthy();
  });

  it('shows no drafting without open questions', async () => {
    render(
      <Panel
        fillForm={async () => filled}
        goTo={() => {}}
        drafts={{ count: () => 0, run: vi.fn() }}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Fill this application' }));
    await screen.findByText('12 of 40 questions answered');
    expect(screen.queryByRole('button', { name: /with AI/ })).toBeNull();
  });
});

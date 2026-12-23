import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Intro } from '../src/components/landing/intro.tsx';
import { copy } from '../src/copy/index.ts';

/** #602: the "47 tabs open" spell: the mess, the swirl, the deputy's card and his tracking. */
const { intro } = copy.landing;
let reduced = false;
let seen: ((entries: { isIntersecting: boolean }[]) => void) | undefined;

beforeEach(() => {
  reduced = false;
  seen = undefined;
  vi.stubGlobal('matchMedia', (query: string) => ({
    get matches() {
      return query.includes('reduce') && reduced;
    },
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      constructor(callback: (entries: { isIntersecting: boolean }[]) => void) {
        seen = callback;
      }
      observe() {}
      disconnect() {}
    },
  );
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const stage = () => document.querySelector('[data-testid="intro-stage"]') as HTMLElement;

describe('Intro (the deputy’s spell)', () => {
  it('under reduced motion shows the finished card at once: every step ticked, nothing moving', () => {
    reduced = true;
    render(<Intro />);
    expect(stage().dataset.phase).toBe('done');
    const text = stage().textContent ?? '';
    for (const step of intro.steps) expect(text).toContain(step.replace('{tabs}', '47'));
    expect(text).toContain(intro.ready);
    expect(text).toContain(intro.approve);
    // The card says what was done, not who did it.
    expect(text).toContain('Tonight’s job search');
    expect(intro.agentTitle).not.toMatch(/deputy/i);
    // No mess left floating, and no sparkles or swirl.
    expect(stage().querySelectorAll('.intro-item')).toHaveLength(0);
    expect(stage().querySelectorAll('.intro-spark, .intro-vortex')).toHaveLength(0);
  });

  it('keeps track of every application: its résumé, when it went, and where it stands', () => {
    reduced = true;
    render(<Intro />);
    const text = stage().textContent ?? '';
    expect(text).toContain('Tracking every application');
    expect(text).toContain(intro.tracking);
    intro.shortlist.rows.forEach((row, index) => {
      expect(text).toContain(row.role);
      expect(text).toContain(row.resume);
      expect(text).toContain(row.sent);
      expect(text).toContain(intro.statuses[index] ?? '');
    });
  });

  it('shows today’s roles, not Backend Engineer', () => {
    expect(intro.shortlist.rows.map((row) => row.role)).toEqual([
      'AI Engineer',
      'Machine Learning Engineer',
      'Full Stack Engineer',
    ]);
    expect(JSON.stringify(copy.landing)).not.toMatch(/Backend Eng/i);
  });

  it('holds his wand from the start: no hourglass while the mess piles up', () => {
    render(<Intro />);
    act(() => seen?.([{ isIntersecting: true }]));
    expect(stage().dataset.phase).toBe('mess');
    expect(stage().querySelector('.wand-star')).not.toBeNull();
    // Every prop is drawn and the one in his paw shown: the hourglass (its sand stream) stays hidden.
    const sand = stage().querySelector('path.stroke-orange[d="M24 -55V-28"]');
    const held = sand?.closest('g[class*="opacity-"]');
    expect(held?.getAttribute('class')).toContain('opacity-0');
    const star = stage().querySelector('.wand-star')?.closest('g[class*="opacity-"]');
    expect(star?.getAttribute('class')).toContain('opacity-100');
  });

  it('plays the spell in order once on screen: mess, swirl, then his card, then again', () => {
    vi.useFakeTimers();
    const frames: FrameRequestCallback[] = [];
    vi.stubGlobal('requestAnimationFrame', (run: FrameRequestCallback) => frames.push(run));
    vi.stubGlobal('cancelAnimationFrame', () => {});
    const start = performance.now();
    render(<Intro />);
    // Off screen nothing happens.
    expect(stage().dataset.phase).toBe('mess');
    expect(frames).toHaveLength(0);
    act(() => seen?.([{ isIntersecting: true }]));
    // The mess builds to 47 tabs, then the swirl.
    vi.spyOn(performance, 'now').mockReturnValue(start + 10_000);
    act(() => frames.shift()?.(0));
    expect(stage().querySelectorAll('.intro-item').length).toBe(
      intro.tabs.length + intro.resumes.length + 3 + 10,
    );
    expect(stage().textContent).toContain(`${intro.tabsOpen} 47`);
    // The 8 readable pages, the faded tabs filling the gaps and the chip make 47.
    const ghosts = stage().querySelectorAll('.intro-ghost').length;
    expect(ghosts).toBeGreaterThan(0);
    expect(intro.tabs.length + ghosts + Number(intro.moreTabs.match(/\d+/)?.[0])).toBe(47);
    expect(stage().textContent).toContain(intro.moreTabs);
    act(() => vi.advanceTimersByTime(1000));
    expect(stage().dataset.phase).toBe('cast');
    expect(stage().querySelector('.intro-vortex')).not.toBeNull();
    // His card springs out and ticks through the work, then the roles pop in.
    act(() => vi.advanceTimersByTime(1800));
    expect(stage().dataset.phase).toBe('work');
    expect(stage().querySelectorAll('.intro-item')).toHaveLength(0);
    // The swirl lingers, fading, as the card grows out of it: nothing pops.
    expect(stage().querySelector('.intro-vortex.intro-vortex-out')).not.toBeNull();
    act(() => vi.advanceTimersByTime(10_000));
    expect(stage().dataset.phase).toBe('done');
    expect(stage().querySelectorAll('.intro-pop')).toHaveLength(intro.shortlist.rows.length);
    // Then it plays again from the mess.
    act(() => vi.advanceTimersByTime(5000));
    expect(stage().dataset.phase).toBe('mess');
  });

  it('lets every piece shrink and fade into the wand: its pop-in never holds its end state', () => {
    const css = readFileSync(join(import.meta.dirname, '../src/styles/intro.css'), 'utf8');
    // "both" kept scale and opacity at 1, so the pieces reached the wand full size and were cut off.
    expect(css).toMatch(/\.intro-item \{[^}]*animation: intro-pop [^;]* backwards;/);
    expect(css).toMatch(/\.intro-count \{[^}]*animation: intro-thump [^;]* backwards;/);
    // Each piece's middle goes into the star, and all of it sets off within half a second.
    expect(css).toMatch(/data-phase="cast"\] \.intro-item \{[^}]*translate: -50% -50%;/);
    const source = readFileSync(
      join(import.meta.dirname, '../src/components/landing/intro.tsx'),
      'utf8',
    );
    const step = Number(source.match(/'--d': `\$\{index \* (\d+)\}ms`/)?.[1]);
    expect(step * 26).toBeLessThanOrEqual(500);
  });
});

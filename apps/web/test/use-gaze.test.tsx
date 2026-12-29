import { act, cleanup, render } from '@testing-library/react';
import { useRef } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useGaze } from '../src/components/deputy/use-gaze.ts';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

let seen: [number, number] | undefined;
function Deputy({ mirrored = false }: { mirrored?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  seen = useGaze(ref, { mirrored });
  return <div ref={ref} />;
}

/** The deputy's box: 100px square at (400, 300); his eyes at (450, 332). */
function place() {
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
    left: 400,
    top: 300,
    width: 100,
    height: 100,
    right: 500,
    bottom: 400,
    x: 400,
    y: 300,
    toJSON: () => ({}),
  });
  vi.spyOn(window, 'requestAnimationFrame').mockImplementation((run) => {
    run(0);
    return 1;
  });
}

const move = (clientX: number, clientY: number, pointerType = 'mouse') =>
  act(() => {
    const event = new MouseEvent('pointermove', { clientX, clientY });
    Object.defineProperty(event, 'pointerType', { value: pointerType });
    window.dispatchEvent(event);
  });

/** The app walk: the Dashboard's deputy looks where the person's pointer is. */
describe('the deputy’s gaze', () => {
  it('turns his eyes towards the pointer: left, right, up and down', () => {
    place();
    render(<Deputy />);
    expect(seen).toBeUndefined();
    move(0, 332);
    expect(seen?.[0]).toBeCloseTo(-12);
    move(900, 332);
    expect(seen?.[0]).toBeCloseTo(12);
    move(450, 900);
    expect(seen?.[1]).toBeCloseTo(7);
    move(450, 0);
    expect(seen?.[1]).toBeCloseTo(-7);
  });

  it('looks less far for a pointer close by', () => {
    place();
    render(<Deputy />);
    move(570, 332);
    expect(seen?.[0]).toBeCloseTo(6);
  });

  it('turns the other way when the art is mirrored, so he still looks at it on screen', () => {
    place();
    render(<Deputy mirrored />);
    move(0, 332);
    expect(seen?.[0]).toBeCloseTo(12);
  });

  it('follows no finger, and lets go when the pointer leaves the window', () => {
    place();
    render(<Deputy />);
    move(0, 332, 'touch');
    expect(seen).toBeUndefined();
    move(0, 332);
    expect(seen).toBeDefined();
    act(() => {
      document.documentElement.dispatchEvent(new MouseEvent('pointerleave'));
    });
    expect(seen).toBeUndefined();
  });
});

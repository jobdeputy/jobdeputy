import { readFileSync, writeFileSync } from 'node:fs';
import { cleanup, render } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { ExchangeItem } from '../src/components/chat/exchange-item.tsx';
import { Panda } from '../src/components/deputy/panda.tsx';

/**
 * #1217: the deputy's face beside each answer is a picture (public/deputy/face.svg), as he is over a
 * hundred shapes: drawn in the page for every answer, a long conversation got slower with each one.
 */
afterEach(cleanup);
const FACE = 'public/deputy/face.svg';

/** The Panda as a file: the tokens' day colours and his pose written out, what is hidden left out. */
function faceFile(): string {
  const tokens = readFileSync('src/styles/tokens.css', 'utf8');
  const colour = (name: string) => {
    const value = tokens.match(new RegExp(`--color-${name}: ([^;]+);`))?.[1];
    if (!value) throw new Error(`No colour ${name}`);
    return value;
  };
  const { container } = render(<Panda />);
  const art = container.querySelector('svg');
  if (!art) throw new Error('No panda');
  for (const each of art.querySelectorAll('.opacity-0')) each.remove();
  for (const each of art.querySelectorAll<SVGElement>('*')) {
    const classes = each.getAttribute('class') ?? '';
    for (const [, kind, name] of classes.matchAll(/(?:^|\s)(fill|stroke)-([a-z-]+)/g)) {
      each.setAttribute(kind as string, colour(name as string));
    }
    const turn = each.style.transform.replaceAll(/px|deg/g, '');
    if (turn) {
      const [, x, y] = classes.match(/origin-\[([\d.]+)px_([\d.]+)px\]/) ?? [];
      each.setAttribute(
        'transform',
        x ? `translate(${x} ${y}) ${turn} translate(-${x} -${y})` : turn,
      );
    }
    for (const name of ['class', 'style', 'data-eye']) each.removeAttribute(name);
  }
  const drawn = art.innerHTML
    .replaceAll(/_r_\w+_-/g, '')
    .replaceAll(/var\(--color-([a-z-]+)\)/g, (_, name: string) => colour(name));
  // His face alone, as the circle shows it.
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="105 52.5 210 210"><title>The deputy</title>${drawn}</svg>\n`;
}

it('is the Panda, his face alone (UPDATE_FACE=1 writes it again after he changes)', () => {
  const face = faceFile();
  if (process.env.UPDATE_FACE) writeFileSync(FACE, face);
  expect(readFileSync(FACE, 'utf8')).toBe(face);
});

it('is one picture beside an answer, not the drawing (#1217)', () => {
  const { container } = render(
    <ExchangeItem
      exchange={{ id: 1, message: 'Hello', answer: 'Hi.', state: 'done', notices: [] }}
      last={false}
      onOpen={vi.fn()}
      onRetry={vi.fn()}
      onSignIn={vi.fn()}
      onConfirm={vi.fn()}
      onDismiss={vi.fn()}
    />,
  );
  expect(container.querySelector('img')?.getAttribute('src')).toBe('/deputy/face.svg');
  expect(container.querySelectorAll('*').length).toBeLessThan(40);
});

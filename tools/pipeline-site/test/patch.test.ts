// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { patch } from '../src/patch.js';

// #169: a redraw changes only what differs, so scroll, focus and animations survive it.

function page(html: string): HTMLElement {
  const root = document.createElement('main');
  root.innerHTML = html;
  document.body.replaceChildren(root);
  return root;
}

const row = (key: string, text: string, cls = 'row') =>
  `<li data-key="${key}"><button class="${cls}" data-sha="${key}">${text}</button></li>`;

describe('patch', () => {
  it('changes text and attributes on the elements already there', () => {
    const root = page('<p class="a" title="old">one <b>two</b></p><input id="q" value="">');
    const p = root.querySelector('p');
    const b = root.querySelector('b');
    const input = root.querySelector('input') as HTMLInputElement;
    input.value = 'typed';
    input.focus();
    patch(root, '<p class="b">one <b>three</b></p><input id="q" value="typed">');
    expect(root.querySelector('p')).toBe(p);
    expect(root.querySelector('b')).toBe(b);
    expect(p?.className).toBe('b');
    expect(p?.hasAttribute('title')).toBe(false);
    expect(b?.textContent).toBe('three');
    // The search box is the same element: what was typed and the focus stay.
    expect(root.querySelector('input')).toBe(input);
    expect(input.value).toBe('typed');
    expect(document.activeElement).toBe(input);
  });

  it('keeps keyed rows as the same elements when rows are added, removed or reordered', () => {
    const root = page(`<ol>${row('a', 'A')}${row('b', 'B')}${row('c', 'C')}</ol>`);
    const [a, , c] = [...root.querySelectorAll('li')];
    root.querySelector<HTMLElement>('[data-sha="c"]')?.focus();
    patch(root, `<ol>${row('n', 'New')}${row('c', 'C', 'row current')}${row('a', 'A2')}</ol>`);
    const after = [...root.querySelectorAll('li')];
    expect(after.map((li) => li.textContent)).toEqual(['New', 'C', 'A2']);
    expect(after[1]).toBe(c);
    expect(after[2]).toBe(a);
    expect(c?.firstElementChild?.className).toBe('row current');
    expect(document.activeElement).toBe(c?.firstElementChild);
  });

  it('replaces what cannot be patched: another tag, another picture', () => {
    const root = page('<p>text</p><img src="https://x/1.png" alt=""><span>s</span>');
    const img = root.querySelector('img');
    const span = root.querySelector('span');
    patch(root, '<h1>title</h1><img src="https://x/2.png" alt=""><span>s</span>');
    expect(root.innerHTML).toBe('<h1>title</h1><img src="https://x/2.png" alt=""><span>s</span>');
    expect(root.querySelector('img')).not.toBe(img);
    expect(root.querySelector('span')).toBe(span);
    patch(root, '');
    expect(root.childNodes).toHaveLength(0);
  });
});

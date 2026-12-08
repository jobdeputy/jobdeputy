import { useEffect, useState } from 'react';

const TYPE_MS = 70;
const ERASE_MS = 35;
const HOLD_MS = 1400;

/**
 * Trial: a placeholder that types each example, holds it, erases it, and moves to the next, in a
 * loop. Still (the first example) while `active` is false or the person prefers reduced motion.
 */
export function useTypingPlaceholder(examples: readonly string[], active: boolean): string {
  const [text, setText] = useState(examples[0] ?? '');
  useEffect(() => {
    const still = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (!active || still || examples.length === 0) {
      setText(examples[0] ?? '');
      return;
    }
    let at = 0;
    let length = 0;
    let erasing = false;
    let timer = 0;
    const tick = () => {
      const word = examples[at] ?? '';
      if (!erasing) {
        length += 1;
        setText(word.slice(0, length));
        if (length >= word.length) {
          erasing = true;
          timer = window.setTimeout(tick, HOLD_MS);
          return;
        }
        timer = window.setTimeout(tick, TYPE_MS);
        return;
      }
      length -= 1;
      setText(word.slice(0, length));
      if (length <= 0) {
        erasing = false;
        at = (at + 1) % examples.length;
      }
      timer = window.setTimeout(tick, length <= 0 ? TYPE_MS * 4 : ERASE_MS);
    };
    setText('');
    timer = window.setTimeout(tick, TYPE_MS * 4);
    return () => window.clearTimeout(timer);
  }, [examples, active]);
  return text;
}

import { type RefObject, useEffect, useState } from 'react';

/**
 * With a mouse or pen, where the deputy's eyes look: towards the pointer, up, down and sideways
 * (the panda eases them there). Undefined with no pointer (touch, or it left the window), so he
 * keeps his pose's own look. `mirrored`: the art is flipped, so the screen's left is his +x.
 */
export function useGaze(
  deputy: RefObject<HTMLElement | null>,
  { mirrored = false }: { mirrored?: boolean } = {},
): [number, number] | undefined {
  const [gaze, setGaze] = useState<[number, number] | undefined>(undefined);
  useEffect(() => {
    let frame = 0;
    const onMove = (event: PointerEvent) => {
      if (event.pointerType === 'touch') return;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const box = deputy.current?.getBoundingClientRect();
        if (!box || box.width === 0) return;
        // From his eyes, about a third of the way down the art.
        const dx = event.clientX - (box.left + box.width / 2);
        const dy = event.clientY - (box.top + box.height * 0.32);
        const reach = Math.max(1, Math.hypot(dx, dy));
        const pull = Math.min(1, reach / 240);
        setGaze([((mirrored ? -dx : dx) / reach) * 12 * pull, (dy / reach) * 7 * pull]);
      });
    };
    const onLeave = () => setGaze(undefined);
    window.addEventListener('pointermove', onMove);
    document.documentElement.addEventListener('pointerleave', onLeave);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('pointermove', onMove);
      document.documentElement.removeEventListener('pointerleave', onLeave);
    };
  }, [deputy, mirrored]);
  return gaze;
}

import { useRef } from 'react';
import { Panda } from '@/components/deputy/panda.tsx';
import { useGaze } from '@/components/deputy/use-gaze.ts';

/** Down at the box, while the person writes in it. */
const AT_THE_BOX: [number, number] = [0, 7];

/**
 * #1217: the deputy on the chat's first screen, as on the Dashboard: he breathes, blinks, waves and
 * looks at the pointer, and at the box while the person writes. Still under reduced motion.
 */
export function ChatDeputy({ writing }: { writing: boolean }) {
  const deputy = useRef<HTMLDivElement>(null);
  const gaze = useGaze(deputy, { mirrored: true });
  const look = writing ? AT_THE_BOX : gaze;
  return (
    <div
      ref={deputy}
      // At night a thin light edge, so his black never melts into the dark.
      className="motion-safe:animate-ats-bob in-data-[mode=night]:[filter:drop-shadow(0_0_1px_rgb(243_239_230/0.95))_drop-shadow(0_0_1px_rgb(243_239_230/0.95))_drop-shadow(0_0_6px_rgb(243_239_230/0.18))]"
    >
      <Panda
        pose="magic"
        alive
        wave
        {...(look ? { look } : {})}
        // As large as the window's height gives room for, above the box and the questions.
        className="size-[clamp(4.5rem,calc(100dvh-31rem),9.5rem)] -scale-x-100 md:size-[clamp(5.25rem,calc(100dvh-38rem),13.75rem)]"
      />
    </div>
  );
}

/**
 * His face alone, small and still, beside each answer. A picture of him, not the drawing: that is
 * over a hundred shapes, once for every answer (test/deputy-face.test.tsx keeps the two the same).
 */
export function DeputyFace() {
  return (
    <img
      src="/deputy/face.svg"
      alt=""
      width={32}
      height={32}
      data-keep-day=""
      className="block size-8 shrink-0 rounded-full bg-blue-soft max-[379px]:hidden"
    />
  );
}

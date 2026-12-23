import { describe, expect, it } from 'vitest';
import { ASSISTANT_THEMES } from '../src/components/landing/brand-logos.ts';
import { copy } from '../src/copy/index.ts';

const { asks, demo } = copy.landing.integrations;

describe('the integrations strip', () => {
  it('asks, for each app the chat demo shows, exactly what its chat asks', () => {
    // The strip lights the chip of the app on screen in the chat below it: the two must match.
    ASSISTANT_THEMES.forEach((theme, index) => {
      const chip = asks.find((a) => a.app === theme.name);
      expect(chip, `a chip for ${theme.name}`).toBeDefined();
      expect(chip?.ask).toBe(demo.chats[index]?.ask);
    });
  });
});

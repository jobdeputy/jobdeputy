import { describe, expect, it } from 'vitest';
import { siteCsp } from '../src/web-csp.js';

describe('siteCsp', () => {
  it('allows only the site’s own files, and nothing inline', () => {
    const csp = siteCsp();
    for (const rule of [
      "default-src 'self'",
      "script-src 'self'",
      "style-src 'self'",
      "connect-src 'self'",
      "object-src 'none'",
      "frame-ancestors 'none'",
    ]) {
      expect(csp.split('; ')).toContain(rule);
    }
    expect(csp).not.toContain('unsafe-');
  });

  it('lets the app call the origins it is given, and widens nothing else', () => {
    const csp = siteCsp(['https://a.example', 'https://b.example']);
    expect(csp).toBe(
      siteCsp().replace(
        "connect-src 'self'",
        "connect-src 'self' https://a.example https://b.example",
      ),
    );
  });
});

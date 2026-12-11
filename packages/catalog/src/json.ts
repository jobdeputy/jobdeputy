import { FeedFormatError } from './feeds.js';

/**
 * #392: checks for a feed's untrusted JSON, for the readers of the platforms only the catalog
 * reads (gem.ts, rippling.ts), as feeds.ts checks its own. Not exported from the package.
 */

export type Json = Record<string, unknown>;

export const isObject = (v: unknown): v is Json =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

export const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

/** A string with something in it, or none. */
export const filled = (v: unknown): string | undefined =>
  typeof v === 'string' && v.trim() !== '' ? v : undefined;

/**
 * #395, #396, #397: over `max` bytes in UTF-8, checked before a body is parsed. A string's length is at
 * most its byte count, so most bodies need no count.
 */
export function overBytes(text: string, max: number): boolean {
  if (text.length > max) return true;
  if (text.length * 3 <= max) return false;
  return new TextEncoder().encode(text).byteLength > max;
}

export function parseJson(body: string): unknown {
  try {
    return JSON.parse(body);
  } catch {
    throw new FeedFormatError('The feed is not valid JSON');
  }
}

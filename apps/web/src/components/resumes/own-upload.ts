import { useCallback, useState } from 'react';
import { type Document, isUnusable } from '@/lib/api/documents.ts';

/** This tab's: a reload, or another page and back, doesn't forget them. */
const KEY = 'jobdeputy.own-uploads';

function read(): readonly string[] {
  try {
    const kept: unknown = JSON.parse(sessionStorage.getItem(KEY) ?? '[]');
    return Array.isArray(kept) ? kept.filter((id) => typeof id === 'string') : [];
  } catch {
    return [];
  }
}

/**
 * #1267: the résumés the person said they wrote themselves (their IDs, the latest last), each to
 * become the default once it is ready.
 */
export function useOwnUploads() {
  const [ids, setIds] = useState(read);
  const keep = useCallback((next: readonly string[]) => {
    try {
      sessionStorage.setItem(KEY, JSON.stringify(next));
    } catch {
      // Storage refused (private mode): remembered while the page is open.
    }
    setIds(next);
  }, []);
  return [ids, keep] as const;
}

/**
 * Those still being checked, else (none is) the one to make the default: the latest that is
 * ready. One rejected or deleted meanwhile is passed over.
 */
export function ownUploads(ids: readonly string[], list: readonly Document[]) {
  const mine = ids.flatMap((id) => list.find((each) => each.documentId === id) ?? []);
  const checking = mine.filter((each) => each.status !== 'ready' && !isUnusable(each));
  const ready = mine.filter((each) => each.status === 'ready');
  // A scan or a picture has no words to write from: tailoring would refuse it as the default.
  const readable = ready.filter((each) => !each.text?.noText);
  return {
    checking: checking.at(-1),
    next: checking.length === 0 ? (readable.at(-1) ?? ready.at(-1)) : undefined,
  };
}

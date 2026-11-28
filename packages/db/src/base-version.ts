import type { Document } from './document-repository.js';
import type { GeneratedDocument } from './tailoring-repository.js';

/**
 * #124: whether a tailored version was made from the base résumé as it is now: the same upload
 * and file (its ETag), and, when the user edited the base's structure, made after that edit
 * (the edit keeps the file, so its ETag alone can't tell).
 */
export function madeFromCurrentBase(
  version: Pick<GeneratedDocument, 'baseDocumentId' | 'createdAt' | 'tailoring'>,
  base: Pick<Document, 'documentId' | 'eTag' | 'structured'> | undefined,
): boolean {
  const made = version.tailoring.baseETag;
  if (!base || made === undefined || base.eTag !== made) return false;
  if (version.baseDocumentId !== base.documentId) return false;
  const read = version.tailoring.baseAt ?? version.createdAt;
  return !base.structured?.edited || read >= base.structured.createdAt;
}

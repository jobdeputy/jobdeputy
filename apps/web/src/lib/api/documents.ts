import {
  type CreateDocumentInput,
  createDocumentInput,
  DOCUMENT_TYPES,
  type DocumentContentType,
  type DocumentStatus,
  MAX_UPLOAD_BYTES,
} from '@jobdeputy/shared/documents';
import type { StructuredResume } from '@jobdeputy/shared/resume';
import { useQuery } from '@tanstack/react-query';
import { type ApiClient, ApiError, isFinal, type UploadForm, useApi } from './index.ts';

/**
 * A résumé as the API shows it (apps/api/src/documents.ts `view`): after the upload, the server
 * checks it for malware (`pending`), then reads its text (`processing`), and it is `ready`; or it
 * is `rejected` (it failed the scan and was deleted) or `failed` (it could not be used), with the
 * reason in `error`, in the person's words.
 */
export interface Document {
  documentId: string;
  title: string;
  fileName: string;
  format: 'pdf' | 'docx';
  status: DocumentStatus;
  isDefault: boolean;
  version: number;
  sizeBytes?: number;
  error?: string;
  /** Once read: `noText`, a scan or a picture, with no words to tailor from. */
  text?: { noText: boolean };
  createdAt: string;
}

/** The API's answer to starting an upload: the new résumé, and the form to send its file to. */
export interface StartedUpload {
  document: Document;
  upload: UploadForm;
}

/** How often a résumé being checked is asked about again. */
export const CHECK_EVERY_MS = 2000;

/** The server couldn't use it (failed the scan, or couldn't be read). */
export function isUnusable(document: Pick<Document, 'status'>): boolean {
  return document.status === 'rejected' || document.status === 'failed';
}

/** Whether the server is still working on it (checking it, or reading it). */
export function isChecking(document: Pick<Document, 'status'>): boolean {
  return document.status === 'pending' || document.status === 'processing';
}

/** Résumés whose file this page sent since it loaded: their `pending` is known to be the scan. */
const uploadedHere = new Set<string>();

/** Notes that this résumé's file was sent from this page. */
export function markUploadedHere(documentId: string): void {
  uploadedHere.add(documentId);
}

/**
 * Whether this résumé's file was sent from this page: only then is its `pending` known to be the
 * scan (the server shows the same for an upload that never came; it forgets those within a day).
 */
export function wasUploadedHere(documentId: string): boolean {
  return uploadedHere.has(documentId);
}

/**
 * The résumé the set-up shows from what is saved (newest first): the newest one whose file was
 * sent from this page, ready or being checked (what the person just did); else a ready one (the default
 * first); else one being read; else the newest the server couldn't use, so the person knows. Any
 * other `pending` one is left out: the server shows the same for a file being scanned and for an
 * upload that never came (a closed tab; it forgets those after a day), so the step can't tell.
 */
export function startingDocument(
  saved: readonly Document[],
  sentHere: ReadonlySet<string> = uploadedHere,
): Document | null {
  const known = saved.filter(
    (document) => document.status !== 'pending' || sentHere.has(document.documentId),
  );
  const ready = known.filter((document) => document.status === 'ready');
  return (
    known.find((document) => sentHere.has(document.documentId) && !isUnusable(document)) ??
    ready.find((document) => document.isDefault) ??
    ready[0] ??
    known.find(isChecking) ??
    known[0] ??
    null
  );
}

/** The file picker's types: each type's extension and its MIME type, as the API pairs them. */
export const ACCEPT = Object.entries(DOCUMENT_TYPES)
  .flatMap(([type, { extension }]) => [extension, type])
  .join(',');

/**
 * Why this file can't be a résumé, before anything is sent: not a PDF or DOCX, empty, over the
 * API's 5 MB, or a name the API refuses. Otherwise what to start its upload with.
 */
export function checkFile(
  file: Pick<File, 'name' | 'size' | 'type'>,
):
  | { ok: true; input: CreateDocumentInput }
  | { ok: false; reason: 'type' | 'empty' | 'size' | 'name' } {
  const contentType = contentTypeOf(file);
  if (!contentType) return { ok: false, reason: 'type' };
  if (file.size === 0) return { ok: false, reason: 'empty' };
  if (file.size > MAX_UPLOAD_BYTES) return { ok: false, reason: 'size' };
  const input = createDocumentInput.safeParse({ fileName: file.name, contentType });
  return input.success ? { ok: true, input: input.data } : { ok: false, reason: 'name' };
}

/**
 * The file's type by its extension, the way the API pairs them. The browser's own type is only a
 * guess from the same extension (and is empty on some systems), so the extension decides.
 */
function contentTypeOf(file: Pick<File, 'name'>): DocumentContentType | null {
  const name = file.name.toLowerCase();
  for (const [type, { extension }] of Object.entries(DOCUMENT_TYPES)) {
    if (name.endsWith(extension)) return type as DocumentContentType;
  }
  return null;
}

/**
 * The signed-in person's résumés, newest first (as the API lists them), read afresh each time a
 * screen using them opens: kept only while one is open (a copy kept from before could show a
 * résumé removed meanwhile, or one at an old stage).
 */
export function useDocuments() {
  const api = useApi();
  return useQuery({
    ...documentsQuery(api),
    retry: (failures, error) =>
      failures < 1 && error instanceof ApiError && error.kind === 'offline',
  });
}

export function documentsQuery(api: ApiClient) {
  return {
    queryKey: ['documents'],
    // Kept only while a screen shows them (see useDocuments), whoever asks for them; read when it
    // opens, not again on returning to the tab or the network (only the opening read is used).
    gcTime: 0,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    queryFn: async () =>
      (await api.request<{ documents: Document[] }>('GET', '/me/documents')).documents,
  };
}

/**
 * When to ask about a followed résumé again: while the server is still checking it, unless asking
 * again can't help (signed out, account closed, or the résumé is gone). False: not again.
 */
export function nextCheck(
  { data, error }: { data: Document | undefined; error: unknown },
  every: number,
): number | false {
  if (isFinal(error) || (error instanceof ApiError && error.kind === 'not-found')) return false;
  return data && isChecking(data) ? every : false;
}

/**
 * One résumé (none: nothing to follow), asked about again every 2 s while the server is still
 * checking it. A failed read keeps the last answer on screen and is asked again on the next beat,
 * unless asking again can't help (signed out, account closed, or the résumé is gone).
 */
export function useDocument(initial: Document | null, checkEvery = CHECK_EVERY_MS) {
  const api = useApi();
  const documentId = initial?.documentId;
  return useQuery({
    queryKey: ['documents', documentId ?? 'none'],
    queryFn: () => api.request<Document>('GET', `/me/documents/${documentId}`),
    // Kept only while followed, as the list is: a screen that opens again starts from a fresh list.
    gcTime: 0,
    enabled: initial !== null,
    initialData: initial ?? undefined,
    // A done résumé doesn't change by itself, so the list's copy stands; one being checked is read.
    staleTime: (query) => (query.state.data && isChecking(query.state.data) ? 0 : Infinity),
    refetchInterval: ({ state }) => nextCheck(state, checkEvery),
    // Polled: a failed read is simply asked again on the next beat.
    retry: false,
  });
}

/** #124: a base résumé's structured copy (made on its first Tailor), as the API gives it. */
export interface StructuredCopy {
  resume: StructuredResume;
  edited: boolean;
  /** Sent back with an edit: a save made since is a conflict, never overwritten. */
  savedAt: string;
}

/** Outside `['documents']`: the list's cancellations never cancel this read. */
export const structuredKey = (documentId: string) => ['structured', documentId] as const;

/** #124: `GET /me/documents/{id}/structured` (409 `not_structured` before its first Tailor). */
export function getStructured(api: ApiClient, documentId: string) {
  return api.request<StructuredCopy>('GET', `/me/documents/${documentId}/structured`);
}

/** #124: `PUT /me/documents/{id}/structured`: the user's own edit (409 `structured_changed`). */
export function saveStructured(
  api: ApiClient,
  documentId: string,
  resume: StructuredResume,
  savedAt: string,
) {
  return api.request<StructuredCopy>('PUT', `/me/documents/${documentId}/structured`, {
    resume,
    savedAt,
  });
}

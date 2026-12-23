import {
  DeleteObjectsCommand,
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { createPresignedPost } from '@aws-sdk/s3-presigned-post';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import {
  AccountRepository,
  type Document,
  DocumentLimitError,
  DocumentRepository,
  documentClient,
  VersionConflictError,
} from '@jobdeputy/db';
import {
  callerFromEvent,
  createDocumentInput,
  createLogger,
  DOCUMENT_TYPES,
  DOWNLOAD_URL_SECONDS,
  documentId as documentIdSchema,
  documentKeys,
  editedStructuredKey,
  editStructuredBody,
  type HttpResponse,
  json,
  MAX_DOCUMENTS,
  MAX_UPLOAD_BYTES,
  parseJsonBody,
  problem,
  type StructuredResume,
  setRequestKeys,
  structuredResume,
  UPLOAD_URL_SECONDS,
  updateDocumentInput,
  validationProblem,
} from '@jobdeputy/shared';
import type { APIGatewayProxyEventV2WithJWTAuthorizer, Context } from 'aws-lambda';
import { ulid } from 'ulid';
import { refuseWritesWhileDeleting } from './account-guard.js';
import { type UserAudit, userAudit } from './audited.js';
import { concurrentUpdateProblem } from './errors.js';
import { suggestionsFrom } from './resume-suggestions.js';

const logger = createLogger('api-documents');

export interface Upload {
  url: string;
  fields: Record<string, string>;
}

/** #479: how long a ready résumé counts as still being read for its suggestions. */
export const SUGGESTIONS_WAIT_MS = 3 * 60_000;

export interface DocumentsDeps {
  repo: Pick<
    DocumentRepository,
    'list' | 'get' | 'create' | 'rename' | 'setDefault' | 'delete' | 'saveEditedStructured'
  >;
  /** #124: a résumé's structured copy (JSON), read and written under DERIVED_PREFIX. */
  readJson: (key: string) => Promise<unknown>;
  writeJson: (key: string, body: unknown) => Promise<void>;
  /** A browser POST that S3 accepts only for this key, type, and size, for 5 minutes. */
  presignUpload: (key: string, contentType: string) => Promise<Upload>;
  /** A 5-minute download link, sent as an attachment. */
  presignDownload: (key: string, fileName: string) => Promise<string>;
  deleteFiles: (keys: string[]) => Promise<void>;
  newId: () => string;
  /** #479: the time now (a test sets it). */
  now?: () => Date;
  isBeingDeleted: (userId: string) => Promise<boolean>;
  /** Every change is recorded in the user's audit history, in the same transaction (T06d). */
  audit: UserAudit;
}

function s3Deps(
  bucket: string,
): Pick<
  DocumentsDeps,
  'presignUpload' | 'presignDownload' | 'deleteFiles' | 'readJson' | 'writeJson'
> {
  const s3 = new S3Client({});
  return {
    presignUpload: async (key, contentType) =>
      createPresignedPost(s3, {
        Bucket: bucket,
        Key: key,
        // S3 itself enforces these; nothing else can be uploaded with this form.
        Conditions: [
          ['content-length-range', 1, MAX_UPLOAD_BYTES],
          ['eq', '$Content-Type', contentType],
        ],
        Fields: { 'Content-Type': contentType },
        Expires: UPLOAD_URL_SECONDS,
      }),
    presignDownload: async (key, fileName) =>
      getSignedUrl(
        s3,
        new GetObjectCommand({
          Bucket: bucket,
          Key: key,
          ResponseContentDisposition: attachment(fileName),
        }),
        { expiresIn: DOWNLOAD_URL_SECONDS },
      ),
    readJson: async (key) => {
      const res = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
      return JSON.parse((await res.Body?.transformToString()) ?? 'null');
    },
    writeJson: async (key, body) => {
      await s3.send(
        new PutObjectCommand({
          Bucket: bucket,
          Key: key,
          Body: JSON.stringify(body),
          ContentType: 'application/json',
        }),
      );
    },
    deleteFiles: async (keys) => {
      await s3.send(
        new DeleteObjectsCommand({
          Bucket: bucket,
          Delete: { Objects: keys.map((Key) => ({ Key })), Quiet: true },
        }),
      );
    },
  };
}

/**
 * The download's Content-Disposition: an attachment under its file name. Plain ASCII for old
 * clients (anything else, and quotes, become `_`), and the real name in UTF-8 (RFC 6266 /
 * RFC 5987 `filename*`), so "Résumé.pdf" saves as itself.
 */
export function attachment(fileName: string): string {
  const ascii = fileName.replace(/[^\x20-\x7e]|["\\]/g, '_');
  // A lone surrogate can't be encoded (encodeURIComponent throws): it becomes U+FFFD.
  const whole = fileName.replace(
    /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g,
    '\uFFFD',
  );
  const utf8 = encodeURIComponent(whole).replace(
    /['()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  return `attachment; filename="${ascii}"; filename*=UTF-8''${utf8}`;
}

/** Also the MCP server's (#122), which calls this feature's routes in-process. */
export function defaultDeps(): DocumentsDeps {
  const {
    DOCUMENTS_TABLE_NAME,
    DOCUMENTS_BUCKET_NAME,
    USERS_TABLE_NAME,
    AUDIT_TABLE_NAME,
    USAGE_TABLE_NAME,
  } = process.env;
  if (
    !DOCUMENTS_TABLE_NAME ||
    !DOCUMENTS_BUCKET_NAME ||
    !USERS_TABLE_NAME ||
    !AUDIT_TABLE_NAME ||
    !USAGE_TABLE_NAME
  ) {
    throw new Error('Table and bucket names must be set');
  }
  const client = documentClient();
  const account = new AccountRepository(client, USERS_TABLE_NAME);
  return {
    repo: new DocumentRepository(client, DOCUMENTS_TABLE_NAME, undefined, USAGE_TABLE_NAME),
    ...s3Deps(DOCUMENTS_BUCKET_NAME),
    newId: ulid,
    isBeingDeleted: (userId) => account.isBeingDeleted(userId),
    audit: userAudit(AUDIT_TABLE_NAME, ulid),
  };
}

/** What the API shows: no storage keys, internal fields, or S3 paths. */
function view(d: Document) {
  return {
    documentId: d.documentId,
    title: d.title,
    fileName: d.fileName,
    format: d.format,
    status: d.status,
    isDefault: d.isDefault,
    version: d.version,
    ...(d.sizeBytes !== undefined ? { sizeBytes: d.sizeBytes } : {}),
    ...(d.parsed
      ? {
          text: {
            ...(d.parsed.pageCount !== undefined ? { pageCount: d.parsed.pageCount } : {}),
            charCount: d.parsed.charCount,
            noText: d.parsed.noText,
            truncated: d.parsed.truncated,
          },
        }
      : {}),
    ...(d.error ? { error: d.error } : {}),
    createdAt: d.createdAt,
    updatedAt: d.updatedAt,
  };
}

/**
 * The document's structured copy (#124), or undefined when it has none: not ready, made for an
 * older file, or its file gone for good or unreadable. A passing S3 error is thrown (500, try
 * again), never said as "tailor first". #273: also get_tailoring_packet's.
 */
export async function structuredOf(doc: Document, deps: Pick<DocumentsDeps, 'readJson'>) {
  const cache = doc.structured;
  if (doc.status !== 'ready' || !cache || cache.eTag !== doc.eTag) return undefined;
  const resume = structuredResume.safeParse(
    await deps.readJson(cache.s3Key).catch((error: unknown) => {
      if (['NoSuchKey', 'AccessDenied', 'SyntaxError'].includes((error as Error).name)) {
        return undefined;
      }
      throw error;
    }),
  );
  return resume.success ? resume.data : undefined;
}

/** #159: an education entry as the extension gets it: no entry ID, nothing else. */
function educationView(entry: StructuredResume['education'][number]) {
  return {
    school: entry.school,
    ...(entry.degree ? { degree: entry.degree } : {}),
    ...(entry.field ? { field: entry.field } : {}),
    ...(entry.start ? { start: entry.start } : {}),
    ...(entry.end ? { end: entry.end } : {}),
  };
}

/** #124: no structured copy to edit yet (made on the first Tailor), or the file changed. */
const notStructured = (requestId: string) =>
  problem(409, 'Not structured yet', {
    detail: 'Tailor a résumé once first: that reads this one into sections you can edit.',
    code: 'not_structured',
    requestId,
  });

const titleOf = (fileName: string) => fileName.replace(/\.(pdf|docx)$/i, '');

type Event = APIGatewayProxyEventV2WithJWTAuthorizer;

/** The caller's own résumés (T05c). The user is always the token's `sub`. */
export async function route(event: Event, deps: DocumentsDeps): Promise<HttpResponse> {
  const requestId = event.requestContext.requestId;
  const caller = callerFromEvent(event);
  if (!caller) return problem(401, 'Unauthorized', { requestId });
  const { userId } = caller;
  const blocked = await refuseWritesWhileDeleting(
    event.routeKey,
    userId,
    deps.isBeingDeleted,
    requestId,
  );
  if (blocked) return blocked;
  const notFound = () => problem(404, 'Not found', { requestId });

  const raw = () => parseJsonBody(event.body, event.isBase64Encoded);
  const id = () => documentIdSchema.safeParse(event.pathParameters?.documentId);

  try {
    switch (event.routeKey) {
      case 'POST /me/documents': {
        const body = raw();
        if (body === undefined) return problem(400, 'Body must be valid JSON', { requestId });
        const input = createDocumentInput.safeParse(body);
        if (!input.success) return validationProblem(input.error, requestId);
        const documentId = deps.newId();
        const s3Key = documentKeys(userId, documentId).original;
        let doc: Document;
        try {
          // Counted, and made the default if it is the first, exactly: see the repository.
          doc = await deps.repo.create(
            {
              userId,
              documentId,
              title: titleOf(input.data.fileName),
              fileName: input.data.fileName,
              mimeType: input.data.contentType,
              format: DOCUMENT_TYPES[input.data.contentType].format,
              s3Key,
            },
            deps.audit(
              'document.upload_started',
              { type: 'document', id: documentId },
              'Résumé upload started',
            ),
            MAX_DOCUMENTS,
          );
        } catch (error) {
          if (!(error instanceof DocumentLimitError)) throw error;
          return problem(422, 'Document limit reached', {
            detail: `You can keep at most ${MAX_DOCUMENTS} résumés. Delete one first.`,
            requestId,
          });
        }
        const upload = await deps.presignUpload(s3Key, input.data.contentType);
        logger.info('Upload started', { documentId });
        return json(201, {
          document: view(doc),
          upload: { ...upload, maxBytes: MAX_UPLOAD_BYTES, expiresInSeconds: UPLOAD_URL_SECONDS },
        });
      }
      // #479: what the résumé says, for the set-up's second screen. Read from the newest uploaded
      // résumé (the default first); `reading` while it is still being scanned or read.
      case 'GET /me/profile/suggestions': {
        const now = deps.now ?? (() => new Date());
        const uploads = (await deps.repo.list(userId))
          .filter((doc) => doc.origin === 'uploaded')
          .sort(
            (a, b) =>
              Number(b.isDefault) - Number(a.isDefault) || b.createdAt.localeCompare(a.createdAt),
          );
        const doc = uploads[0];
        if (!doc || doc.status === 'rejected' || doc.status === 'failed') {
          return json(200, { status: 'none' });
        }
        if (doc.status !== 'ready') return json(200, { status: 'reading' });
        const resume = await structuredOf(doc, deps);
        if (resume && doc.structured) {
          return json(200, {
            ...suggestionsFrom(resume, now()),
            // #479: where the set-up saves experience and education edits back (the copy's own
            // edit route), and the copy as read, so a save made since is never overwritten.
            documentId: doc.documentId,
            savedAt: doc.structured.createdAt,
          });
        }
        // Ready but not read yet: the worker reads it within a minute or two; past that (or
        // with no text to read) there is nothing to suggest.
        const waiting =
          !doc.parsed?.noText && now().getTime() - Date.parse(doc.updatedAt) < SUGGESTIONS_WAIT_MS;
        return json(200, { status: waiting ? 'reading' : 'none' });
      }
      case 'GET /me/documents': {
        const docs = await deps.repo.list(userId);
        docs.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
        return json(200, { documents: docs.map(view) });
      }
      case 'GET /me/documents/{documentId}': {
        const parsed = id();
        if (!parsed.success) return validationProblem(parsed.error, requestId);
        const doc = await deps.repo.get(userId, parsed.data);
        if (!doc) return notFound();
        // Only clean, processed files can be downloaded.
        const downloadUrl =
          doc.status === 'ready' ? await deps.presignDownload(doc.s3Key, doc.fileName) : undefined;
        return json(200, { ...view(doc), ...(downloadUrl ? { downloadUrl } : {}) });
      }
      // #124: the base résumé's structured copy (made on its first Tailor), to edit it.
      case 'GET /me/documents/{documentId}/structured': {
        const parsed = id();
        if (!parsed.success) return validationProblem(parsed.error, requestId);
        const doc = await deps.repo.get(userId, parsed.data);
        if (!doc) return notFound();
        const resume = await structuredOf(doc, deps);
        const cache = doc.structured;
        if (!resume || !cache) return notStructured(requestId);
        return json(200, {
          resume,
          edited: cache.edited === true,
          // The copy as read: sent back with an edit, so a save made since is never overwritten.
          savedAt: cache.createdAt,
        });
      }
      case 'GET /me/documents/{documentId}/education': {
        // #159 (decision 0020, amended): only the education entries of one of the caller's own
        // résumés (the extension asks for the default's), to fill a form's education rows;
        // nothing else of the résumé. None until a structured copy exists.
        const parsed = id();
        if (!parsed.success) return validationProblem(parsed.error, requestId);
        const doc = await deps.repo.get(userId, parsed.data);
        if (!doc) return notFound();
        const resume = await structuredOf(doc, deps);
        return json(200, { education: (resume?.education ?? []).map(educationView) });
      }
      case 'PUT /me/documents/{documentId}/structured': {
        const parsed = id();
        if (!parsed.success) return validationProblem(parsed.error, requestId);
        const body = editStructuredBody.safeParse(raw());
        if (!body.success) return validationProblem(body.error, requestId);
        const doc = await deps.repo.get(userId, parsed.data);
        if (!doc) return notFound();
        const cache = doc.structured;
        if (doc.status !== 'ready' || !cache || !doc.eTag || cache.eTag !== doc.eTag) {
          return notStructured(requestId);
        }
        // Its own key (the worker never writes it), then the record, only while still this file.
        const key = editedStructuredKey(userId, doc.documentId, doc.eTag, deps.newId());
        await deps.writeJson(key, body.data.resume);
        const savedAt = new Date().toISOString();
        let saved: boolean;
        try {
          saved = await deps.repo.saveEditedStructured(
            userId,
            doc.documentId,
            // The user's own words: the model's reading figures don't describe them.
            {
              s3Key: key,
              eTag: doc.eTag,
              promptVersion: 'user-edit',
              coverage: 1,
              rejections: 0,
              createdAt: savedAt,
              edited: true,
            },
            body.data.savedAt,
            deps.audit(
              'document.structured_edited',
              { type: 'document', id: doc.documentId },
              'Résumé edited',
            ),
          );
        } catch (error) {
          // Not saved: this save's own file goes too, never left without a record.
          await deps.deleteFiles([key]);
          throw error;
        }
        if (!saved) {
          // Changed meanwhile (another edit, a new file): this save's own file is removed.
          await deps.deleteFiles([key]);
          return problem(409, 'Changed elsewhere', {
            detail: 'This résumé was changed elsewhere. Reload, then try again.',
            code: 'structured_changed',
            requestId,
          });
        }
        // The copy it replaces (the model's, or an earlier edit) is no longer read: removed. The
        // save stands even if this fails (a file left over is harmless; the account's deletion
        // takes it).
        await deps.deleteFiles([cache.s3Key]).catch((error: unknown) => {
          logger.warn('Edited, but the replaced copy was not removed', {
            documentId: doc.documentId,
            error: (error as Error).name,
          });
        });
        return json(200, { resume: body.data.resume, edited: true, savedAt });
      }
      case 'PUT /me/documents/{documentId}': {
        const parsed = id();
        if (!parsed.success) return validationProblem(parsed.error, requestId);
        const body = raw();
        if (body === undefined) return problem(400, 'Body must be valid JSON', { requestId });
        const input = updateDocumentInput.safeParse(body);
        if (!input.success) return validationProblem(input.error, requestId);
        let doc: Document | undefined;
        let version = input.data.version;
        if (input.data.title !== undefined) {
          doc = await deps.repo.rename(
            userId,
            parsed.data,
            input.data.title,
            version,
            deps.audit('document.renamed', { type: 'document', id: parsed.data }, 'Résumé renamed'),
          );
          if (!doc) return notFound();
          version = doc.version;
        }
        if (input.data.isDefault) {
          doc = await deps.repo.setDefault(
            userId,
            parsed.data,
            version,
            deps.audit(
              'document.default_changed',
              { type: 'document', id: parsed.data },
              'Default résumé changed',
            ),
          );
          if (!doc) return notFound();
        }
        return json(200, view(doc as Document));
      }
      case 'DELETE /me/documents/{documentId}': {
        const parsed = id();
        if (!parsed.success) return validationProblem(parsed.error, requestId);
        const doc = await deps.repo.delete(
          userId,
          parsed.data,
          deps.audit('document.deleted', { type: 'document', id: parsed.data }, 'Résumé deleted'),
        );
        if (!doc) return notFound();
        // #51: and its structured copy, made on the first Tailor click (tailored versions keep
        // their own files; they were made from this one and stay until their company's limit).
        await deps.deleteFiles([
          doc.s3Key,
          documentKeys(userId, doc.documentId).text,
          ...(doc.structured ? [doc.structured.s3Key] : []),
        ]);
        return { statusCode: 204, headers: {}, body: '' };
      }
      default:
        return notFound();
    }
  } catch (error) {
    if (error instanceof VersionConflictError) {
      return problem(409, 'Conflict', {
        detail: 'This was changed elsewhere. Reload, then try again.',
        requestId,
      });
    }
    throw error;
  }
}

let deps: DocumentsDeps | undefined;

export async function handler(event: Event, context: Context): Promise<HttpResponse> {
  logger.addContext(context);
  // #164: API Gateway's requestId (what the app shows and a report carries) on every line,
  // the helpers' loggers' too.
  setRequestKeys({ apiRequestId: event.requestContext.requestId });
  try {
    deps ??= defaultDeps();
    return await route(event, deps);
  } catch (error) {
    const busy = concurrentUpdateProblem(error, event.requestContext.requestId);
    if (busy) {
      logger.warn('Concurrent update after retries', { error: error as Error });
      return busy;
    }
    logger.error('Unhandled error', { error: error as Error });
    return problem(500, 'Internal error', { requestId: event.requestContext.requestId });
  }
}

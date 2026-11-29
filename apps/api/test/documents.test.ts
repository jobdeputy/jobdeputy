import { type Document, DocumentLimitError, VersionConflictError } from '@jobdeputy/db';
import type { APIGatewayProxyEventV2WithJWTAuthorizer } from 'aws-lambda';
import { describe, expect, it, vi } from 'vitest';
import { attachment, type DocumentsDeps, route } from '../src/documents.js';

const ID = '01J8ZQ4Y3N5W6X7Y8Z9A0B1C2D';
const PDF = 'application/pdf';

function event(
  routeKey: string,
  extra: Record<string, unknown> = {},
  sub: string | null = 'user-a',
) {
  return {
    routeKey,
    requestContext: {
      requestId: 'req-1',
      ...(sub ? { authorizer: { jwt: { claims: { sub, username: `${sub}-n` } } } } : {}),
    },
    isBase64Encoded: false,
    ...extra,
  } as unknown as APIGatewayProxyEventV2WithJWTAuthorizer;
}

const doc = (over: Partial<Document> = {}): Document => ({
  userId: 'user-a',
  documentId: ID,
  type: 'document',
  kind: 'resume',
  origin: 'uploaded',
  title: 'cv',
  fileName: 'cv.pdf',
  mimeType: PDF,
  format: 'pdf',
  s3Key: `users/user-a/documents/${ID}/original`,
  status: 'ready',
  isDefault: true,
  version: 1,
  eTag: '"e"',
  parsed: { textS3Key: 'k', pageCount: 1, charCount: 10, noText: false, truncated: false },
  createdAt: '2026-09-28T00:00:00.000Z',
  updatedAt: '2026-09-28T00:00:00.000Z',
  schemaVersion: 1,
  ...over,
});

function deps() {
  const d = {
    audit: vi.fn((name: string, entity: { type: string; id: string }, summary: string) => ({
      table: 'Audit',
      entry: { auditId: 'A', name, entity, actor: 'user' as const, summary },
    })),
    newId: () => ID,
    isBeingDeleted: vi.fn(async () => false),
    presignUpload: vi.fn(async () => ({
      url: 'https://bucket.s3.amazonaws.com/',
      fields: { key: 'k' },
    })),
    presignDownload: vi.fn(async () => 'https://download'),
    deleteFiles: vi.fn(async () => undefined),
    readJson: vi.fn(async (): Promise<unknown> => RESUME),
    writeJson: vi.fn(async () => undefined),
    repo: {
      list: vi.fn(async () => [] as Document[]),
      get: vi.fn(async () => doc() as Document | undefined),
      create: vi.fn(async (f: Partial<Document>) => doc({ ...f, status: 'pending' })),
      rename: vi.fn(async () => doc({ title: 'New', version: 2 }) as Document | undefined),
      setDefault: vi.fn(async () => doc({ version: 3 }) as Document | undefined),
      delete: vi.fn(async () => doc() as Document | undefined),
      saveEditedStructured: vi.fn(async () => true),
    },
  };
  return d as typeof d & DocumentsDeps;
}

const body = (b: unknown) => ({ body: JSON.stringify(b) });

const RESUME = {
  contact: { name: 'Sam Example', links: [] },
  summary: 'Backend engineer.',
  skills: [{ group: 'Languages', items: ['TypeScript'] }],
  experience: [],
  education: [],
  certifications: [],
  projects: [],
};
const STRUCTURED = {
  s3Key: `derived/users/user-a/documents/${ID}/structured-e.json`,
  eTag: '"e"',
  promptVersion: 'structure-resume@v1',
  coverage: 0.9,
  rejections: 0,
  createdAt: '2026-09-28T00:00:00.000Z',
};
const path = { pathParameters: { documentId: ID } };

describe('POST /me/documents', () => {
  it('creates a pending document under the caller and returns a presigned upload', async () => {
    const d = deps();
    const res = await route(
      event('POST /me/documents', body({ fileName: 'Ada CV.pdf', contentType: PDF })),
      d,
    );
    expect(res.statusCode).toBe(201);
    expect(d.repo.create).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: 'user-a',
        s3Key: `users/user-a/documents/${ID}/original`,
        title: 'Ada CV',
        format: 'pdf',
      }),
      { table: 'Audit', entry: expect.objectContaining({ name: 'document.upload_started' }) },
      10,
    );
    expect(d.presignUpload).toHaveBeenCalledWith(`users/user-a/documents/${ID}/original`, PDF);
    const out = JSON.parse(res.body);
    expect(out.document).toMatchObject({ documentId: ID, status: 'pending' });
    expect(out.upload).toMatchObject({ maxBytes: 5 * 1024 * 1024, expiresInSeconds: 300 });
    expect(JSON.stringify(out)).not.toContain('s3Key');
  });

  it('leaves the count and the default to the repository (exact under concurrent uploads)', async () => {
    const d = deps();
    await route(event('POST /me/documents', body({ fileName: 'b.pdf', contentType: PDF })), d);
    const fields = d.repo.create.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(fields).not.toHaveProperty('isDefault');
    expect(d.repo.list).not.toHaveBeenCalled();
  });

  it('refuses an 11th document', async () => {
    const d = deps();
    d.repo.create.mockRejectedValueOnce(new DocumentLimitError());
    const res = await route(
      event('POST /me/documents', body({ fileName: 'b.pdf', contentType: PDF })),
      d,
    );
    expect(res.statusCode).toBe(422);
    expect(JSON.parse(res.body).detail).toBe('You can keep at most 10 résumés. Delete one first.');
    expect(d.presignUpload).not.toHaveBeenCalled();
  });

  it.each([
    ['malformed JSON', { body: '{' }],
    ['an image', body({ fileName: 'a.png', contentType: 'image/png' })],
    ['a mismatched extension', body({ fileName: 'a.docx', contentType: PDF })],
  ])('rejects %s', async (_, extra) => {
    const d = deps();
    expect((await route(event('POST /me/documents', extra), d)).statusCode).toBe(400);
    expect(d.presignUpload).not.toHaveBeenCalled();
  });
});

describe('reading documents', () => {
  it('gives a download link only for ready documents', async () => {
    const d = deps();
    const ready = JSON.parse((await route(event('GET /me/documents/{documentId}', path), d)).body);
    expect(ready.downloadUrl).toBe('https://download');
    expect(ready.text).toEqual({ pageCount: 1, charCount: 10, noText: false, truncated: false });

    for (const status of ['pending', 'processing', 'rejected', 'failed'] as const) {
      d.repo.get.mockResolvedValueOnce(doc({ status }));
      const other = JSON.parse(
        (await route(event('GET /me/documents/{documentId}', path), d)).body,
      );
      expect(other.downloadUrl).toBeUndefined();
    }
  });

  it("returns 404 for another user's or a missing document", async () => {
    const d = deps();
    d.repo.get.mockResolvedValueOnce(undefined);
    expect(
      (await route(event('GET /me/documents/{documentId}', path, 'user-b'), d)).statusCode,
    ).toBe(404);
    expect(d.repo.get).toHaveBeenCalledWith('user-b', ID);
  });

  it('lists newest first without internal fields', async () => {
    const d = deps();
    d.repo.list.mockResolvedValueOnce([
      doc({ documentId: 'A', createdAt: '2026-01-01T00:00:00Z' }),
      doc({ documentId: 'B', createdAt: '2026-02-01T00:00:00Z' }),
    ]);
    const out = JSON.parse((await route(event('GET /me/documents'), d)).body);
    expect(out.documents.map((x: { documentId: string }) => x.documentId)).toEqual(['B', 'A']);
    for (const k of ['userId', 's3Key', 'eTag', 'ttl', 'schemaVersion']) {
      expect(out.documents[0]).not.toHaveProperty(k);
    }
  });

  it('rejects invalid IDs before touching storage', async () => {
    const d = deps();
    const res = await route(
      event('GET /me/documents/{documentId}', { pathParameters: { documentId: '../x' } }),
      d,
    );
    expect(res.statusCode).toBe(400);
    expect(d.repo.get).not.toHaveBeenCalled();
  });
});

describe('account deletion (T12)', () => {
  it('refuses uploads, changes, and deletes while the account is being deleted', async () => {
    const d = deps();
    d.isBeingDeleted.mockResolvedValue(true);
    const upload = await route(
      event('POST /me/documents', body({ fileName: 'a.pdf', contentType: PDF })),
      d,
    );
    expect(upload.statusCode).toBe(410);
    expect(d.presignUpload).not.toHaveBeenCalled();
    expect((await route(event('DELETE /me/documents/{documentId}', path), d)).statusCode).toBe(410);
  });
});

describe('changing documents', () => {
  it('renames and makes default using the version chain', async () => {
    const d = deps();
    const res = await route(
      event('PUT /me/documents/{documentId}', {
        ...path,
        ...body({ version: 1, title: 'New', isDefault: true }),
      }),
      d,
    );
    expect(res.statusCode).toBe(200);
    const audited = (name: string) => ({
      table: 'Audit',
      entry: expect.objectContaining({ name, entity: { type: 'document', id: ID } }),
    });
    expect(d.repo.rename).toHaveBeenCalledWith('user-a', ID, 'New', 1, audited('document.renamed'));
    expect(d.repo.setDefault).toHaveBeenCalledWith(
      'user-a',
      ID,
      2,
      audited('document.default_changed'),
    );
  });

  it('returns 409 on a conflict', async () => {
    const d = deps();
    d.repo.rename.mockRejectedValueOnce(new VersionConflictError(5));
    const res = await route(
      event('PUT /me/documents/{documentId}', { ...path, ...body({ version: 1, title: 'x' }) }),
      d,
    );
    expect(res.statusCode).toBe(409);
  });

  it('deletes the item and both files', async () => {
    const d = deps();
    expect((await route(event('DELETE /me/documents/{documentId}', path), d)).statusCode).toBe(204);
    expect(d.repo.delete).toHaveBeenCalledWith('user-a', ID, {
      table: 'Audit',
      entry: expect.objectContaining({ name: 'document.deleted', summary: 'Résumé deleted' }),
    });
    expect(d.deleteFiles).toHaveBeenCalledWith([
      `users/user-a/documents/${ID}/original`,
      `derived/users/user-a/documents/${ID}/text.txt`,
    ]);
    d.repo.delete.mockResolvedValueOnce(undefined);
    expect((await route(event('DELETE /me/documents/{documentId}', path), d)).statusCode).toBe(404);
  });

  it('deletes its structured copy too, when tailoring made one (#51)', async () => {
    const d = deps();
    const copy = `derived/users/user-a/documents/${ID}/structured-etag1.json`;
    d.repo.delete.mockImplementationOnce(
      async () =>
        ({
          ...(await d.repo.get('user-a', ID)),
          structured: { s3Key: copy },
        }) as never,
    );
    expect((await route(event('DELETE /me/documents/{documentId}', path), d)).statusCode).toBe(204);
    expect(d.deleteFiles).toHaveBeenCalledWith(expect.arrayContaining([copy]));
  });

  it('rejects requests without verified claims', async () => {
    const d = deps();
    expect((await route(event('GET /me/documents', {}, null), d)).statusCode).toBe(401);
    expect(d.repo.list).not.toHaveBeenCalled();
  });
});

describe('the download’s file name', () => {
  it('keeps a plain name as it is', () => {
    expect(attachment('Alex_Morgan_Resume.pdf')).toBe(
      `attachment; filename="Alex_Morgan_Resume.pdf"; filename*=UTF-8''Alex_Morgan_Resume.pdf`,
    );
  });

  it('gives browsers the real name in UTF-8, and old clients a plain one', () => {
    expect(attachment('Résumé (Müller).pdf')).toBe(
      `attachment; filename="R_sum_ (M_ller).pdf"; filename*=UTF-8''R%C3%A9sum%C3%A9%20%28M%C3%BCller%29.pdf`,
    );
  });

  it('never fails on a name with a broken character', () => {
    expect(attachment('\ud800x.pdf')).toBe(
      `attachment; filename="_x.pdf"; filename*=UTF-8''%EF%BF%BDx.pdf`,
    );
  });
});

describe('the base résumé’s structured copy (#124)', () => {
  const get = event('GET /me/documents/{documentId}/structured', path);
  const put = (b: unknown) =>
    event('PUT /me/documents/{documentId}/structured', { ...path, ...body(b) });
  const edited = { ...RESUME, summary: 'My own words.' };

  it('reads the copy made for this file', async () => {
    const d = deps();
    d.repo.get.mockResolvedValueOnce(doc({ structured: STRUCTURED }));
    const res = await route(get, d);
    expect(res.statusCode).toBe(200);
    expect(JSON.parse(res.body as string)).toEqual({
      resume: RESUME,
      edited: false,
      savedAt: STRUCTURED.createdAt,
    });
    expect(d.readJson).toHaveBeenCalledWith(STRUCTURED.s3Key);
  });

  it('saves the edit at its own key, marks it, audits it, and removes the copy it replaces', async () => {
    const d = deps();
    d.repo.get.mockResolvedValueOnce(doc({ structured: STRUCTURED }));
    const res = await route(put({ resume: edited, savedAt: STRUCTURED.createdAt }), d);
    expect(res.statusCode).toBe(200);
    const key = `derived/users/user-a/documents/${ID}/structured-e-edited-${ID}.json`;
    expect(d.writeJson).toHaveBeenCalledWith(key, edited);
    expect(d.repo.saveEditedStructured).toHaveBeenCalledWith(
      'user-a',
      ID,
      expect.objectContaining({
        s3Key: key,
        eTag: '"e"',
        edited: true,
        promptVersion: 'user-edit',
        coverage: 1,
      }),
      STRUCTURED.createdAt,
      expect.objectContaining({
        entry: expect.objectContaining({ name: 'document.structured_edited' }),
      }),
    );
    expect(d.deleteFiles).toHaveBeenCalledWith([STRUCTURED.s3Key]);
  });

  it('409 when there is no copy for this file yet (or the file changed meanwhile)', async () => {
    for (const found of [
      doc(),
      doc({ structured: { ...STRUCTURED, eTag: '"old"' } }),
      doc({ status: 'processing', structured: STRUCTURED }),
    ]) {
      const d = deps();
      d.repo.get.mockResolvedValueOnce(found);
      const res = await route(put({ resume: edited, savedAt: STRUCTURED.createdAt }), d);
      expect(res.statusCode).toBe(409);
      expect(JSON.parse(res.body as string).code).toBe('not_structured');
      expect(d.writeJson).not.toHaveBeenCalled();
    }
    const raced = deps();
    raced.repo.get.mockResolvedValueOnce(doc({ structured: STRUCTURED }));
    raced.repo.saveEditedStructured.mockResolvedValueOnce(false);
    const res = await route(put({ resume: edited, savedAt: STRUCTURED.createdAt }), raced);
    expect(res.statusCode).toBe(409);
    expect(JSON.parse(res.body as string).code).toBe('structured_changed');
    // Its own file is removed; the copy that stands stays.
    expect(raced.deleteFiles).toHaveBeenCalledWith([
      `derived/users/user-a/documents/${ID}/structured-e-edited-${ID}.json`,
    ]);
  });

  it('a copy whose file is gone reads as none (409), never a 500', async () => {
    const d = deps();
    d.repo.get.mockResolvedValueOnce(doc({ structured: STRUCTURED }));
    d.readJson.mockRejectedValueOnce(Object.assign(new Error('gone'), { name: 'NoSuchKey' }));
    const res = await route(get, d);
    expect(res.statusCode).toBe(409);
  });

  it('a passing S3 error is thrown (try again), never said as "tailor first"', async () => {
    const d = deps();
    d.repo.get.mockResolvedValueOnce(doc({ structured: STRUCTURED }));
    d.readJson.mockRejectedValueOnce(Object.assign(new Error('slow'), { name: 'SlowDown' }));
    await expect(route(get, d)).rejects.toThrow('slow');
  });

  it('400 for a body that isn’t a résumé; 404 for none', async () => {
    const d = deps();
    expect((await route(put({ resume: { summary: 1 } }), d)).statusCode).toBe(400);
    const gone = deps();
    gone.repo.get.mockResolvedValueOnce(undefined);
    expect(
      (await route(put({ resume: edited, savedAt: STRUCTURED.createdAt }), gone)).statusCode,
    ).toBe(404);
  });
});

describe('the résumé’s education only, for the extension (#159)', () => {
  const get = event('GET /me/documents/{documentId}/education', path);
  const withEducation = {
    ...RESUME,
    education: [
      {
        id: 'e1',
        school: 'University of Texas at Dallas',
        degree: 'Master of Science',
        field: 'Computer Science',
        start: '2015',
        end: '2017',
        details: ['GPA 3.9', 'Thesis on ranking'],
      },
      { id: 'e2', school: 'Some College', details: [] },
    ],
  };

  it('gives the education entries and nothing else of the résumé', async () => {
    const d = deps();
    d.repo.get.mockResolvedValueOnce(doc({ structured: STRUCTURED }));
    d.readJson.mockResolvedValueOnce(withEducation);
    const res = await route(get, d);
    expect(res.statusCode).toBe(200);
    expect(JSON.parse(res.body as string)).toEqual({
      education: [
        {
          school: 'University of Texas at Dallas',
          degree: 'Master of Science',
          field: 'Computer Science',
          start: '2015',
          end: '2017',
        },
        { school: 'Some College' },
      ],
    });
    // No entry IDs, details, summary, experience, or contact details.
    expect(res.body).not.toContain('GPA');
    expect(res.body).not.toContain('e1');
  });

  it('gives none, never a problem, when there is no structured copy for this file', async () => {
    for (const found of [doc(), doc({ structured: { ...STRUCTURED, eTag: '"old"' } })]) {
      const d = deps();
      d.repo.get.mockResolvedValueOnce(found);
      const res = await route(get, d);
      expect(res.statusCode).toBe(200);
      expect(JSON.parse(res.body as string)).toEqual({ education: [] });
    }
  });

  it('404 for a document that isn’t the caller’s', async () => {
    const d = deps();
    d.repo.get.mockResolvedValueOnce(undefined);
    expect((await route(get, d)).statusCode).toBe(404);
  });
});

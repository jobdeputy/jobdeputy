import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, PutCommand } from '@aws-sdk/lib-dynamodb';
import { makeDocx } from '@jobdeputy/test-fixtures';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  chatAddress,
  chatText,
  practiceAddress,
  readChat,
  readPractice,
  sendChat,
} from './chat-client.js';
import type { FixedAccount } from './fixed-accounts.js';
import { account } from './fixed-setup.js';
import { oneAtATime } from './one-at-a-time.js';
import {
  callApi,
  callMcp,
  region,
  stackName,
  stackOutputs,
  uploadDocument,
  waitFor,
  waitForMalwareScanning,
} from './stack.js';

/**
 * Deployed wiring of #51 (and PR D's cover letter): POST /me/tailorings → a generated version in documents → the documents
 * stream → its Pipe → the tailoring worker → the résumé structured, the job's keywords, a tailored
 * draft, the PDF and DOCX in S3 → the version ready, with its scores and downloads. Uses the
 * dev-only `stub` provider (packages/llm tailoring-stub.ts: fixed rules, no call leaves AWS), so
 * the result is the same every run. Prompts, honesty checks, limits, and failures are unit-tested.
 */
// #622: POST /mcp has one limit for the whole stack, and grants.test.ts fills it on purpose.
oneAtATime('mcp-route');

let api: string;
let testSite: string;
let user: FixedAccount;

// Built from repeated letters, so no secret scanner mistakes it for a real key.
const STUB_KEY = `stub-tailoring-${'x'.repeat(8)}-valid`;
/** The download links' origin, which the extension asks for as a host (#54 PR C). */
let documentsOrigin: string;
const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

beforeAll(async () => {
  const outputs = await stackOutputs();
  api = outputs.ApiUrl ?? '';
  testSite = outputs.TestSiteUrl ?? '';
  // #54 PR C: the extension's host for downloads; a stack deployed before it has no such output.
  if (!outputs.DocumentsOrigin) throw new Error('No DocumentsOrigin output: redeploy the stack');
  documentsOrigin = outputs.DocumentsOrigin;
  await waitForMalwareScanning(outputs);
  user = account('main');
}, 360_000);

const subOf = ({ accessToken }: FixedAccount): string =>
  JSON.parse(Buffer.from(accessToken.split('.')[1] ?? '', 'base64url').toString()).sub;

describe('tailored résumés (deployed)', () => {
  it('makes a version for a company’s shown job: scores, the résumé, a PDF and a DOCX', async () => {
    const token = user.accessToken;
    const ok = (res: { status: number; body: unknown }, status: number) =>
      expect(res.status, JSON.stringify(res.body)).toBe(status);

    ok(
      await callApi(api, 'PUT', 'me/profile', token, {
        version: 0,
        firstName: 'Sam',
        lastName: 'Example',
        headline: 'Backend developer',
      }),
      200,
    );
    ok(await callApi(api, 'POST', 'me/roles', token, { title: 'Backend Engineer' }), 201);
    ok(
      await callApi(api, 'PUT', 'me/ai-keys/stub', token, {
        apiKey: STUB_KEY,
        modelId: 'stub-model',
        consent: true,
        // #857: the chat reads the tailored version below with this key.
        chatConsent: true,
      }),
      202,
    );
    // #574: the key is checked in the background (202). Wait until it is valid before uploading:
    // the upload's read (#479) skips a test account whose stub key is still being checked, and is
    // not retried, so the suggestions would stay "none".
    await waitFor(
      async () => {
        const res = await callApi(api, 'GET', 'me/ai-keys', token);
        return res.body.keys?.[0]?.status === 'valid' ? true : undefined;
      },
      { timeoutMs: 90_000, intervalMs: 2_000 },
    );

    // The key is checked apart (202): the upload's one reading, as it becomes ready, finds an
    // unchecked key, skips this test account's résumé, and never reads it again, so the
    // suggestions below say `none`. Wait for the key first.
    await waitFor(
      async () => {
        const res = await callApi(api, 'GET', 'me/ai-keys', token);
        return res.body.keys?.[0]?.status === 'valid' ? true : undefined;
      },
      { timeoutMs: 90_000, intervalMs: 2_000 },
    );

    // A résumé in the stub's layout (one paragraph per line); the first upload is the default.
    const { documentId: baseId } = await uploadDocument(
      api,
      user,
      'cv.docx',
      DOCX,
      makeDocx([
        'Sam Example',
        'Backend developer',
        'Software Engineer, Example Logistics',
        '• Built REST APIs in TypeScript.',
        'Skills: TypeScript, Node.js',
        'Education: University of Example',
      ]),
    );
    await waitFor(
      async () => {
        const res = await callApi(api, 'GET', 'me/documents', token);
        const doc = res.body.documents?.find(
          (d: { documentId: string }) => d.documentId === baseId,
        );
        return doc?.status === 'ready' ? true : undefined;
      },
      { timeoutMs: 300_000, intervalMs: 3_000 },
    );
    // #479: the upload is read once it is ready (with the stub key: no paid call). Tailoring
    // reuses that copy, so wait for it: a Tailor click before it is done reads the résumé
    // itself, and the calls below would count a structure-resume.
    // The last answer, so a timeout says where the reading stopped (reading, none, or another
    // résumé's details) instead of only "timed out".
    let lastSuggestion: unknown;
    await waitFor(
      async () => {
        const res = await callApi(api, 'GET', 'me/profile/suggestions', token);
        lastSuggestion = { status: res.body.status, documentId: res.body.documentId, baseId };
        return res.body.status === 'ready' && res.body.documentId === baseId ? true : undefined;
      },
      { timeoutMs: 180_000, intervalMs: 2_000, describe: () => JSON.stringify(lastSuggestion) },
    );

    // A crawl scored by the stub shows the Backend Engineer job (relevance.test.ts).
    const crawl = await callApi(api, 'POST', 'me/crawls', token, {
      url: new URL('test-site/jobs-schema-org', testSite).href,
      aiSource: 'stub',
    });
    ok(crawl, 202);
    await waitFor(
      async () => {
        const res = await callApi(api, 'GET', `me/crawls/${crawl.body.crawlId}`, token);
        const done = res.body.relevance?.status === 'done' || res.body.status === 'failed';
        return done ? res.body : undefined;
      },
      { timeoutMs: 180_000, intervalMs: 3_000 },
    );
    const companies = await callApi(api, 'GET', 'me/companies', token);
    const company = companies.body.companies?.[0];
    expect(company?.jobs.map((j: { title: string }) => j.title)).toEqual(['Backend Engineer']);

    // Tailor: queued, and a second click for the same company waits for it.
    const asked = await callApi(api, 'POST', 'me/tailorings', token, {
      companyKey: company.companyKey,
      aiSource: 'stub',
    });
    ok(asked, 202);
    const documentId = asked.body.tailoring.documentId as string;
    expect(asked.body.tailoring).toMatchObject({ status: 'queued', baseDocumentId: baseId });
    const again = await callApi(api, 'POST', 'me/tailorings', token, {
      companyKey: company.companyKey,
      aiSource: 'stub',
    });
    expect(again.status).toBe(409);
    expect(again.body.code).toBe('tailoring_busy');

    const version = await waitFor(
      async () => {
        const res = await callApi(api, 'GET', `me/tailorings/${documentId}`, token);
        return res.body.status === 'ready' || res.body.status === 'failed' ? res.body : undefined;
      },
      { timeoutMs: 240_000, intervalMs: 3_000 },
    );
    // The stub keeps the résumé as it is: honest, and the same score as the base.
    expect(version).toMatchObject({
      status: 'ready',
      result: 'partial',
      fileName: 'Sam Example – Example Test Co.pdf',
      resume: {
        contact: { name: 'Sam Example', headline: 'Backend developer' },
        experience: [{ id: 'e1', employer: 'Example Logistics', title: 'Software Engineer' }],
      },
    });
    expect(version.scores).toHaveLength(1);
    expect(version.scores[0].tailored).toBe(version.scores[0].base);
    expect(version.scores[0].missingUnproven).toContain('AWS');

    // Both files download from their 5-minute links, on the extension's download host.
    for (const link of [version.downloads.pdf, version.downloads.docx]) {
      expect(new URL(link).origin).toBe(documentsOrigin);
    }
    const pdf = new Uint8Array(await (await fetch(version.downloads.pdf)).arrayBuffer());
    expect(new TextDecoder().decode(pdf.slice(0, 5))).toBe('%PDF-');
    const docx = new Uint8Array(await (await fetch(version.downloads.docx)).arrayBuffer());
    expect(new TextDecoder().decode(docx.slice(0, 2))).toBe('PK');

    // Listed for its company; never with the uploads; three tasks counted on the own key.
    const list = await callApi(
      api,
      'GET',
      `me/tailorings?companyKey=${encodeURIComponent(company.companyKey)}`,
      token,
    );
    expect(list.body.tailorings.map((t: { documentId: string }) => t.documentId)).toEqual([
      documentId,
    ]);
    expect(list.body.allowance.used).toBe(0);
    const docs = await callApi(api, 'GET', 'me/documents', token);
    expect(docs.body.documents.map((d: { documentId: string }) => d.documentId)).toEqual([baseId]);
    const usage = await callApi(api, 'GET', 'me/ai-usage', token);
    const stub = usage.body.models.find((m: { provider: string }) => m.provider === 'stub');
    // #479: the résumé was read as it was uploaded (its structured copy made then, free: no usage
    // record), so tailoring reuses that copy and makes no structure-resume call of its own.
    expect(Object.keys(stub.byTask).sort()).toEqual(['job-keywords', 'relevance', 'tailor-resume']);

    // #51 PR D: a cover letter for the same job, written from the company's tailored résumé;
    // a second click for the job waits for it.
    const jobId = company.jobs[0].jobId as string;
    const letterAsked = await callApi(api, 'POST', 'me/cover-letters', token, {
      jobId,
      aiSource: 'stub',
    });
    ok(letterAsked, 202);
    expect(letterAsked.body.coverLetter).toMatchObject({
      status: 'queued',
      jobId,
      resumeDocumentId: documentId,
    });
    const letterId = letterAsked.body.coverLetter.documentId as string;
    // A second click while it runs waits for it (409); if the stub was already done, it starts
    // another (202): both are right, so the test never depends on the run's speed.
    const letterAgain = await callApi(api, 'POST', 'me/cover-letters', token, {
      jobId,
      aiSource: 'stub',
    });
    expect([202, 409]).toContain(letterAgain.status);
    if (letterAgain.status === 409) expect(letterAgain.body.code).toBe('cover_letter_busy');
    const letter = await waitFor(
      async () => {
        const res = await callApi(api, 'GET', `me/cover-letters/${letterId}`, token);
        return res.body.status === 'ready' || res.body.status === 'failed' ? res.body : undefined;
      },
      { timeoutMs: 240_000, intervalMs: 3_000 },
    );
    expect(letter).toMatchObject({
      status: 'ready',
      from: 'tailored',
      fileName: 'Sam Example – Cover letter – Example Test Co.pdf',
      letter: { company: 'Example Test Co', jobTitle: 'Backend Engineer' },
    });
    expect(letter.text).toMatch(
      /^Dear Hiring Manager,\n\nI am writing to apply for the Backend Engineer role at Example Test Co\./,
    );
    expect(letter.text).toContain('Built REST APIs in TypeScript.');
    expect(letter.text).toMatch(/Sincerely,\nSam Example$/);
    for (const link of [letter.downloads.pdf, letter.downloads.docx]) {
      expect(new URL(link).origin).toBe(documentsOrigin);
    }
    const letterPdf = new Uint8Array(await (await fetch(letter.downloads.pdf)).arrayBuffer());
    expect(new TextDecoder().decode(letterPdf.slice(0, 5))).toBe('%PDF-');
    const letterDocx = new Uint8Array(await (await fetch(letter.downloads.docx)).arrayBuffer());
    expect(new TextDecoder().decode(letterDocx.slice(0, 2))).toBe('PK');

    // Listed for its job only: never with the company's résumés or the uploads.
    const letters = await callApi(api, 'GET', `me/cover-letters?jobId=${jobId}`, token);
    const listed = letters.body.coverLetters.map((l: { documentId: string }) => l.documentId);
    expect(listed).toContain(letterId);
    expect(listed.length).toBe(letterAgain.status === 202 ? 2 : 1);
    const resumes = await callApi(
      api,
      'GET',
      `me/tailorings?companyKey=${encodeURIComponent(company.companyKey)}`,
      token,
    );
    expect(resumes.body.tailorings.map((t: { documentId: string }) => t.documentId)).toEqual([
      documentId,
    ]);
    // Keywords were cached by the résumé run: only the letter's own call was made.
    const after = await callApi(api, 'GET', 'me/ai-usage', token);
    const stubAfter = after.body.models.find((m: { provider: string }) => m.provider === 'stub');
    expect(Object.keys(stubAfter.byTask)).toContain('cover-letter');
    expect(stubAfter.byTask['job-keywords']).toEqual(stub.byTask['job-keywords']);

    // #160: AI drafts of a form's open questions, for the job in the list (what JobDeputy holds)
    // and for a posting that isn't (the page's own text), each one run on the stub.
    const questions = [
      { id: 'question_1', question: 'Why do you want to work at Example Test Co?' },
      { id: 'question_2', question: 'Anything else we should know?', maxChars: 120 },
    ];
    const posting = {
      companyKey: 'greenhouse:elsewhere',
      companyName: 'Elsewhere Test Co',
      title: 'Platform Engineer',
      description: 'Run the platform that other teams build on.',
    };
    const drafted = async (body: Record<string, unknown>) => {
      const asked = await callApi(api, 'POST', 'me/answer-drafts', token, {
        posting,
        questions,
        aiSource: 'stub',
        ...body,
      });
      ok(asked, 202);
      expect(asked.body.answerDrafts.status).toBe('queued');
      const id = asked.body.answerDrafts.documentId as string;
      return waitFor(
        async () => {
          const res = await callApi(api, 'GET', `me/answer-drafts/${id}`, token);
          const run = res.body.answerDrafts;
          return run.status === 'ready' || run.status === 'failed' ? run : undefined;
        },
        { timeoutMs: 240_000, intervalMs: 3_000 },
      );
    };
    const listedDrafts = await drafted({ jobId });
    expect(listedDrafts).toMatchObject({ status: 'ready', jobId, result: 'ok' });
    expect(listedDrafts.answers.question_1).toContain('Example Test Co');
    expect(listedDrafts.answers.question_2.length).toBeLessThanOrEqual(120);
    const postingDrafts = await drafted({ jobId: 'f'.repeat(32) });
    expect(postingDrafts).toMatchObject({ status: 'ready', result: 'ok' });
    expect(postingDrafts.answers.question_1).toContain('Elsewhere Test Co');

    // #125: applying records the job's résumé and cover letter, and marks both versions in the
    // stage change's transaction (the jobs API's narrowed grant on documents, on real AWS: a
    // refused mark fails the whole change). Undoing lets them go.
    const applied = await callApi(api, 'PUT', `me/jobs/${jobId}/stage`, token, {
      stage: 'applied',
      from: 'new',
    });
    ok(applied, 200);
    expect(applied.body.appliedResumeId).toBe(documentId);
    // The newest ready letter (a second click may have written another).
    expect(listed).toContain(applied.body.appliedCoverLetterId);
    // #125: what it was sent with can be changed: none, then the résumé again (the version's
    // facts read through the jobs API's projected GetItem, on real AWS).
    const none = await callApi(api, 'PUT', `me/jobs/${jobId}/sent`, token, {
      resumeDocumentId: null,
    });
    ok(none, 200);
    expect(none.body).not.toHaveProperty('appliedResumeId');
    const back = await callApi(api, 'PUT', `me/jobs/${jobId}/sent`, token, {
      resumeDocumentId: documentId,
    });
    ok(back, 200);
    expect(back.body.appliedResumeId).toBe(documentId);
    // A letter isn't a résumé: refused, nothing changed.
    const wrong = await callApi(api, 'PUT', `me/jobs/${jobId}/sent`, token, {
      resumeDocumentId: applied.body.appliedCoverLetterId,
    });
    expect(wrong.status).toBe(400);
    expect(wrong.body.code).toBe('invalid-version');
    // #555: when to follow up, and the contact; a second change over an old one is refused.
    const followUp = { on: '2030-01-15', contact: { name: 'Sam Example' }, savedAt: null };
    const reminded = await callApi(api, 'PUT', `me/jobs/${jobId}/follow-up`, token, followUp);
    ok(reminded, 200);
    expect(reminded.body.followUp).toMatchObject({ on: followUp.on, contact: followUp.contact });
    const overwrite = await callApi(api, 'PUT', `me/jobs/${jobId}/follow-up`, token, followUp);
    expect(overwrite.status).toBe(409);
    expect(overwrite.body.code).toBe('follow-up-changed');
    // #1021: a note, on the same route and apart from the follow-up; undone, it goes with it.
    const written = { note: 'Ask about the team', savedAt: null };
    const noted = await callApi(api, 'PUT', `me/jobs/${jobId}/follow-up`, token, written);
    ok(noted, 200);
    expect(noted.body).toMatchObject({
      note: { text: written.note },
      followUp: { on: followUp.on },
    });
    const readBack = await callApi(api, 'GET', `me/jobs/${jobId}`, token);
    ok(readBack, 200);
    expect(readBack.body.note).toEqual(noted.body.note);
    const undone = await callApi(api, 'PUT', `me/jobs/${jobId}/stage`, token, {
      stage: 'new',
      from: 'applied',
    });
    ok(undone, 200);
    expect(undone.body).not.toHaveProperty('appliedResumeId');
    expect(undone.body).not.toHaveProperty('appliedCoverLetterId');
    expect(undone.body).not.toHaveProperty('followUp');
    expect(undone.body).not.toHaveProperty('note');
    // #1037: put aside with a reason: in the list of those, not in Jobs for you; then brought back.
    const aside = (putAside: object | null) =>
      callApi(api, 'PUT', `me/jobs/${jobId}/follow-up`, token, { putAside });
    const ids = (res: { body: { jobs: { jobId: string }[] } }) => res.body.jobs.map((j) => j.jobId);
    const put = await aside({ reason: 'pay' });
    ok(put, 200);
    expect(put.body.putAside).toMatchObject({ reason: 'pay' });
    expect(ids(await callApi(api, 'GET', 'me/matches', token))).not.toContain(jobId);
    expect(ids(await callApi(api, 'GET', 'me/jobs?view=put_aside', token))).toContain(jobId);
    const returned = await aside(null);
    ok(returned, 200);
    expect(returned.body).not.toHaveProperty('putAside');
    expect(ids(await callApi(api, 'GET', 'me/matches', token))).toContain(jobId);

    // #124: the user's own edit of the ready version: a new version, scored and rendered by the
    // worker with no model call (the AI usage doesn't move), its files from the edited text.
    const usageBefore = (await callApi(api, 'GET', 'me/ai-usage', token)).body;
    const edits = await callApi(api, 'POST', `me/tailorings/${documentId}/edits`, token, {
      resume: { ...version.resume, summary: 'Backend developer who writes TypeScript APIs.' },
    });
    ok(edits, 202);
    const editedId = edits.body.tailoring.documentId as string;
    expect(editedId).not.toBe(documentId);
    const edited = await waitFor(
      async () => {
        const res = await callApi(api, 'GET', `me/tailorings/${editedId}`, token);
        return res.body.status === 'ready' || res.body.status === 'failed' ? res.body : undefined;
      },
      { timeoutMs: 240_000, intervalMs: 3_000 },
    );
    expect(edited).toMatchObject({
      status: 'ready',
      resume: { summary: 'Backend developer who writes TypeScript APIs.' },
    });
    expect(edited.scores).toHaveLength(1);
    const editedPdf = new Uint8Array(await (await fetch(edited.downloads.pdf)).arrayBuffer());
    expect(new TextDecoder().decode(editedPdf.slice(0, 5))).toBe('%PDF-');
    const usageAfter = (await callApi(api, 'GET', 'me/ai-usage', token)).body;
    expect(usageAfter.models).toEqual(usageBefore.models);

    // #124: the base résumé's structured copy (made by the first Tailor), read and edited: its
    // own key in S3 (the documents API's narrow grants on real AWS), marked as the user's.
    const structured = await callApi(api, 'GET', `me/documents/${baseId}/structured`, token);
    ok(structured, 200);
    expect(structured.body).toMatchObject({
      edited: false,
      resume: { contact: { name: 'Sam Example' } },
    });
    // #159: its education only, as the extension reads it: the entries' own fields, nothing else.
    const education = await callApi(api, 'GET', `me/documents/${baseId}/education`, token);
    ok(education, 200);
    expect(education.body.education).toEqual(
      (structured.body.resume.education as { id: string; details: string[] }[]).map(
        ({ id: _id, details: _details, ...entry }) => entry,
      ),
    );
    const saved = await callApi(api, 'PUT', `me/documents/${baseId}/structured`, token, {
      resume: { ...structured.body.resume, summary: 'My own base summary.' },
      savedAt: structured.body.savedAt,
    });
    ok(saved, 200);
    const reread = await callApi(api, 'GET', `me/documents/${baseId}/structured`, token);
    expect(reread.body).toMatchObject({
      edited: true,
      resume: { summary: 'My own base summary.' },
    });
    // Saved over a copy that is no longer the one read: refused, never overwritten.
    const stale = await callApi(api, 'PUT', `me/documents/${baseId}/structured`, token, {
      resume: structured.body.resume,
      savedAt: structured.body.savedAt,
    });
    expect(stale.status).toBe(409);

    // #240 (0027): an assistant never starts AI work (no tool tailors): the person asks in the
    // app, with their own default (their key), and the assistant reads the version back.
    const current = await callApi(api, 'GET', 'me/ai-settings', token);
    ok(
      await callApi(api, 'PUT', 'me/ai-settings', token, {
        defaultSource: 'stub',
        version: current.body.version,
      }),
      200,
    );
    ok(
      await callApi(api, 'POST', 'me/grants', token, {
        platform: 'test',
        // #273: reading versions back, and saving a résumé draft (save_drafts).
        scopes: ['documents:read', 'drafts:write'],
      }),
      201,
    );
    const offered = (await callMcp(api, token, 'tools/list')).body.result.tools as {
      name: string;
    }[];
    expect(offered.map((t) => t.name)).not.toContain('start_tailoring');
    const inApp = await callApi(api, 'POST', 'me/tailorings', token, {
      companyKey: company.companyKey,
    });
    ok(inApp, 202);
    const viaApp = inApp.body.tailoring;
    // No model named: the person's default, their own key.
    expect(viaApp).toMatchObject({ status: 'queued', aiSource: 'stub', baseDocumentId: baseId });
    const madeInApp = await waitFor(
      async () => {
        const res = await callApi(api, 'GET', `me/tailorings/${viaApp.documentId}`, token);
        return res.body.status === 'ready' || res.body.status === 'failed' ? res.body : undefined;
      },
      { timeoutMs: 240_000, intervalMs: 3_000 },
    );
    expect(madeInApp.status).toBe('ready');
    // Read back from the assistant (get_tailoring, list_tailorings, with documents:read): the
    // version with its résumé, and a download link signed with the MCP server's own grant that
    // works.
    const tool = async (name: string, args: Record<string, unknown>) => {
      const result = (await callMcp(api, token, 'tools/call', { name, arguments: args })).body
        .result;
      expect(result.isError, `${name}: ${result.content?.[0]?.text}`).toBeFalsy();
      return JSON.parse(result.content[0].text);
    };
    const seen = await tool('get_tailoring', { documentId: viaApp.documentId });
    expect(seen).toMatchObject({ status: 'ready', resume: { contact: { name: 'Sam Example' } } });
    const download = await fetch(seen.downloads.pdf);
    expect(download.status, await download.clone().text()).toBe(200);
    // #857: the in-app chat reads the same version, its text from S3 too, but gives no link to a
    // file: the page instead.
    const chat = await sendChat(chatAddress(await stackOutputs()), token, {
      message: `look up get_tailoring {"documentId":"${viaApp.documentId}"}`,
    });
    expect(chat.status).toBe(200);
    const said = chatText(await readChat(chat));
    expect(said).toMatch(/Open in JobDeputy: https?:\S+\/matches/);
    expect(said).toContain('"name":"Sam Example"');
    expect(said).not.toMatch(/"downloads"|X-Amz-/);
    const fromLink = new Uint8Array(await download.arrayBuffer());
    expect(new TextDecoder().decode(fromLink.slice(0, 5))).toBe('%PDF-');
    const versions = await tool('list_tailorings', { companyKey: company.companyKey });
    expect(versions.tailorings.map((t: { documentId: string }) => t.documentId)).toContain(
      viaApp.documentId,
    );
    // #273 get_tailoring_packet: the structured copy read with the MCP server's own S3 grant
    // (\`structured-*\`; a missing grant would read as none, a 409 not_structured), and its jobs.
    const packet = await tool('get_tailoring_packet', { companyKey: company.companyKey });
    expect(packet).toMatchObject({
      companyKey: company.companyKey,
      resume: { documentId: baseId, structured: { contact: { name: 'Sam Example' } } },
      guidelines: { rules: expect.any(Array) },
    });
    expect(packet.jobs.length).toBeGreaterThan(0);

    // #273 save_drafts: a draft written from the packet's own résumé (its summary, a sentence of
    // the résumé's own words; its skills; every bullet left as it is), checked by checkTailored
    // in the API, put by the MCP server's own grant (a queued version's attributes alone), then
    // scored and rendered by the worker with no model call. Read back through the API's tools.
    const base = packet.resume.structured;
    const sentence: string = base.experience[0]?.bullets[0] ?? base.summary;
    const agentDraft = await tool('save_drafts', {
      companyKey: company.companyKey,
      savedAt: packet.resume.savedAt,
      summary: sentence,
      skills: base.skills.slice(0, 8),
      experience: [],
      projects: [],
    });
    expect(agentDraft).toMatchObject({ status: 'queued', companyKey: company.companyKey });
    const agentVersion = await waitFor(
      async () => {
        const res = await tool('get_tailoring', { documentId: agentDraft.documentId });
        return res.status === 'ready' || res.status === 'failed' ? res : undefined;
      },
      // Every few seconds: the grant's calls per minute are the suite's to share.
      { timeoutMs: 240_000, intervalMs: 5_000 },
    );
    expect(agentVersion).toMatchObject({
      status: 'ready',
      aiSource: 'none',
      draftedBy: 'test',
      resume: { summary: sentence, contact: { name: 'Sam Example' } },
    });
    // The person's to review: the app's list (the extension's and Matches' "newest ready
    // version") leaves it out; the assistant's list_tailorings shows it.
    const appList = await callApi(
      api,
      'GET',
      `me/tailorings?${new URLSearchParams({ companyKey: company.companyKey })}`,
      token,
    );
    ok(appList, 200);
    const appIds = appList.body.tailorings.map((t: { documentId: string }) => t.documentId);
    expect(appIds).not.toContain(agentDraft.documentId);
    const toolList = await tool('list_tailorings', { companyKey: company.companyKey });
    expect(toolList.tailorings.map((t: { documentId: string }) => t.documentId)).toContain(
      agentDraft.documentId,
    );
    const draftPdf = await fetch(agentVersion.downloads.pdf);
    expect(draftPdf.status, await draftPdf.clone().text()).toBe(200);
    const draftBytes = new Uint8Array(await draftPdf.arrayBuffer());
    expect(new TextDecoder().decode(draftBytes.slice(0, 5))).toBe('%PDF-');
    // A draft from a résumé that changed since the packet: refused, nothing saved.
    const stalePacket = (
      await callMcp(api, token, 'tools/call', {
        name: 'save_drafts',
        arguments: {
          companyKey: company.companyKey,
          savedAt: '2020-01-01T00:00:00.000Z',
          summary: sentence,
          skills: [],
          experience: [],
          projects: [],
        },
      })
    ).body.result;
    expect(stalePacket.isError).toBe(true);
    expect(stalePacket.content[0].text).toContain('structured_changed');

    // #273 save_letter_draft: a cover letter for one job, from the packet asked with its jobId,
    // written only from the résumé's own words (its first bullet), the job's title and the
    // company's name, and plain sentences that name nothing; checked by checkLetter in the API,
    // put by the MCP server's own grant, then rendered by the worker as written (no model).
    const letterJob = packet.jobs[0] as { jobId: string; title: string };
    const letterPacket = await tool('get_tailoring_packet', {
      companyKey: company.companyKey,
      jobId: letterJob.jobId,
    });
    expect(letterPacket.jobs.map((j: { jobId: string }) => j.jobId)).toEqual([letterJob.jobId]);
    expect(letterPacket.guidelines.letter.rules.length).toBeGreaterThan(0);
    // #157 get_interview_packet: the same job and résumé, for a practice interview.
    const interview = await tool('get_interview_packet', { jobId: letterJob.jobId });
    expect(interview).toMatchObject({
      job: { jobId: letterJob.jobId, description: expect.any(String) },
      resume: { documentId: baseId, structured: { contact: { name: 'Sam Example' } } },
      guidelines: { rules: expect.any(Array) },
    });
    const plain =
      'I care about clear and careful work, and I enjoy learning from the people around me while keeping the whole team informed about what I am doing and why it matters to them. I would welcome the chance to talk about how my experience could help your team do the same.';
    const paragraphs = [
      `I am writing about the ${letterJob.title} role at ${letterPacket.company}. ${sentence} ${plain}`,
      plain,
      plain,
      `${plain} Thank you for reading this letter.`,
    ];
    const agentLetter = await tool('save_letter_draft', {
      jobId: letterJob.jobId,
      savedAt: letterPacket.resume.savedAt,
      paragraphs,
    });
    expect(agentLetter).toMatchObject({ status: 'queued', jobId: letterJob.jobId });
    const letterRead = await waitFor(
      async () => {
        const res = await tool('get_cover_letter', { documentId: agentLetter.documentId });
        return res.status === 'ready' || res.status === 'failed' ? res : undefined;
      },
      // Every few seconds: the grant's calls per minute are the suite's to share.
      { timeoutMs: 240_000, intervalMs: 5_000 },
    );
    expect(letterRead).toMatchObject({
      status: 'ready',
      aiSource: 'none',
      draftedBy: 'test',
      letter: { contact: { name: 'Sam Example' }, paragraphs },
    });
    expect(letterRead.text).toContain(sentence);
    // The letter's files, signed with the MCP server's own grant.
    const draftLetterPdf = await fetch(letterRead.downloads.pdf);
    expect(draftLetterPdf.status, await draftLetterPdf.clone().text()).toBe(200);
    const letterBytes = new Uint8Array(await draftLetterPdf.arrayBuffer());
    expect(new TextDecoder().decode(letterBytes.slice(0, 5))).toBe('%PDF-');
    // The person's to review: the app's letter list (the cover-letter section's, the
    // extension's, the sent-with sheet's) leaves it out.
    const appLetters = await callApi(
      api,
      'GET',
      `me/cover-letters?${new URLSearchParams({ jobId: letterJob.jobId })}`,
      token,
    );
    ok(appLetters, 200);
    expect(
      appLetters.body.coverLetters.map((l: { documentId: string }) => l.documentId),
    ).not.toContain(agentLetter.documentId);

    // #287: the person uses both drafts in the app (POST /me/drafts/{id}/use, web scope only,
    // in one transaction with the jobs' materials): each is then theirs, in the app's own lists.
    const usedLetter = await callApi(api, 'POST', `me/drafts/${agentLetter.documentId}/use`, token);
    ok(usedLetter, 200);
    expect(usedLetter.body.coverLetter).toMatchObject({
      documentId: agentLetter.documentId,
      draftedBy: 'test',
      usedAt: expect.any(String),
    });
    const lettersNow = await callApi(
      api,
      'GET',
      `me/cover-letters?${new URLSearchParams({ jobId: letterJob.jobId })}`,
      token,
    );
    ok(lettersNow, 200);
    expect(lettersNow.body.coverLetters[0]?.documentId).toBe(agentLetter.documentId);
    const usedResume = await callApi(api, 'POST', `me/drafts/${agentDraft.documentId}/use`, token);
    ok(usedResume, 200);
    expect(usedResume.body.tailoring).toMatchObject({
      documentId: agentDraft.documentId,
      usedAt: expect.any(String),
    });
    const versionsNow = await callApi(
      api,
      'GET',
      `me/tailorings?${new URLSearchParams({ companyKey: company.companyKey })}`,
      token,
    );
    ok(versionsNow, 200);
    expect(versionsNow.body.tailorings[0]?.documentId).toBe(agentDraft.documentId);
    // The jobs point at them, as the app reads them: the job's résumé (its match) and, on
    // Matches, its letter.
    const jobNow = await callApi(api, 'GET', `me/jobs/${letterJob.jobId}`, token);
    ok(jobNow, 200);
    expect(jobNow.body.match?.resumeDocumentId).toBe(agentDraft.documentId);
    const matchesNow = await callApi(api, 'GET', 'me/matches', token);
    ok(matchesNow, 200);
    expect(
      matchesNow.body.jobs.find((j: { jobId: string }) => j.jobId === letterJob.jobId)?.materials,
    ).toEqual({ coverLetterDocumentId: agentLetter.documentId });
    // Once only: a second use answers the same, writing nothing.
    const usedTwice = await callApi(api, 'POST', `me/drafts/${agentDraft.documentId}/use`, token);
    ok(usedTwice, 200);
    expect(usedTwice.body.tailoring.usedAt).toBe(usedResume.body.tailoring.usedAt);
    // A version of the person's own is never an assistant's draft to use.
    const notDraft = await callApi(api, 'POST', `me/drafts/${viaApp.documentId}/use`, token);
    expect(notDraft.status).toBe(404);

    // #1213 interview practice, on the deployed grants: refused until the person agrees to it (the
    // chat's agreement, given above, is not it), then for the job applied to with the tailored
    // résumé, and for one with no résumé recorded, which reads the default one's sections
    // (`structured-*`; a missing grant would read as none, a 409).
    const toApplied = { stage: 'applied', from: jobNow.body.status };
    ok(await callApi(api, 'PUT', `me/jobs/${letterJob.jobId}/stage`, token, toApplied), 200);
    const practice = practiceAddress(await stackOutputs());
    const practise = async (body: object) => {
      const res = await sendChat(practice, token, body);
      expect(res.status, res.status === 200 ? '' : await res.text()).toBe(200);
      return readPractice(res);
    };
    const refused = await sendChat(practice, token, { step: 'questions', jobId: letterJob.jobId });
    expect(refused.status).toBe(422);
    expect(await refused.json()).toMatchObject({ code: 'practice-needs-agreement' });
    const agreed = await callApi(api, 'PUT', 'me/ai-keys/stub', token, { practiceConsent: true });
    ok(agreed, 200);
    expect(agreed.body.practiceConsentAt).toEqual(expect.any(String));

    const plainJob = '9'.repeat(32);
    const at = new Date().toISOString();
    await DynamoDBDocumentClient.from(new DynamoDBClient({ region })).send(
      new PutCommand({
        TableName: `${stackName()}-jobs`,
        Item: {
          ...{ userId: subOf(user), jobId: plainJob, type: 'job', title: 'Practice Role' },
          ...{
            jobUrl: 'https://example.com/practice',
            dedupeKey: 'url:https://example.com/practice',
          },
          ...{ companyKey: 'site:example.com', companyName: 'Example Test Co', locations: [] },
          ...{ contentHash: 'seeded', extraction: { method: 'schema_org', version: 1 } },
          ...{ firstCrawlId: 'c', lastCrawlId: 'c', firstSeenAt: at, lastSeenAt: at },
          ...{ description: 'We need someone who writes TypeScript.', status: 'interviewing' },
          ...{ appliedAt: at, stageAt: at, starred: false, createdAt: at, updatedAt: at },
          schemaVersion: 1,
        },
      }),
    );
    for (const jobId of [letterJob.jobId, plainJob]) {
      const asked = await practise({ step: 'questions', jobId });
      expect(asked.map((e) => e.type)).toEqual([...Array(6).fill('question'), 'done']);
    }
    const feedback = await practise({
      step: 'feedback',
      jobId: plainJob,
      question: { kind: 'did', question: 'What did you fix?' },
      answer: 'I fixed a slow query.',
    });
    const given = feedback.flatMap((e) => (e.type === 'part' ? [e.part] : []));
    expect([...new Set(given)]).toEqual(['worked', 'stronger', 'job']);
    expect(feedback.at(-1)).toMatchObject({ type: 'done' });
  }, 900_000);
});
